import crypto from 'crypto';
import express from 'express';
import {
  sharedStateStore,
  type AuthSessionRecord,
  type SharedStateStore,
  type UserAccountRecord,
} from '../stateStore.ts';
import {
  clearSessionCookie,
  extractAuthTokenFromRequest,
  generateSessionToken,
  hashAccountId,
  hashPasswordScrypt,
  hashSessionToken,
  hashUserWorkspaceKey,
  normalizeAccountId,
  normalizeDisplayName,
  SESSION_TTL_SECONDS,
  setSessionCookie,
  verifyPasswordScrypt,
} from '../authUtils.ts';
import { normalizePersistedWorkspaceState } from '../../src/utils/workspacePersistence.ts';
import { mergeWorkspaceStates } from '../../src/utils/workspaceSync.ts';
import type { AuthUserProfile, PersistedWorkspaceState } from '../../src/types/physics.ts';

const AUTH_RATE_LIMIT_MAX = 15;
const AUTH_RATE_LIMIT_WINDOW_MS = 300_000;

function toPublicUserProfile(record: {
  userId: string;
  accountId: string;
  displayName: string;
  createdAt: string;
}): AuthUserProfile {
  return {
    userId: record.userId,
    accountId: record.accountId,
    displayName: record.displayName,
    createdAt: record.createdAt,
  };
}

function normalizeDeletedPaperIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 100);
}

function stripDeletedPapers(
  state: PersistedWorkspaceState,
  deletedIds: string[]
): PersistedWorkspaceState {
  if (deletedIds.length === 0) return state;
  const deletedSet = new Set(deletedIds);
  const filteredArchive = (state.savedPapersArchive || []).filter(
    (entry) => entry?.paperId && !deletedSet.has(entry.paperId)
  );
  const nextCurrentDoc =
    state.currentDocument && !deletedSet.has(state.currentDocument.paperId)
      ? state.currentDocument
      : filteredArchive[0]?.document ?? null;
  return {
    ...state,
    savedPapersArchive: filteredArchive,
    currentDocument: nextCurrentDoc,
  };
}

export function registerAuthRoutes(
  app: express.Express,
  store: SharedStateStore = sharedStateStore
): void {
  const resolveAuthenticatedSession = async (
    req: express.Request
  ): Promise<{ token: string; session: AuthSessionRecord } | null> => {
    const token = extractAuthTokenFromRequest(req);
    if (!token) return null;
    const session = await store.getAuthSession(hashSessionToken(token));
    if (!session) return null;
    return { token, session };
  };

  const checkAuthAttemptLimit = async (req: express.Request, scope: string): Promise<boolean> => {
    const clientIp = req.ip || req.socket.remoteAddress || 'local';
    const rl = await store.checkRateLimit(
      `auth:${scope}:${clientIp}`,
      AUTH_RATE_LIMIT_MAX,
      AUTH_RATE_LIMIT_WINDOW_MS
    );
    return rl.allowed;
  };

  app.post('/api/auth/register', async (req, res) => {
    try {
      if (!(await checkAuthAttemptLimit(req, 'register'))) {
        res.status(429).json({
          error: '注册或登录尝试过于频繁，请 5 分钟后再试。',
        });
        return;
      }

      const body = (req.body || {}) as {
        accountId?: unknown;
        password?: unknown;
        displayName?: unknown;
      };
      const accountId = normalizeAccountId(body.accountId);
      if (!accountId) {
        res.status(400).json({
          error: '账号格式无效（请输入 3–64 位邮箱或字母/数字用户名，可含 . _ -）。',
        });
        return;
      }

      if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
        res.status(400).json({
          error: '密码长度需在 6–128 位之间。',
        });
        return;
      }

      const displayName = normalizeDisplayName(body.displayName, accountId);
      const { salt, hash } = hashPasswordScrypt(body.password);
      const createdAt = new Date().toISOString();
      const record: UserAccountRecord = {
        userId: crypto.randomUUID(),
        accountId,
        displayName,
        passwordSalt: salt,
        passwordHash: hash,
        createdAt,
      };

      const { created } = await store.createUserAccount(hashAccountId(accountId), record);
      if (!created) {
        res.status(409).json({
          error: '该账号已注册，请直接切换到登录。',
        });
        return;
      }

      const token = generateSessionToken();
      const session: AuthSessionRecord = {
        userId: record.userId,
        accountId: record.accountId,
        displayName: record.displayName,
        createdAt,
        expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000,
      };
      await store.saveAuthSession(hashSessionToken(token), session, SESSION_TTL_SECONDS);
      setSessionCookie(req, res, token);

      res.status(201).json({
        ok: true,
        token,
        user: toPublicUserProfile(record),
        persistenceMode: store.backendName,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '账号注册失败';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      if (!(await checkAuthAttemptLimit(req, 'login'))) {
        res.status(429).json({
          error: '登录尝试过于频繁，请 5 分钟后再试。',
        });
        return;
      }

      const body = (req.body || {}) as {
        accountId?: unknown;
        password?: unknown;
      };
      const accountId = normalizeAccountId(body.accountId);
      if (!accountId || typeof body.password !== 'string' || !body.password) {
        res.status(400).json({ error: '请输入有效的账号与密码。' });
        return;
      }

      const user = await store.getUserAccount(hashAccountId(accountId));
      if (!user || !verifyPasswordScrypt(body.password, user.passwordSalt, user.passwordHash)) {
        res.status(401).json({ error: '账号或密码错误，请核对后重试。' });
        return;
      }

      const token = generateSessionToken();
      const session: AuthSessionRecord = {
        userId: user.userId,
        accountId: user.accountId,
        displayName: user.displayName,
        createdAt: new Date().toISOString(),
        expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000,
      };
      await store.saveAuthSession(hashSessionToken(token), session, SESSION_TTL_SECONDS);
      setSessionCookie(req, res, token);

      const snapshot = await store.getWorkspaceSnapshot(hashUserWorkspaceKey(user.userId));
      const normalizedSnapshot = snapshot ? normalizePersistedWorkspaceState(snapshot.payload) : null;

      res.json({
        ok: true,
        token,
        user: toPublicUserProfile(user),
        persistenceMode: store.backendName,
        cloudSummary: {
          hasWorkspace: Boolean(normalizedSnapshot),
          updatedAt: snapshot?.updatedAt ?? null,
          archivedPapersCount: normalizedSnapshot?.savedPapersArchive?.length ?? 0,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登录失败';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/auth/me', async (req, res) => {
    try {
      const auth = await resolveAuthenticatedSession(req);
      if (!auth) {
        res.json({
          ok: true,
          authenticated: false,
          user: null,
          persistenceMode: store.backendName,
        });
        return;
      }

      res.json({
        ok: true,
        authenticated: true,
        user: toPublicUserProfile(auth.session),
        persistenceMode: store.backendName,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登录状态校验失败';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    try {
      const token = extractAuthTokenFromRequest(req);
      if (token) {
        await store.deleteAuthSession(hashSessionToken(token));
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '退出登录失败';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/auth/workspace', async (req, res) => {
    try {
      const auth = await resolveAuthenticatedSession(req);
      if (!auth) {
        res.status(401).json({ error: '请先登录账号后再读取云端文档。' });
        return;
      }

      const found = await store.getWorkspaceSnapshot(hashUserWorkspaceKey(auth.session.userId));
      const normalized = found ? normalizePersistedWorkspaceState(found.payload) : null;
      res.json({
        ok: true,
        hasWorkspace: Boolean(normalized),
        updatedAt: found?.updatedAt ?? null,
        workspace: normalized,
        persistenceMode: store.backendName,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '读取云端账号文档失败';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/workspace/sync', async (req, res) => {
    try {
      const auth = await resolveAuthenticatedSession(req);
      if (!auth) {
        res.status(401).json({ error: '登录状态已失效，请重新登录。' });
        return;
      }

      const body = (req.body || {}) as {
        workspace?: unknown;
        deletedPaperIds?: unknown;
        mode?: unknown;
      };
      if (!body.workspace || typeof body.workspace !== 'object' || Array.isArray(body.workspace)) {
        res.status(400).json({ error: '缺少有效的工作区快照负载。' });
        return;
      }

      const incomingNormalized = normalizePersistedWorkspaceState(body.workspace);
      if (!incomingNormalized) {
        res.status(400).json({ error: '工作区数据格式无效，无法同步。' });
        return;
      }

      const deletedPaperIds = normalizeDeletedPaperIds(body.deletedPaperIds);
      const syncMode = body.mode === 'replace' ? 'replace' : 'merge';
      const wsKeyHash = hashUserWorkspaceKey(auth.session.userId);
      const existing = await store.getWorkspaceSnapshot(wsKeyHash);

      let finalWorkspace: PersistedWorkspaceState;
      if (existing?.payload && syncMode !== 'replace') {
        try {
          finalWorkspace = mergeWorkspaceStates(incomingNormalized, existing.payload, {
            deletedPaperIds,
          });
        } catch {
          finalWorkspace = stripDeletedPapers(incomingNormalized, deletedPaperIds);
        }
      } else {
        finalWorkspace = stripDeletedPapers(incomingNormalized, deletedPaperIds);
      }

      const saved = await store.saveWorkspaceSnapshot(wsKeyHash, finalWorkspace);
      res.json({
        ok: true,
        updatedAt: saved.updatedAt,
        persistenceMode: store.backendName,
        archivedPapersCount: (finalWorkspace.savedPapersArchive || []).length,
        workspace: finalWorkspace,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '账号云端文档同步失败';
      res.status(500).json({ error: msg });
    }
  });
}
