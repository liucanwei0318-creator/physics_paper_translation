import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuthUserProfile,
  CloudSyncState,
  PersistedWorkspaceState,
} from '../types/physics';
import { mergeWorkspaceStates } from '../utils/workspaceSync';
import {
  clearStoredAuthToken,
  fetchAuthMe,
  logoutAccount,
  pullAccountWorkspace,
  saveStoredAuthToken,
  syncAccountWorkspace,
  type AuthResponsePayload,
  type PersistenceBackendMode,
} from '../utils/authClient';

interface UseCloudAccountSyncParams {
  currentWorkspaceState: PersistedWorkspaceState;
  isTranslatingFull: boolean;
  onApplyCloudWorkspace: (
    nextState: PersistedWorkspaceState,
    sourceLabel: string,
    options?: { silent?: boolean }
  ) => void;
  showToast: (msg: string) => void;
}

const AUTO_SYNC_DEBOUNCE_MS = 2000;
const VISIBILITY_PULL_COOLDOWN_MS = 25_000;

export function computeSyncFingerprint(state: PersistedWorkspaceState): string {
  const archiveSig = (state.savedPapersArchive || [])
    .map((p) => `${p.paperId}:${p.savedAt}:${p.completedChunks}/${p.totalChunks}`)
    .join(',');
  const docSectionsCount = state.currentDocument?.sections?.length ?? 0;
  const docParaCount = (state.currentDocument?.sections || []).reduce(
    (sum, s) => sum + (s.paragraphs?.length || 0),
    0
  );
  const materialsSig = (state.materials || [])
    .map((m) => `${m.id}:${m.readScope}:${m.chapterBreakdown?.length || 0}`)
    .join(',');
  const nodesSig = (state.knowledgeNodes || [])
    .map((n) => `${n.id}:${n.level}`)
    .join(',');
  const chatsSig = Object.entries(state.paperChatHistory || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pid, turns]) => `${pid}:${turns.length}:${turns[turns.length - 1]?.id || ''}`)
    .join(',');
  const mindMapsSig = Object.entries(state.derivationMindMapsByPaperId || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pid, maps]) => `${pid}:${Object.keys(maps || {}).sort().join(';')}`)
    .join(',');
  const inProgressDone = state.inProgressTranslation
    ? state.inProgressTranslation.outcomes.filter(
        (o) => o.status === 'completed' || o.status === 'degraded' || o.status === 'failed'
      ).length
    : -1;

  return JSON.stringify({
    archiveSig,
    currentDocId: state.currentDocument?.paperId || '',
    docSectionsCount,
    docParaCount,
    preId: state.currentPreAnalysis?.titleEn || '',
    materialsSig,
    nodesSig,
    chatsSig,
    mindMapsSig,
    inProgressPaperId: state.inProgressTranslation?.paperId || '',
    inProgressDone,
    feedbackCount: (state.feedbackHistory || []).length,
    settings: {
      level: state.settings?.annotationDetailLevel ?? 3,
      width: state.settings?.manuscriptWidthPercent ?? 58,
      model: state.settings?.preferredGeminiModel ?? 'gemini-4-hydrogen',
      routing: state.settings?.modelRoutingMode ?? 'auto_cascade',
      tier: state.settings?.geminiAccountTier ?? 'free',
      budget: state.settings?.dailyTokenBudget ?? 500000,
    },
  });
}

function hasMeaningfulWorkspaceContent(state: PersistedWorkspaceState): boolean {
  return (
    (state.savedPapersArchive?.length ?? 0) > 0 ||
    Boolean(state.currentDocument) ||
    (state.materials?.length ?? 0) > 0 ||
    Boolean(state.currentPreAnalysis)
  );
}

/**
 * Manages authenticated user session, cross-device pull-on-restore / focus refresh,
 * and debounced automatic push when local papers or knowledge background change.
 */
export function useCloudAccountSync({
  currentWorkspaceState,
  isTranslatingFull,
  onApplyCloudWorkspace,
  showToast,
}: UseCloudAccountSyncParams) {
  const [authUser, setAuthUser] = useState<AuthUserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [persistenceMode, setPersistenceMode] =
    useState<PersistenceBackendMode>('disk-atomic');
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('idle');
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  const latestWorkspaceRef = useRef<PersistedWorkspaceState>(currentWorkspaceState);
  latestWorkspaceRef.current = currentWorkspaceState;

  const latestFingerprint = useMemo(
    () => computeSyncFingerprint(currentWorkspaceState),
    [currentWorkspaceState]
  );

  const lastSyncedFingerprintRef = useRef<string>('');
  const pendingDeletedPaperIdsRef = useRef<Set<string>>(new Set());
  const isSyncingRef = useRef<boolean>(false);
  const lastPullTimestampRef = useRef<number>(0);

  const performBidirectionalSync = useCallback(
    async (options?: {
      sourceLabel?: string;
      silent?: boolean;
      pullFirst?: boolean;
      overrideMode?: 'merge' | 'replace';
    }): Promise<PersistedWorkspaceState | null> => {
      if (isSyncingRef.current) return null;
      isSyncingRef.current = true;
      setCloudSyncState('syncing');
      setCloudSyncError(null);

      try {
        let localSnapshot = latestWorkspaceRef.current;
        const deletedIds = Array.from(pendingDeletedPaperIdsRef.current);

        if (options?.pullFirst) {
          const pulled = await pullAccountWorkspace();
          setPersistenceMode(pulled.persistenceMode);
          lastPullTimestampRef.current = Date.now();

          if (pulled.workspace) {
            const merged = mergeWorkspaceStates(localSnapshot, pulled.workspace, {
              deletedPaperIds: deletedIds,
            });
            const mergedFp = computeSyncFingerprint(merged);
            const cloudFp = computeSyncFingerprint(pulled.workspace);

            if (mergedFp !== computeSyncFingerprint(localSnapshot)) {
              onApplyCloudWorkspace(
                merged,
                options.sourceLabel || '账号云端自动同步',
                { silent: Boolean(options.silent) }
              );
              localSnapshot = merged;
            }

            // Skip redundant push when cloud already matches merged state and there are no deletions
            if (mergedFp === cloudFp && deletedIds.length === 0) {
              lastSyncedFingerprintRef.current = mergedFp;
              setLastCloudSyncAt(pulled.updatedAt || new Date().toISOString());
              setCloudSyncState('synced');
              return merged;
            }
          } else if (!hasMeaningfulWorkspaceContent(localSnapshot) && deletedIds.length === 0) {
            lastSyncedFingerprintRef.current = computeSyncFingerprint(localSnapshot);
            setCloudSyncState('synced');
            return localSnapshot;
          }
        }

        const synced = await syncAccountWorkspace(localSnapshot, {
          deletedPaperIds: deletedIds,
          mode: options?.overrideMode,
        });
        pendingDeletedPaperIdsRef.current.clear();
        setPersistenceMode(synced.persistenceMode);

        const remoteMergedFp = computeSyncFingerprint(synced.workspace);
        if (remoteMergedFp !== computeSyncFingerprint(localSnapshot)) {
          onApplyCloudWorkspace(
            synced.workspace,
            options?.sourceLabel || '账号云端自动同步',
            { silent: true }
          );
        }

        lastSyncedFingerprintRef.current = remoteMergedFp;
        setLastCloudSyncAt(synced.updatedAt);
        setCloudSyncState('synced');
        return synced.workspace;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '云端同步失败';
        setCloudSyncError(msg);
        setCloudSyncState('error');
        if (msg.includes('登录状态') || msg.includes('请先登录')) {
          clearStoredAuthToken();
          setAuthUser(null);
        }
        return null;
      } finally {
        isSyncingRef.current = false;
      }
    },
    [onApplyCloudWorkspace]
  );

  // Restore session silently on mount and pull cloud documents if signed in
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await fetchAuthMe();
        if (cancelled) return;
        setPersistenceMode(me.persistenceMode);
        if (me.authenticated && me.user) {
          setAuthUser(me.user);
          await performBidirectionalSync({
            sourceLabel: '账号云端自动恢复',
            silent: true,
            pullFirst: true,
          });
        } else {
          clearStoredAuthToken();
        }
      } catch {
        // Offline or unreachable backend: remain functional locally
      } finally {
        if (!cancelled) {
          setAuthChecked(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [performBidirectionalSync]);

  // Debounced auto-push whenever local workspace fingerprint changes while authenticated
  useEffect(() => {
    if (!authUser || !authChecked || isTranslatingFull) return;
    if (
      latestFingerprint === lastSyncedFingerprintRef.current &&
      pendingDeletedPaperIdsRef.current.size === 0
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void performBidirectionalSync({ silent: true, pullFirst: false });
    }, AUTO_SYNC_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [authUser, authChecked, isTranslatingFull, latestFingerprint, performBidirectionalSync]);

  // Refresh from cloud when user switches back to this browser tab on another device
  useEffect(() => {
    if (!authUser) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || isTranslatingFull) return;
      if (Date.now() - lastPullTimestampRef.current < VISIBILITY_PULL_COOLDOWN_MS) {
        return;
      }
      void performBidirectionalSync({
        sourceLabel: '跨设备云端刷新',
        silent: true,
        pullFirst: true,
      });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [authUser, isTranslatingFull, performBidirectionalSync]);

  const handleAuthenticated = useCallback(
    async (payload: AuthResponsePayload) => {
      if (payload.token) {
        saveStoredAuthToken(payload.token);
      }
      setPersistenceMode(payload.persistenceMode);
      setAuthUser(payload.user);
      setAuthChecked(true);

      const merged = await performBidirectionalSync({
        sourceLabel: `账号「${payload.user.displayName}」云端同步`,
        silent: true,
        pullFirst: true,
      });

      if (merged) {
        const paperCount = (merged.savedPapersArchive || []).length;
        showToast(
          `● 已登录账号「${payload.user.displayName}」，云端文档已同步（当前共 ${paperCount} 篇论文，跨设备自动同步已开启）。`
        );
      }
    },
    [performBidirectionalSync, showToast]
  );

  const handleLogout = useCallback(async () => {
    await logoutAccount();
    setAuthUser(null);
    setCloudSyncState('idle');
    setCloudSyncError(null);
    lastSyncedFingerprintRef.current = '';
    pendingDeletedPaperIdsRef.current.clear();
    showToast('已退出云端账号（当前浏览器本地缓存的文稿仍为您保留）。');
  }, [showToast]);

  const syncNow = useCallback(async () => {
    if (!authUser) return null;
    return performBidirectionalSync({
      sourceLabel: `账号「${authUser.displayName}」手动双向同步`,
      silent: false,
      pullFirst: true,
    });
  }, [authUser, performBidirectionalSync]);

  const recordDeletedPaperId = useCallback(
    (paperId: string) => {
      const clean = paperId.trim();
      if (!clean || !authUser) return;
      pendingDeletedPaperIdsRef.current.add(clean);
      window.setTimeout(() => {
        if (!isSyncingRef.current) {
          void performBidirectionalSync({ silent: true, pullFirst: false });
        }
      }, 150);
    },
    [authUser, performBidirectionalSync]
  );

  return {
    authUser,
    authChecked,
    persistenceMode,
    cloudSyncState,
    lastCloudSyncAt,
    cloudSyncError,
    handleAuthenticated,
    handleLogout,
    syncNow,
    recordDeletedPaperId,
  };
}
