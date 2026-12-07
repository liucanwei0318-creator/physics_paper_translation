import type { AuthUserProfile, PersistedWorkspaceState } from '../types/physics';
import { apiFetch } from './quotaTracker';

export const AUTH_TOKEN_STORAGE_KEY = 'physica_annotate_auth_token_v1';

export type PersistenceBackendMode = 'upstash-redis-rest' | 'disk-atomic';

export interface AuthResponsePayload {
  ok: boolean;
  token?: string;
  user: AuthUserProfile;
  persistenceMode: PersistenceBackendMode;
  cloudSummary?: {
    hasWorkspace: boolean;
    updatedAt: string | null;
    archivedPapersCount: number;
  };
}

export interface AuthMeResponsePayload {
  ok: boolean;
  authenticated: boolean;
  user: AuthUserProfile | null;
  persistenceMode: PersistenceBackendMode;
}

export interface AccountWorkspacePullPayload {
  ok: boolean;
  hasWorkspace: boolean;
  updatedAt: string | null;
  workspace: PersistedWorkspaceState | null;
  persistenceMode: PersistenceBackendMode;
}

export interface AccountWorkspaceSyncPayload {
  ok: boolean;
  updatedAt: string;
  persistenceMode: PersistenceBackendMode;
  archivedPapersCount: number;
  workspace: PersistedWorkspaceState;
}

export function loadStoredAuthToken(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return (window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveStoredAuthToken(token: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = token.trim();
    if (!clean) {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function clearStoredAuthToken(): void {
  saveStoredAuthToken('');
}

export function buildAuthHeaders(): Record<string, string> {
  const token = loadStoredAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseJsonOrThrow<T>(resp: Response, fallbackMsg: string): Promise<T> {
  const data = (await resp.json().catch(() => ({}))) as { error?: string } & T;
  if (!resp.ok) {
    throw new Error(data.error || `${fallbackMsg} (HTTP ${resp.status})`);
  }
  return data;
}

export async function fetchAuthMe(): Promise<AuthMeResponsePayload> {
  const resp = await apiFetch('/api/auth/me', {
    method: 'GET',
    headers: buildAuthHeaders(),
  });
  return parseJsonOrThrow<AuthMeResponsePayload>(resp, '校验登录状态失败');
}

export async function registerAccount(input: {
  accountId: string;
  password: string;
  displayName?: string;
}): Promise<AuthResponsePayload> {
  const resp = await apiFetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<AuthResponsePayload>(resp, '注册账号失败');
}

export async function loginAccount(input: {
  accountId: string;
  password: string;
}): Promise<AuthResponsePayload> {
  const resp = await apiFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<AuthResponsePayload>(resp, '登录账号失败');
}

export async function logoutAccount(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', {
      method: 'POST',
      headers: buildAuthHeaders(),
    });
  } finally {
    clearStoredAuthToken();
  }
}

export async function pullAccountWorkspace(): Promise<AccountWorkspacePullPayload> {
  const resp = await apiFetch('/api/auth/workspace', {
    method: 'GET',
    headers: buildAuthHeaders(),
  });
  return parseJsonOrThrow<AccountWorkspacePullPayload>(resp, '获取账号云端文档失败');
}

export async function syncAccountWorkspace(
  workspace: PersistedWorkspaceState,
  options?: { deletedPaperIds?: string[]; mode?: 'merge' | 'replace' }
): Promise<AccountWorkspaceSyncPayload> {
  const resp = await apiFetch('/api/auth/workspace/sync', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(),
    },
    body: JSON.stringify({
      workspace,
      deletedPaperIds: options?.deletedPaperIds,
      mode: options?.mode,
    }),
  });
  return parseJsonOrThrow<AccountWorkspaceSyncPayload>(resp, '同步云端文档失败');
}
