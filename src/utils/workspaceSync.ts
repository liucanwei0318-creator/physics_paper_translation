import type {
  ArchivedPaperEntry,
  DerivationMindMapTree,
  DynamicFeedbackEvent,
  PaperChatTurn,
  PersistedWorkspaceState,
} from '../types/physics.ts';
import {
  MAX_ARCHIVED_PAPERS,
  deduplicateReadingMaterials,
  normalizePersistedWorkspaceState,
} from './workspacePersistence.ts';

export const SYNC_PASSPHRASE_STORAGE_KEY = 'physica_annotate_sync_passphrase_v1';

const PASSPHRASE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function generateRandomSyncPassphrase(): string {
  const randomBytes = new Uint8Array(12);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < randomBytes.length; i++) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(
    randomBytes,
    (b) => PASSPHRASE_ALPHABET[b % PASSPHRASE_ALPHABET.length]
  );
  return `phys-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars
    .slice(8, 12)
    .join('')}`;
}

export function loadSavedSyncPassphrase(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return (window.localStorage.getItem(SYNC_PASSPHRASE_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveSyncPassphrase(passphrase: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = passphrase.trim();
    if (!clean) {
      window.localStorage.removeItem(SYNC_PASSPHRASE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SYNC_PASSPHRASE_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Merges a remotely pulled or JSON-imported workspace snapshot cleanly into local state,
 * deduplicating textbooks/knowledge nodes, keeping newer paper archives, and unioning chat turns.
 */
export function mergeWorkspaceStates(
  local: PersistedWorkspaceState,
  remoteRaw: unknown,
  options?: { deletedPaperIds?: string[] }
): PersistedWorkspaceState {
  const remote = normalizePersistedWorkspaceState(remoteRaw);
  if (!remote) {
    throw new Error('云端/备份工作区数据格式无效，无法完成合并。');
  }

  const deletedSet = new Set(
    (options?.deletedPaperIds || [])
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter(Boolean)
  );

  const deduped = deduplicateReadingMaterials(
    [...remote.materials, ...local.materials],
    [...remote.knowledgeNodes, ...local.knowledgeNodes]
  );

  // Merge archived papers by paperId, picking the entry with the newer savedAt timestamp and honoring deletions
  const archiveById = new Map<string, ArchivedPaperEntry>();
  for (const entry of [...(local.savedPapersArchive || []), ...(remote.savedPapersArchive || [])]) {
    if (!entry?.paperId || deletedSet.has(entry.paperId)) continue;
    const existing = archiveById.get(entry.paperId);
    if (!existing || (entry.savedAt || '') > (existing.savedAt || '')) {
      archiveById.set(entry.paperId, entry);
    }
  }
  const mergedArchive = [...archiveById.values()]
    .sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))
    .slice(0, MAX_ARCHIVED_PAPERS);

  // Merge per-paper companion chat histories without duplicating message IDs
  const mergedChats: Record<string, PaperChatTurn[]> = {};
  const allChatPaperIds = new Set([
    ...Object.keys(local.paperChatHistory || {}),
    ...Object.keys(remote.paperChatHistory || {}),
  ]);
  for (const pid of allChatPaperIds) {
    const seenIds = new Set<string>();
    const combined: PaperChatTurn[] = [];
    for (const turn of [
      ...(local.paperChatHistory?.[pid] || []),
      ...(remote.paperChatHistory?.[pid] || []),
    ]) {
      if (!seenIds.has(turn.id)) {
        seenIds.add(turn.id);
        combined.push(turn);
      }
    }
    mergedChats[pid] = combined;
  }

  // Merge derivation mind maps per paper & paragraph
  const mergedMindMaps: Record<string, Record<string, DerivationMindMapTree>> = {};
  const allMapPaperIds = new Set([
    ...Object.keys(local.derivationMindMapsByPaperId || {}),
    ...Object.keys(remote.derivationMindMapsByPaperId || {}),
  ]);
  for (const pid of allMapPaperIds) {
    mergedMindMaps[pid] = {
      ...(remote.derivationMindMapsByPaperId?.[pid] || {}),
      ...(local.derivationMindMapsByPaperId?.[pid] || {}),
    };
  }

  // Merge dynamic feedback history uniquely by id
  const feedbackMap = new Map<string, DynamicFeedbackEvent>();
  for (const ev of [...(remote.feedbackHistory || []), ...(local.feedbackHistory || [])]) {
    if (ev?.id && !feedbackMap.has(ev.id)) {
      feedbackMap.set(ev.id, ev);
    }
  }

  const isLocalBlank =
    local.materials.length === 0 && !local.currentDocument && !local.currentPreAnalysis;

  const chosenCurrentDocumentRaw = isLocalBlank
    ? remote.currentDocument
    : local.currentDocument ?? remote.currentDocument;
  const chosenCurrentDocument =
    chosenCurrentDocumentRaw && !deletedSet.has(chosenCurrentDocumentRaw.paperId)
      ? chosenCurrentDocumentRaw
      : mergedArchive[0]?.document ?? null;

  return {
    materials: deduped.materials,
    knowledgeNodes: deduped.knowledgeNodes,
    report: local.report ?? remote.report,
    currentPreAnalysis: isLocalBlank
      ? remote.currentPreAnalysis
      : local.currentPreAnalysis ?? remote.currentPreAnalysis,
    currentDocument: chosenCurrentDocument,
    paperTitleEn: local.paperTitleEn || remote.paperTitleEn,
    paperAuthors: local.paperAuthors || remote.paperAuthors,
    paperArxivId: local.paperArxivId || remote.paperArxivId,
    paperRawText: local.paperRawText || remote.paperRawText,
    isPreAnalysisConfirmed: isLocalBlank
      ? remote.isPreAnalysisConfirmed
      : local.isPreAnalysisConfirmed || remote.isPreAnalysisConfirmed,
    feedbackHistory: [...feedbackMap.values()],
    paperChatHistory: mergedChats,
    activeParagraphByPaperId: {
      ...(remote.activeParagraphByPaperId || {}),
      ...(local.activeParagraphByPaperId || {}),
    },
    activeTab: isLocalBlank ? remote.activeTab : local.activeTab,
    derivationMindMapsByPaperId: mergedMindMaps,
    settings: isLocalBlank ? remote.settings : local.settings ?? remote.settings,
    inProgressTranslation: local.inProgressTranslation ?? remote.inProgressTranslation,
    savedPapersArchive: mergedArchive,
  };
}

export function serializeWorkspaceBackupJson(state: PersistedWorkspaceState): string {
  return JSON.stringify(
    {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      workspace: state,
    },
    null,
    2
  );
}

export function parseWorkspaceBackupJson(rawJson: string): PersistedWorkspaceState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式。');
  }
  const candidate =
    parsed &&
    typeof parsed === 'object' &&
    'workspace' in parsed &&
    (parsed as { workspace?: unknown }).workspace &&
    typeof (parsed as { workspace?: unknown }).workspace === 'object'
      ? (parsed as { workspace: unknown }).workspace
      : parsed;

  const normalized = normalizePersistedWorkspaceState(candidate);
  if (!normalized) {
    throw new Error('JSON 文件缺少有效的 PhysicaAnnotate 工作区数据结构。');
  }
  return normalized;
}
