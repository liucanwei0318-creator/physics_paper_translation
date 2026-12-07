import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  createDiskAtomicStateStore,
  createUpstashRedisRestStore,
} from '../server/stateStore.ts';
import type { GeminiUsageLogEntry } from '../src/types/physics.ts';

const SAMPLE_ENTRY: GeminiUsageLogEntry = {
  id: 'srv-1',
  timestamp: '2026-12-07T08:00:00.000Z',
  endpoint: '/api/translate-chunk-stream',
  stageLabelZh: '分节深度翻译与批注',
  requestedModel: 'gemini-4-hydrogen',
  actualModel: 'gemini-4-hydrogen',
  promptTokens: 500,
  completionTokens: 900,
  totalTokens: 1400,
  latencyMs: 1200,
  degraded: false,
};

test('createDiskAtomicStateStore persists cooldowns, ledger, rate limits, and workspace snapshots atomically', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'physica-store-'));
  try {
    const storeA = createDiskAtomicStateStore(tmpDir);
    const storeB = createDiskAtomicStateStore(tmpDir);
    assert.equal(storeA.backendName, 'disk-atomic');

    // Rate limit
    const r1 = await storeA.checkRateLimit('10.0.0.1', 2, 60_000);
    const r2 = await storeA.checkRateLimit('10.0.0.1', 2, 60_000);
    const r3 = await storeA.checkRateLimit('10.0.0.1', 2, 60_000);
    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, true);
    assert.equal(r3.allowed, false);

    // Cooldown coherence across separate instances sharing disk
    const futureTs = Date.now() + 300_000;
    await storeA.setCooldownUntil('gemini-4-hydrogen', futureTs);
    assert.equal(await storeB.getCooldownUntil('gemini-4-hydrogen'), futureTs);
    await storeB.clearCooldown('gemini-4-hydrogen');
    assert.equal(await storeA.getCooldownUntil('gemini-4-hydrogen'), 0);

    // Usage ledger coherence
    await storeA.appendUsageEntry(SAMPLE_ENTRY);
    const readBack = await storeB.getUsageLedger(10);
    assert.equal(readBack.length, 1);
    assert.equal(readBack[0].id, 'srv-1');
    await storeA.resetUsageLedger();
    assert.equal((await storeB.getUsageLedger(10)).length, 0);

    // Workspace snapshots
    const hash = crypto.createHash('sha256').update('test-sync-passphrase').digest('hex');
    const saved = await storeA.saveWorkspaceSnapshot(hash, { paperTitleEn: 'QFT Notes' });
    assert.ok(saved.updatedAt);
    const pulled = await storeB.getWorkspaceSnapshot(hash);
    assert.deepEqual(pulled?.payload, { paperTitleEn: 'QFT Notes' });

    // Accounts and sessions
    const accountHash = crypto.createHash('sha256').update('user-alpha').digest('hex');
    const created1 = await storeA.createUserAccount(accountHash, {
      userId: 'u-alpha',
      accountId: 'alpha@example.com',
      displayName: 'Alpha',
      passwordSalt: 'salt-1',
      passwordHash: 'hash-1',
      createdAt: '2026-12-07T00:00:00.000Z',
    });
    const created2 = await storeB.createUserAccount(accountHash, {
      userId: 'u-alpha-dup',
      accountId: 'alpha@example.com',
      displayName: 'Alpha Dup',
      passwordSalt: 'salt-2',
      passwordHash: 'hash-2',
      createdAt: '2026-12-07T00:00:00.000Z',
    });
    assert.equal(created1.created, true);
    assert.equal(created2.created, false);
    const fetchedUser = await storeB.getUserAccount(accountHash);
    assert.equal(fetchedUser?.userId, 'u-alpha');

    const sessHash = crypto.createHash('sha256').update('sess-alpha').digest('hex');
    await storeA.saveAuthSession(sessHash, {
      userId: 'u-alpha',
      accountId: 'alpha@example.com',
      displayName: 'Alpha',
      createdAt: '2026-12-07T00:00:00.000Z',
      expiresAt: Date.now() + 60_000,
    });
    assert.equal((await storeB.getAuthSession(sessHash))?.userId, 'u-alpha');

    const expiredHash = crypto.createHash('sha256').update('sess-expired').digest('hex');
    await storeA.saveAuthSession(expiredHash, {
      userId: 'u-alpha',
      accountId: 'alpha@example.com',
      displayName: 'Alpha',
      createdAt: '2026-12-07T00:00:00.000Z',
      expiresAt: Date.now() - 1000,
    });
    assert.equal(await storeB.getAuthSession(expiredHash), null);

    await storeB.deleteAuthSession(sessHash);
    assert.equal(await storeA.getAuthSession(sessHash), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createUpstashRedisRestStore dispatches Redis REST pipeline commands accurately', async () => {
  const capturedCommands: string[][][] = [];
  const kvStore = new Map<string, string>();
  const listStore = new Map<string, string[]>();
  const counters = new Map<string, number>();

  const mockFetch: typeof fetch = async (_input, init) => {
    const cmds = JSON.parse(String(init?.body || '[]')) as string[][];
    capturedCommands.push(cmds);
    const results = cmds.map((cmd) => {
      const op = cmd[0];
      if (op === 'INCR') {
        const next = (counters.get(cmd[1]) || 0) + 1;
        counters.set(cmd[1], next);
        return { result: next };
      }
      if (op === 'PEXPIRE') return { result: 1 };
      if (op === 'GET') return { result: kvStore.get(cmd[1]) ?? null };
      if (op === 'SET') {
        if (cmd.includes('NX') && kvStore.has(cmd[1])) {
          return { result: null };
        }
        kvStore.set(cmd[1], cmd[2]);
        return { result: 'OK' };
      }
      if (op === 'DEL') {
        kvStore.delete(cmd[1]);
        listStore.delete(cmd[1]);
        return { result: 1 };
      }
      if (op === 'LPUSH') {
        const arr = listStore.get(cmd[1]) || [];
        arr.unshift(cmd[2]);
        listStore.set(cmd[1], arr);
        return { result: arr.length };
      }
      if (op === 'LTRIM') {
        const arr = listStore.get(cmd[1]) || [];
        listStore.set(cmd[1], arr.slice(Number(cmd[2]), Number(cmd[3]) + 1));
        return { result: 'OK' };
      }
      if (op === 'LRANGE') {
        const arr = listStore.get(cmd[1]) || [];
        return { result: arr.slice(Number(cmd[2]), Number(cmd[3]) + 1) };
      }
      return { result: null };
    });

    return new Response(JSON.stringify(results), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const store = createUpstashRedisRestStore('https://redis.example.upstash.io/', 'secret-tok', mockFetch);
  assert.equal(store.backendName, 'upstash-redis-rest');

  const rl1 = await store.checkRateLimit('1.2.3.4', 1, 60_000);
  const rl2 = await store.checkRateLimit('1.2.3.4', 1, 60_000);
  assert.equal(rl1.allowed, true);
  assert.equal(rl2.allowed, false);

  await store.setCooldownUntil('gemini-4-neon', Date.now() + 90_000);
  assert.ok((await store.getCooldownUntil('gemini-4-neon')) > Date.now());
  await store.clearCooldown('gemini-4-neon');
  assert.equal(await store.getCooldownUntil('gemini-4-neon'), 0);

  await store.appendUsageEntry(SAMPLE_ENTRY, 50);
  const ledger = await store.getUsageLedger(5);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].actualModel, 'gemini-4-hydrogen');

  const hash = crypto.createHash('sha256').update('cloud-user').digest('hex');
  await store.saveWorkspaceSnapshot(hash, { materials: [{ id: 'm1' }] });
  const ws = await store.getWorkspaceSnapshot(hash);
  assert.deepEqual(ws?.payload, { materials: [{ id: 'm1' }] });

  const accountHash = crypto.createHash('sha256').update('redis-user').digest('hex');
  const reg1 = await store.createUserAccount(accountHash, {
    userId: 'u-redis',
    accountId: 'redis@example.com',
    displayName: 'Redis User',
    passwordSalt: 's',
    passwordHash: 'h',
    createdAt: '2026-12-07T00:00:00.000Z',
  });
  const reg2 = await store.createUserAccount(accountHash, {
    userId: 'u-redis-2',
    accountId: 'redis@example.com',
    displayName: 'Redis User 2',
    passwordSalt: 's2',
    passwordHash: 'h2',
    createdAt: '2026-12-07T00:00:00.000Z',
  });
  assert.equal(reg1.created, true);
  assert.equal(reg2.created, false);
  assert.equal((await store.getUserAccount(accountHash))?.userId, 'u-redis');

  const tokHash = crypto.createHash('sha256').update('redis-tok').digest('hex');
  await store.saveAuthSession(tokHash, {
    userId: 'u-redis',
    accountId: 'redis@example.com',
    displayName: 'Redis User',
    createdAt: '2026-12-07T00:00:00.000Z',
    expiresAt: Date.now() + 60_000,
  });
  assert.equal((await store.getAuthSession(tokHash))?.displayName, 'Redis User');
  await store.deleteAuthSession(tokHash);
  assert.equal(await store.getAuthSession(tokHash), null);

  assert.ok(capturedCommands.length >= 6);
});
