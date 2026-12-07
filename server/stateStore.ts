import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { GeminiUsageLogEntry } from '../src/types/physics.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_DATA_DIR = path.resolve(__dirname, '..', '.data');
const WORKSPACE_TTL_SECONDS = 365 * 86_400;
const DEFAULT_SESSION_TTL_SECONDS = 30 * 86_400;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export interface WorkspaceSnapshotRecord {
  updatedAt: string;
  payload: unknown;
}

export interface UserAccountRecord {
  userId: string;
  accountId: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
}

export interface AuthSessionRecord {
  userId: string;
  accountId: string;
  displayName: string;
  createdAt: string;
  expiresAt: number;
}

export interface SharedStateStore {
  readonly backendName: 'upstash-redis-rest' | 'disk-atomic';
  checkRateLimit(
    key: string,
    maxRequests: number,
    windowMs: number
  ): Promise<{ allowed: boolean; count: number }>;
  getCooldownUntil(model: string): Promise<number>;
  setCooldownUntil(model: string, untilMs: number): Promise<void>;
  clearCooldown(model: string): Promise<void>;
  getUsageLedger(limit?: number): Promise<GeminiUsageLogEntry[]>;
  appendUsageEntry(entry: GeminiUsageLogEntry, maxEntries?: number): Promise<void>;
  resetUsageLedger(): Promise<void>;
  getWorkspaceSnapshot(syncKeyHash: string): Promise<WorkspaceSnapshotRecord | null>;
  saveWorkspaceSnapshot(
    syncKeyHash: string,
    payload: unknown
  ): Promise<{ updatedAt: string }>;
  getUserAccount(accountIdHash: string): Promise<UserAccountRecord | null>;
  createUserAccount(
    accountIdHash: string,
    record: UserAccountRecord
  ): Promise<{ created: boolean }>;
  getAuthSession(tokenHash: string): Promise<AuthSessionRecord | null>;
  saveAuthSession(
    tokenHash: string,
    session: AuthSessionRecord,
    ttlSeconds?: number
  ): Promise<void>;
  deleteAuthSession(tokenHash: string): Promise<void>;
}

function assertValidSyncKeyHash(syncKeyHash: string): string {
  const clean = (syncKeyHash || '').trim().toLowerCase();
  if (!SHA256_HEX_REGEX.test(clean)) {
    throw new Error('Invalid workspace sync key hash');
  }
  return clean;
}

function readJsonIfExists<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeAtomicJson(filePath: string, data: unknown): void {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serialized = JSON.stringify(data);
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    fs.writeFileSync(tmpPath, serialized, 'utf-8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      fs.writeFileSync(filePath, serialized, 'utf-8');
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  } catch {
    // Ignore disk write errors in read-only ephemeral sandboxes
  }
}

/**
 * Single-volume crash-safe atomic disk store. Uses stat mtime checking and
 * temp-file atomic renames so sibling worker processes stay coherent without
 * holding stale in-memory state.
 */
export function createDiskAtomicStateStore(dataDir: string = DEFAULT_DATA_DIR): SharedStateStore {
  const ledgerFile = path.join(dataDir, 'server-usage-ledger.json');
  const cooldownsFile = path.join(dataDir, 'model-cooldowns.json');
  const workspacesDir = path.join(dataDir, 'workspaces');
  const usersDir = path.join(dataDir, 'users');
  const sessionsDir = path.join(dataDir, 'sessions');

  let cachedLedgerSig = '';
  let cachedLedger: GeminiUsageLogEntry[] = [];
  let cachedCooldownSig = '';
  let cachedCooldowns: Record<string, number> = {};
  const rateLimitWindows = new Map<string, number[]>();

  const fileSignature = (stat: fs.Stats): string =>
    `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`;

  const loadLedgerFresh = (): GeminiUsageLogEntry[] => {
    try {
      if (!fs.existsSync(ledgerFile)) {
        cachedLedgerSig = '';
        cachedLedger = [];
        return cachedLedger;
      }
      const nextSig = fileSignature(fs.statSync(ledgerFile));
      if (nextSig !== cachedLedgerSig) {
        const parsed = readJsonIfExists<unknown>(ledgerFile);
        cachedLedger = Array.isArray(parsed) ? (parsed as GeminiUsageLogEntry[]) : [];
        cachedLedgerSig = nextSig;
      }
      return cachedLedger;
    } catch {
      return cachedLedger;
    }
  };

  const loadCooldownsFresh = (): Record<string, number> => {
    try {
      if (!fs.existsSync(cooldownsFile)) {
        cachedCooldownSig = '';
        cachedCooldowns = {};
        return cachedCooldowns;
      }
      const nextSig = fileSignature(fs.statSync(cooldownsFile));
      if (nextSig !== cachedCooldownSig) {
        const parsed = readJsonIfExists<Record<string, number>>(cooldownsFile);
        cachedCooldowns = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        cachedCooldownSig = nextSig;
      }
      return cachedCooldowns;
    } catch {
      return cachedCooldowns;
    }
  };

  return {
    backendName: 'disk-atomic',

    async checkRateLimit(key: string, maxRequests: number, windowMs: number) {
      const nowMs = Date.now();
      const recent = (rateLimitWindows.get(key) || []).filter((ts) => nowMs - ts < windowMs);
      if (recent.length >= maxRequests) {
        rateLimitWindows.set(key, recent);
        return { allowed: false, count: recent.length };
      }
      recent.push(nowMs);
      rateLimitWindows.set(key, recent);
      if (rateLimitWindows.size > 500) {
        for (const [k, arr] of rateLimitWindows.entries()) {
          if (arr.every((ts) => nowMs - ts >= windowMs)) {
            rateLimitWindows.delete(k);
          }
        }
      }
      return { allowed: true, count: recent.length };
    },

    async getCooldownUntil(model: string) {
      const map = loadCooldownsFresh();
      const val = map[model];
      return typeof val === 'number' && Number.isFinite(val) ? val : 0;
    },

    async setCooldownUntil(model: string, untilMs: number) {
      const map = { ...loadCooldownsFresh(), [model]: untilMs };
      const now = Date.now();
      for (const [k, ts] of Object.entries(map)) {
        if (typeof ts !== 'number' || ts <= now) {
          delete map[k];
        }
      }
      cachedCooldowns = map;
      writeAtomicJson(cooldownsFile, map);
      try {
        if (fs.existsSync(cooldownsFile)) {
          cachedCooldownSig = fileSignature(fs.statSync(cooldownsFile));
        }
      } catch {
        // Ignore stat error
      }
    },

    async clearCooldown(model: string) {
      const map = { ...loadCooldownsFresh() };
      if (model in map) {
        delete map[model];
        cachedCooldowns = map;
        writeAtomicJson(cooldownsFile, map);
        try {
          if (fs.existsSync(cooldownsFile)) {
            cachedCooldownSig = fileSignature(fs.statSync(cooldownsFile));
          }
        } catch {
          // Ignore stat error
        }
      }
    },

    async getUsageLedger(limit: number = 100) {
      return loadLedgerFresh().slice(0, Math.max(0, limit));
    },

    async appendUsageEntry(entry: GeminiUsageLogEntry, maxEntries: number = 250) {
      const next = [entry, ...loadLedgerFresh()].slice(0, Math.max(1, maxEntries));
      cachedLedger = next;
      writeAtomicJson(ledgerFile, next);
      try {
        if (fs.existsSync(ledgerFile)) {
          cachedLedgerSig = fileSignature(fs.statSync(ledgerFile));
        }
      } catch {
        // Ignore stat error
      }
    },

    async resetUsageLedger() {
      cachedLedger = [];
      writeAtomicJson(ledgerFile, []);
      try {
        if (fs.existsSync(ledgerFile)) {
          cachedLedgerSig = fileSignature(fs.statSync(ledgerFile));
        }
      } catch {
        // Ignore stat error
      }
    },

    async getWorkspaceSnapshot(syncKeyHash: string) {
      const cleanHash = assertValidSyncKeyHash(syncKeyHash);
      const targetFile = path.join(workspacesDir, `${cleanHash}.json`);
      const parsed = readJsonIfExists<WorkspaceSnapshotRecord>(targetFile);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.updatedAt !== 'string') {
        return null;
      }
      return parsed;
    },

    async saveWorkspaceSnapshot(syncKeyHash: string, payload: unknown) {
      const cleanHash = assertValidSyncKeyHash(syncKeyHash);
      const targetFile = path.join(workspacesDir, `${cleanHash}.json`);
      const updatedAt = new Date().toISOString();
      writeAtomicJson(targetFile, { updatedAt, payload });
      return { updatedAt };
    },

    async getUserAccount(accountIdHash: string) {
      const cleanHash = assertValidSyncKeyHash(accountIdHash);
      const targetFile = path.join(usersDir, `${cleanHash}.json`);
      const parsed = readJsonIfExists<UserAccountRecord>(targetFile);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.userId !== 'string' ||
        typeof parsed.passwordHash !== 'string'
      ) {
        return null;
      }
      return parsed;
    },

    async createUserAccount(accountIdHash: string, record: UserAccountRecord) {
      const cleanHash = assertValidSyncKeyHash(accountIdHash);
      const targetFile = path.join(usersDir, `${cleanHash}.json`);
      if (fs.existsSync(targetFile)) {
        return { created: false };
      }
      writeAtomicJson(targetFile, record);
      return { created: true };
    },

    async getAuthSession(tokenHash: string) {
      const cleanHash = assertValidSyncKeyHash(tokenHash);
      const targetFile = path.join(sessionsDir, `${cleanHash}.json`);
      const parsed = readJsonIfExists<AuthSessionRecord>(targetFile);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.userId !== 'string' ||
        typeof parsed.expiresAt !== 'number'
      ) {
        return null;
      }
      if (parsed.expiresAt <= Date.now()) {
        try {
          if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
        } catch {
          // Ignore cleanup failure
        }
        return null;
      }
      return parsed;
    },

    async saveAuthSession(
      tokenHash: string,
      session: AuthSessionRecord,
      _ttlSeconds: number = DEFAULT_SESSION_TTL_SECONDS
    ) {
      const cleanHash = assertValidSyncKeyHash(tokenHash);
      const targetFile = path.join(sessionsDir, `${cleanHash}.json`);
      writeAtomicJson(targetFile, session);
    },

    async deleteAuthSession(tokenHash: string) {
      const cleanHash = assertValidSyncKeyHash(tokenHash);
      const targetFile = path.join(sessionsDir, `${cleanHash}.json`);
      try {
        if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
      } catch {
        // Ignore cleanup failure
      }
    },
  };
}

interface UpstashPipelineResultItem {
  result?: unknown;
  error?: string;
}

/**
 * Multi-instance distributed state store backed by Upstash Redis REST / Vercel KV REST API.
 * Keeps rate-limits, model cooldowns, usage ledger, and cloud workspace snapshots synchronized
 * across replicas and serverless cold starts without requiring extra binary SDK dependencies.
 */
export function createUpstashRedisRestStore(
  restUrl: string,
  restToken: string,
  fetchImpl: typeof fetch = fetch
): SharedStateStore {
  const cleanBaseUrl = restUrl.replace(/\/+$/, '');

  const runPipeline = async (commands: string[][]): Promise<unknown[]> => {
    const resp = await fetchImpl(`${cleanBaseUrl}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${restToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) {
      throw new Error(`Upstash REST pipeline failed (${resp.status})`);
    }
    const items = (await resp.json()) as UpstashPipelineResultItem[];
    if (!Array.isArray(items)) {
      throw new Error('Unexpected Upstash REST pipeline response');
    }
    return items.map((item) => {
      if (item?.error) {
        throw new Error(item.error);
      }
      return item?.result;
    });
  };

  return {
    backendName: 'upstash-redis-rest',

    async checkRateLimit(key: string, maxRequests: number, windowMs: number) {
      const hashedIp = crypto.createHash('sha256').update(key).digest('hex').slice(0, 24);
      const rlKey = `physica:rl:${hashedIp}`;
      try {
        const [countRaw] = await runPipeline([
          ['INCR', rlKey],
          ['PEXPIRE', rlKey, String(Math.max(1000, windowMs)), 'NX'],
        ]);
        const count = Number(countRaw) || 1;
        return { allowed: count <= maxRequests, count };
      } catch {
        // Fail-open on transient Redis timeout so legitimate traffic is never blocked
        return { allowed: true, count: 1 };
      }
    },

    async getCooldownUntil(model: string) {
      try {
        const [val] = await runPipeline([['GET', `physica:cd:${model}`]]);
        const num = Number(val);
        return Number.isFinite(num) ? num : 0;
      } catch {
        return 0;
      }
    },

    async setCooldownUntil(model: string, untilMs: number) {
      const ttlMs = Math.max(1000, untilMs - Date.now());
      try {
        await runPipeline([
          ['SET', `physica:cd:${model}`, String(untilMs), 'PX', String(ttlMs)],
        ]);
      } catch {
        // Ignore transient cache error
      }
    },

    async clearCooldown(model: string) {
      try {
        await runPipeline([['DEL', `physica:cd:${model}`]]);
      } catch {
        // Ignore transient cache error
      }
    },

    async getUsageLedger(limit: number = 100) {
      try {
        const [rawList] = await runPipeline([
          ['LRANGE', 'physica:ledger', '0', String(Math.max(0, limit - 1))],
        ]);
        if (!Array.isArray(rawList)) return [];
        const entries: GeminiUsageLogEntry[] = [];
        for (const item of rawList) {
          if (typeof item === 'string') {
            try {
              entries.push(JSON.parse(item) as GeminiUsageLogEntry);
            } catch {
              // Skip malformed entry
            }
          }
        }
        return entries;
      } catch {
        return [];
      }
    },

    async appendUsageEntry(entry: GeminiUsageLogEntry, maxEntries: number = 250) {
      try {
        await runPipeline([
          ['LPUSH', 'physica:ledger', JSON.stringify(entry)],
          ['LTRIM', 'physica:ledger', '0', String(Math.max(0, maxEntries - 1))],
        ]);
      } catch {
        // Ignore transient ledger error
      }
    },

    async resetUsageLedger() {
      await runPipeline([['DEL', 'physica:ledger']]);
    },

    async getWorkspaceSnapshot(syncKeyHash: string) {
      const cleanHash = assertValidSyncKeyHash(syncKeyHash);
      const [raw] = await runPipeline([['GET', `physica:ws:${cleanHash}`]]);
      if (typeof raw !== 'string' || !raw) return null;
      try {
        const parsed = JSON.parse(raw) as WorkspaceSnapshotRecord;
        if (!parsed || typeof parsed.updatedAt !== 'string') return null;
        return parsed;
      } catch {
        return null;
      }
    },

    async saveWorkspaceSnapshot(syncKeyHash: string, payload: unknown) {
      const cleanHash = assertValidSyncKeyHash(syncKeyHash);
      const updatedAt = new Date().toISOString();
      const record: WorkspaceSnapshotRecord = { updatedAt, payload };
      await runPipeline([
        ['SET', `physica:ws:${cleanHash}`, JSON.stringify(record), 'EX', String(WORKSPACE_TTL_SECONDS)],
      ]);
      return { updatedAt };
    },

    async getUserAccount(accountIdHash: string) {
      const cleanHash = assertValidSyncKeyHash(accountIdHash);
      const [raw] = await runPipeline([['GET', `physica:user:${cleanHash}`]]);
      if (typeof raw !== 'string' || !raw) return null;
      try {
        const parsed = JSON.parse(raw) as UserAccountRecord;
        if (!parsed || typeof parsed.userId !== 'string' || typeof parsed.passwordHash !== 'string') {
          return null;
        }
        return parsed;
      } catch {
        return null;
      }
    },

    async createUserAccount(accountIdHash: string, record: UserAccountRecord) {
      const cleanHash = assertValidSyncKeyHash(accountIdHash);
      const [res] = await runPipeline([
        ['SET', `physica:user:${cleanHash}`, JSON.stringify(record), 'NX'],
      ]);
      return { created: res === 'OK' };
    },

    async getAuthSession(tokenHash: string) {
      const cleanHash = assertValidSyncKeyHash(tokenHash);
      const [raw] = await runPipeline([['GET', `physica:sess:${cleanHash}`]]);
      if (typeof raw !== 'string' || !raw) return null;
      try {
        const parsed = JSON.parse(raw) as AuthSessionRecord;
        if (!parsed || typeof parsed.userId !== 'string' || typeof parsed.expiresAt !== 'number') {
          return null;
        }
        if (parsed.expiresAt <= Date.now()) {
          await runPipeline([['DEL', `physica:sess:${cleanHash}`]]).catch(() => undefined);
          return null;
        }
        return parsed;
      } catch {
        return null;
      }
    },

    async saveAuthSession(
      tokenHash: string,
      session: AuthSessionRecord,
      ttlSeconds: number = DEFAULT_SESSION_TTL_SECONDS
    ) {
      const cleanHash = assertValidSyncKeyHash(tokenHash);
      const safeTtl = Math.max(60, Math.round(ttlSeconds));
      await runPipeline([
        ['SET', `physica:sess:${cleanHash}`, JSON.stringify(session), 'EX', String(safeTtl)],
      ]);
    },

    async deleteAuthSession(tokenHash: string) {
      const cleanHash = assertValidSyncKeyHash(tokenHash);
      try {
        await runPipeline([['DEL', `physica:sess:${cleanHash}`]]);
      } catch {
        // Ignore transient cleanup error
      }
    },
  };
}

export function createSharedStateStore(): SharedStateStore {
  const restUrl = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ''
  ).trim();
  const restToken = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ''
  ).trim();

  if (restUrl && restToken) {
    return createUpstashRedisRestStore(restUrl, restToken);
  }
  return createDiskAtomicStateStore(DEFAULT_DATA_DIR);
}

export const sharedStateStore: SharedStateStore = createSharedStateStore();
