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
  assert.ok(capturedCommands.length >= 6);
});
