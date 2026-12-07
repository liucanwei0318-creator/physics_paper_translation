import type {
  ActiveWorkspaceTab,
  ArchivedPaperEntry,
  ChunkTranslationOutcome,
  DerivationMindMapTree,
  InProgressTranslationSnapshot,
  KnowledgeNode,
  PaperChatTurn,
  PersistedWorkspaceState,
  ReadingMaterial,
  TranslatedPaperDocument,
} from '../types/physics.ts';
import { normalizeWorkspaceSettings } from './annotationSettings.ts';
import {
  normalizeTranslatedPaperDocument,
  normalizeTranslatedSection,
} from './paperChunker.ts';
import { matchTextbookCatalog } from './scopeParser.ts';

export const WORKSPACE_STORAGE_KEY = 'physica_annotate_workspace_v2';
export const MAX_ARCHIVED_PAPERS = 15;

const VALID_TABS: ReadonlySet<ActiveWorkspaceTab> = new Set([
  'knowledge',
  'pre_analysis',
  'translation',
  'verification',
]);

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getBrowserStorage(): StorageAdapter | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeInProgressTranslation(
  raw: unknown
): InProgressTranslationSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<InProgressTranslationSnapshot>;
  if (!Array.isArray(r.chunks) || r.chunks.length === 0) return null;
  if (!Array.isArray(r.outcomes)) return null;

  const normalizedOutcomes: ChunkTranslationOutcome[] = r.outcomes.map((o, idx) => {
    const safeSec = o?.section
      ? normalizeTranslatedSection(o.section, o.chunkIndex ?? idx)
      : undefined;
    return {
      chunkIndex: typeof o?.chunkIndex === 'number' ? o.chunkIndex : idx,
      sectionNumber: typeof o?.sectionNumber === 'string' ? o.sectionNumber : String(idx + 1),
      sectionTitleEn: typeof o?.sectionTitleEn === 'string' ? o.sectionTitleEn : `Section ${idx + 1}`,
      status:
        o?.status === 'completed' ||
        o?.status === 'degraded' ||
        o?.status === 'failed' ||
        o?.status === 'running'
          ? o.status === 'running'
            ? 'pending'
            : o.status
          : 'pending',
      titleZh: typeof o?.titleZh === 'string' ? o.titleZh : undefined,
      translatedAbstractZh:
        typeof o?.translatedAbstractZh === 'string' ? o.translatedAbstractZh : undefined,
      section: safeSec,
      terminologyItems: Array.isArray(o?.terminologyItems) ? o.terminologyItems : [],
      generationMeta: o?.generationMeta,
      errorMessage: typeof o?.errorMessage === 'string' ? o.errorMessage : undefined,
    };
  });

  return {
    paperId: typeof r.paperId === 'string' && r.paperId.trim() ? r.paperId : 'paper-in-progress',
    titleEn: typeof r.titleEn === 'string' ? r.titleEn : '',
    titleZh: typeof r.titleZh === 'string' ? r.titleZh : '',
    authors: typeof r.authors === 'string' ? r.authors : '',
    arxivIdOrDoi: typeof r.arxivIdOrDoi === 'string' ? r.arxivIdOrDoi : '',
    rawTextHash: typeof r.rawTextHash === 'string' ? r.rawTextHash : '',
    annotationDetailLevel: normalizeWorkspaceSettings({
      annotationDetailLevel: r.annotationDetailLevel,
    }).annotationDetailLevel,
    chunks: r.chunks,
    outcomes: normalizedOutcomes,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString(),
  };
}

export function computeDocumentSectionCounts(
  doc: TranslatedPaperDocument,
  fallbackCompleted?: number,
  fallbackTotal?: number
): { completedChunks: number; degradedChunks: number; totalChunks: number } {
  const summary = doc.chunkStatusSummary;
  if (summary && typeof summary.totalChunks === 'number' && summary.totalChunks > 0) {
    const degraded = (summary.degradedChunks || 0) + (summary.failedChunks || 0);
    return {
      completedChunks: Math.max(0, summary.geminiChunks || 0),
      degradedChunks: Math.max(0, degraded),
      totalChunks: summary.totalChunks,
    };
  }

  const sections = Array.isArray(doc.sections) ? doc.sections : [];
  const degradedInSections = sections.filter((s) => Boolean(s?.generationMeta?.degraded)).length;
  if (degradedInSections > 0) {
    const completed = Math.max(0, sections.length - degradedInSections);
    const total = Math.max(sections.length, fallbackTotal || sections.length);
    return {
      completedChunks: completed,
      degradedChunks: degradedInSections,
      totalChunks: total,
    };
  }

  const total =
    typeof fallbackTotal === 'number' && fallbackTotal > 0 ? fallbackTotal : sections.length;
  const completed =
    typeof fallbackCompleted === 'number' && fallbackCompleted >= 0
      ? Math.min(fallbackCompleted, total || fallbackCompleted)
      : sections.length;
  return {
    completedChunks: completed,
    degradedChunks: 0,
    totalChunks: total,
  };
}

export function getMaterialCanonicalKey(mat: Pick<ReadingMaterial, 'title' | 'authors'>): string {
  const matched = matchTextbookCatalog(mat.title || '', mat.authors || '');
  if (matched) {
    return `catalog:${matched.id}`;
  }
  return `title:${(mat.title || '')
    .toLowerCase()
    .replace(/[\s《》〈〉()（）[\]【】:：,，.。'"-]+/g, '')}`;
}

export function deduplicateReadingMaterials(
  materials: ReadingMaterial[],
  knowledgeNodes: KnowledgeNode[]
): { materials: ReadingMaterial[]; knowledgeNodes: KnowledgeNode[] } {
  const safeMats = Array.isArray(materials) ? materials : [];
  const safeNodes = Array.isArray(knowledgeNodes) ? knowledgeNodes : [];
  if (safeMats.length <= 1) {
    return { materials: safeMats, knowledgeNodes: safeNodes };
  }

  const keptMaterials: ReadingMaterial[] = [];
  const keyToPrimaryId = new Map<string, string>();
  const replacedIdToPrimaryId = new Map<string, string>();

  for (const mat of safeMats) {
    if (!mat || typeof mat !== 'object') continue;
    const key = getMaterialCanonicalKey(mat);
    const existingPrimaryId = keyToPrimaryId.get(key);
    if (!existingPrimaryId) {
      keyToPrimaryId.set(key, mat.id);
      keptMaterials.push(mat);
    } else {
      replacedIdToPrimaryId.set(mat.id, existingPrimaryId);
    }
  }

  if (replacedIdToPrimaryId.size === 0) {
    return { materials: keptMaterials, knowledgeNodes: safeNodes };
  }

  const remappedNodes: KnowledgeNode[] = [];
  const seenNodeConceptKeys = new Set<string>();
  for (const node of safeNodes) {
    if (!node || typeof node !== 'object') continue;
    const nextSourceIds = Array.from(
      new Set(
        (node.sourceMaterialIds || []).map((id) => replacedIdToPrimaryId.get(id) || id)
      )
    );
    const conceptKey = `${(node.conceptNameZh || '').trim()}::${(
      node.conceptNameEn || ''
    )
      .trim()
      .toLowerCase()}`;
    if (seenNodeConceptKeys.has(conceptKey)) {
      continue;
    }
    seenNodeConceptKeys.add(conceptKey);
    remappedNodes.push({
      ...node,
      sourceMaterialIds: nextSourceIds,
    });
  }

  return { materials: keptMaterials, knowledgeNodes: remappedNodes };
}

function normalizeArchivedPaperEntry(raw: unknown): ArchivedPaperEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<ArchivedPaperEntry>;
  const normalizedDoc = normalizeTranslatedPaperDocument(r.document);
  if (!normalizedDoc) return null;

  const counts = computeDocumentSectionCounts(
    normalizedDoc,
    r.completedChunks,
    r.totalChunks
  );

  return {
    paperId:
      typeof r.paperId === 'string' && r.paperId.trim()
        ? r.paperId
        : normalizedDoc.paperId,
    titleZh:
      typeof r.titleZh === 'string' && r.titleZh.trim()
        ? r.titleZh
        : normalizedDoc.titleZh,
    titleEn:
      typeof r.titleEn === 'string' && r.titleEn.trim()
        ? r.titleEn
        : normalizedDoc.titleEn,
    authors: typeof r.authors === 'string' ? r.authors : normalizedDoc.authors,
    arxivIdOrDoi:
      typeof r.arxivIdOrDoi === 'string' ? r.arxivIdOrDoi : normalizedDoc.arxivIdOrDoi,
    savedAt: typeof r.savedAt === 'string' ? r.savedAt : new Date().toISOString(),
    annotationDetailLevel: normalizeWorkspaceSettings({
      annotationDetailLevel: r.annotationDetailLevel,
    }).annotationDetailLevel,
    completedChunks: counts.completedChunks,
    totalChunks: counts.totalChunks,
    preAnalysis: r.preAnalysis ?? null,
    document: normalizedDoc,
    paperRawText: typeof r.paperRawText === 'string' ? r.paperRawText : '',
  };
}

export function upsertArchivedPaper(
  archive: ArchivedPaperEntry[],
  newEntry: ArchivedPaperEntry
): ArchivedPaperEntry[] {
  const safeArchive = Array.isArray(archive) ? archive : [];
  const normalizedNew = normalizeArchivedPaperEntry(newEntry);
  if (!normalizedNew) return safeArchive;

  const filtered = safeArchive.filter(
    (item) =>
      item.paperId !== normalizedNew.paperId &&
      !(
        normalizedNew.titleEn &&
        item.titleEn.toLowerCase() === normalizedNew.titleEn.toLowerCase()
      )
  );
  return [normalizedNew, ...filtered].slice(0, MAX_ARCHIVED_PAPERS);
}

export function removeArchivedPaper(
  archive: ArchivedPaperEntry[],
  paperId: string
): ArchivedPaperEntry[] {
  if (!Array.isArray(archive)) return [];
  return archive.filter((item) => item.paperId !== paperId);
}

export function normalizePersistedWorkspaceState(
  rawParsed: unknown
): PersistedWorkspaceState | null {
  if (!rawParsed || typeof rawParsed !== 'object') {
    return null;
  }

  const candidate = rawParsed as Partial<PersistedWorkspaceState>;
  const safeChatHistory: Record<string, PaperChatTurn[]> = {};

  if (candidate.paperChatHistory && typeof candidate.paperChatHistory === 'object') {
    for (const [paperId, turns] of Object.entries(candidate.paperChatHistory)) {
      if (Array.isArray(turns)) {
        safeChatHistory[paperId] = turns.filter(
          (t): t is PaperChatTurn =>
            Boolean(t) &&
            typeof t === 'object' &&
            typeof t.id === 'string' &&
            (t.role === 'user' || t.role === 'assistant') &&
            typeof t.content === 'string' &&
            typeof t.paragraphId === 'string'
        );
      }
    }
  }

  const safeActiveParagraphMap: Record<string, string> = {};
  if (
    candidate.activeParagraphByPaperId &&
    typeof candidate.activeParagraphByPaperId === 'object'
  ) {
    for (const [paperId, pid] of Object.entries(candidate.activeParagraphByPaperId)) {
      if (typeof pid === 'string' && pid.trim().length > 0) {
        safeActiveParagraphMap[paperId] = pid;
      }
    }
  }

  const safeActiveTab: ActiveWorkspaceTab =
    candidate.activeTab && VALID_TABS.has(candidate.activeTab)
      ? candidate.activeTab
      : 'knowledge';

  const safeMindMaps: Record<string, Record<string, DerivationMindMapTree>> = {};
  if (
    candidate.derivationMindMapsByPaperId &&
    typeof candidate.derivationMindMapsByPaperId === 'object'
  ) {
    for (const [paperId, mapObj] of Object.entries(candidate.derivationMindMapsByPaperId)) {
      if (mapObj && typeof mapObj === 'object') {
        safeMindMaps[paperId] = mapObj;
      }
    }
  }

  const safeArchive: ArchivedPaperEntry[] = Array.isArray(candidate.savedPapersArchive)
    ? candidate.savedPapersArchive
        .map((entry) => normalizeArchivedPaperEntry(entry))
        .filter((entry): entry is ArchivedPaperEntry => entry !== null)
        .slice(0, MAX_ARCHIVED_PAPERS)
    : [];

  const dedupedMaterialsAndNodes = deduplicateReadingMaterials(
    Array.isArray(candidate.materials) ? candidate.materials : [],
    Array.isArray(candidate.knowledgeNodes) ? candidate.knowledgeNodes : []
  );

  return {
    materials: dedupedMaterialsAndNodes.materials,
    knowledgeNodes: dedupedMaterialsAndNodes.knowledgeNodes,
    report: candidate.report ?? null,
    currentPreAnalysis: candidate.currentPreAnalysis ?? null,
    currentDocument: normalizeTranslatedPaperDocument(candidate.currentDocument),
    paperTitleEn: typeof candidate.paperTitleEn === 'string' ? candidate.paperTitleEn : '',
    paperAuthors: typeof candidate.paperAuthors === 'string' ? candidate.paperAuthors : '',
    paperArxivId: typeof candidate.paperArxivId === 'string' ? candidate.paperArxivId : '',
    paperRawText: typeof candidate.paperRawText === 'string' ? candidate.paperRawText : '',
    isPreAnalysisConfirmed: Boolean(candidate.isPreAnalysisConfirmed),
    feedbackHistory: Array.isArray(candidate.feedbackHistory) ? candidate.feedbackHistory : [],
    paperChatHistory: safeChatHistory,
    activeParagraphByPaperId: safeActiveParagraphMap,
    activeTab: safeActiveTab,
    derivationMindMapsByPaperId: safeMindMaps,
    settings: normalizeWorkspaceSettings(candidate.settings),
    inProgressTranslation: normalizeInProgressTranslation(candidate.inProgressTranslation),
    savedPapersArchive: safeArchive,
  };
}

export function loadSavedWorkspace(
  storage: StorageAdapter | null = getBrowserStorage()
): PersistedWorkspaceState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizePersistedWorkspaceState(parsed);
  } catch {
    return null;
  }
}

export function saveWorkspaceStateDetailed(
  state: PersistedWorkspaceState,
  options: { omitArchiveBody?: boolean; storage?: StorageAdapter | null } = {}
): { ok: boolean; slimmed: boolean; quotaExceeded: boolean } {
  const storage = options.storage === undefined ? getBrowserStorage() : options.storage;
  if (!storage) return { ok: false, slimmed: false, quotaExceeded: false };

  const primaryPayload: PersistedWorkspaceState = options.omitArchiveBody
    ? { ...state, savedPapersArchive: [] }
    : state;

  try {
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(primaryPayload));
    return { ok: true, slimmed: Boolean(options.omitArchiveBody), quotaExceeded: false };
  } catch {
    try {
      const slimmedState: PersistedWorkspaceState = {
        ...state,
        savedPapersArchive: [],
        paperRawText:
          typeof state.paperRawText === 'string' && state.paperRawText.length > 40000
            ? state.paperRawText.slice(0, 40000)
            : state.paperRawText,
      };
      storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(slimmedState));
      return { ok: true, slimmed: true, quotaExceeded: true };
    } catch {
      return { ok: false, slimmed: true, quotaExceeded: true };
    }
  }
}

export function saveWorkspaceState(
  state: PersistedWorkspaceState,
  storage: StorageAdapter | null = getBrowserStorage()
): boolean {
  return saveWorkspaceStateDetailed(state, { storage }).ok;
}

export function clearSavedWorkspace(
  storage: StorageAdapter | null = getBrowserStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function createWelcomeChatTurn(
  paperDoc: Pick<TranslatedPaperDocument, 'titleZh' | 'sections'>,
  firstParagraphId?: string
): PaperChatTurn {
  const safeSections = Array.isArray(paperDoc.sections) ? paperDoc.sections : [];
  const safeFirstParas = Array.isArray(safeSections[0]?.paragraphs)
    ? safeSections[0].paragraphs
    : [];
  const fallbackParagraphId =
    firstParagraphId || safeFirstParas[0]?.id || 'p-1-1';

  return {
    id: 'welcome-turn',
    role: 'assistant',
    locationLabel: '逐句精读与自由对话已就绪',
    paragraphId: fallbackParagraphId,
    timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    content:
      `您好！我是您的 **AI 论文精读对话助手**。\n\n` +
      `我已实时连接左侧的 **《${paperDoc.titleZh}》** 文稿与您的 **K1–K4 个人知识背景**，您可以通过以下两种方式随时与我对话：\n` +
      `- **询问某句话的意思**：直接**点击左侧正文中的任意一句话**（或用鼠标划选任意词句/公式），即可一键询问「这句话的意思」，或围绕这句话提出您的具体问题。\n` +
      `- **自由对话提问**：随时在下方输入框自由输入任何问题（不局限于特定按钮或模板），与我进行多轮探讨。`,
  };
}

/**
 * Splits Chinese or English academic prose into individual sentences while preserving
 * inline ($...$) and display ($$...$$) LaTeX math expressions intact.
 */
export function splitAcademicParagraphIntoSentences(text: string): string[] {
  const raw = (text || '').trim();
  if (!raw) return [];

  const sentences: string[] = [];
  let current = '';
  let inDisplayMath = false;
  let inInlineMath = false;
  let bracketNoticeDepth = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    // Toggle $$...$$ or $...$ math states (ignoring escaped \$)
    if (ch === '$' && raw[i - 1] !== '\\') {
      if (next === '$') {
        inDisplayMath = !inDisplayMath;
        current += '$$';
        i++;
        continue;
      } else if (!inDisplayMath) {
        inInlineMath = !inInlineMath;
        current += '$';
        continue;
      }
    }

    if (!inDisplayMath && !inInlineMath) {
      if (ch === '【') {
        bracketNoticeDepth++;
      } else if (ch === '】' && bracketNoticeDepth > 0) {
        bracketNoticeDepth--;
        current += ch;
        if (bracketNoticeDepth === 0 && (!next || /\s/.test(next))) {
          const trimmedNotice = current.trim();
          if (trimmedNotice) sentences.push(trimmedNotice);
          current = '';
        }
        continue;
      }

      // Split cleanly on blank-line paragraph breaks outside math mode
      if (ch === '\n' && /\n/.test(next || '')) {
        const trimmedPara = current.trim();
        if (trimmedPara) sentences.push(trimmedPara);
        current = '';
        while (i + 1 < raw.length && /\s/.test(raw[i + 1])) {
          i++;
        }
        continue;
      }
    }

    current += ch;

    if (!inDisplayMath && !inInlineMath && bracketNoticeDepth === 0) {
      // Chinese sentence-ending punctuation
      if (ch === '。' || ch === '！' || ch === '？' || ch === '；') {
        // Include closing quotes/brackets immediately following punctuation
        while (
          i + 1 < raw.length &&
          /[”’」』）》】〗\]"']/.test(raw[i + 1])
        ) {
          current += raw[++i];
        }
        const trimmed = current.trim();
        if (trimmed) sentences.push(trimmed);
        current = '';
        continue;
      }

      // English sentence-ending period/exclamation/question followed by whitespace and capital/math
      if ((ch === '.' || ch === '!' || ch === '?') && /\s/.test(next || '')) {
        const tail = current.slice(-10);
        const isAbbrev =
          /\b(?:Eq|Eqs|Fig|Figs|Sec|Secs|Ref|Refs|al|i\.e|e\.g|cf|vs|Dr|Prof|No)\.$/.test(tail) ||
          /\b[A-Z]\.$/.test(tail);
        if (!isAbbrev) {
          const trimmed = current.trim();
          if (trimmed) sentences.push(trimmed);
          current = '';
        }
      }
    }
  }

  const remaining = current.trim();
  if (remaining) {
    sentences.push(remaining);
  }

  return sentences.length > 0 ? sentences : [raw];
}

export function getChatTurnsForPaper(
  historyMap: Record<string, PaperChatTurn[]> | undefined,
  paperDoc: Pick<TranslatedPaperDocument, 'paperId' | 'titleZh' | 'sections'>
): PaperChatTurn[] {
  const existing = historyMap?.[paperDoc.paperId];
  if (existing && existing.length > 0) {
    return existing;
  }
  return [createWelcomeChatTurn(paperDoc)];
}

export function upsertPaperChatTurns(
  historyMap: Record<string, PaperChatTurn[]>,
  paperId: string,
  turns: PaperChatTurn[]
): Record<string, PaperChatTurn[]> {
  return {
    ...historyMap,
    [paperId]: turns,
  };
}

export function filterChatTurnsByParagraph(
  turns: PaperChatTurn[],
  paragraphId: string,
  onlyCurrentParagraph: boolean
): PaperChatTurn[] {
  if (!onlyCurrentParagraph) return turns;
  return turns.filter(
    (turn) => turn.id !== 'welcome-turn' && turn.paragraphId === paragraphId
  );
}

export function countUserQuestionsByParagraph(
  turns: PaperChatTurn[]
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const turn of turns) {
    if (turn.role === 'user' && turn.paragraphId) {
      counts[turn.paragraphId] = (counts[turn.paragraphId] || 0) + 1;
    }
  }
  return counts;
}

