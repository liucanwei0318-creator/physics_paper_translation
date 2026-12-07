import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSPACE_STORAGE_KEY,
  type StorageAdapter,
  loadSavedWorkspace,
  saveWorkspaceState,
  clearSavedWorkspace,
  normalizePersistedWorkspaceState,
  getChatTurnsForPaper,
  upsertPaperChatTurns,
  filterChatTurnsByParagraph,
  countUserQuestionsByParagraph,
} from '../src/utils/workspacePersistence.ts';
import type {
  PaperChatTurn,
  PersistedWorkspaceState,
  TranslatedPaperDocument,
} from '../src/types/physics.ts';

function createMemoryStorage(): StorageAdapter {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

const samplePaper: TranslatedPaperDocument = {
  paperId: 'paper-ads-cft-01',
  titleZh: '非微扰规范理论中的全息重整化流',
  titleEn: 'Holographic Renormalization Flow in Non-Perturbative Gauge Theory',
  authors: 'A. Physicist',
  institutionOrJournal: 'JHEP',
  arxivIdOrDoi: 'arXiv:2401.00001',
  abstractZh: '本文研究全息重整化群流。',
  sections: [
    {
      sectionNumber: '1',
      titleZh: '引言与作用量',
      titleEn: 'Introduction and Action',
      paragraphs: [
        {
          id: 'p-1-1',
          paragraphIndex: 1,
          statementType: '正文论述',
          originalEnExcerpt: 'Consider the bulk action.',
          translatedZhText: '考虑体时空作用量。',
          annotations: [],
        },
        {
          id: 'p-1-2',
          paragraphIndex: 2,
          statementType: '核心定理/引理',
          originalEnExcerpt: 'The boundary counterterm cancels UV divergences.',
          translatedZhText: '边界抵消项消除紫外发散。',
          annotations: [],
        },
      ],
    },
  ],
  terminologyTable: [],
  citations: [],
  groundingSources: [],
};

test('PersistedWorkspaceState saves and restores paperChatHistory across reloads', () => {
  const storage = createMemoryStorage();

  const chatTurns: PaperChatTurn[] = [
    {
      id: 'welcome-turn',
      role: 'assistant',
      content: '欢迎使用伴读导师',
      locationLabel: '实时位置感知已就绪',
      paragraphId: 'p-1-1',
      timestamp: '10:00:00',
    },
    {
      id: 'user-1',
      role: 'user',
      content: '为什么边界抵消项的系数恰好取 1/2？',
      locationLabel: '§1.2《引言与作用量》',
      paragraphId: 'p-1-2',
      timestamp: '10:01:12',
    },
    {
      id: 'ai-1',
      role: 'assistant',
      content: '因为在 Fefferman-Graham 展开中二阶变分边界项要求系数为 1/2。',
      locationLabel: '§1.2《引言与作用量》',
      paragraphId: 'p-1-2',
      timestamp: '10:01:15',
      pinnedToManuscript: true,
    },
  ];

  const workspace: PersistedWorkspaceState = {
    materials: [],
    knowledgeNodes: [],
    report: null,
    currentPreAnalysis: null,
    currentDocument: samplePaper,
    paperTitleEn: samplePaper.titleEn,
    paperAuthors: samplePaper.authors,
    paperArxivId: samplePaper.arxivIdOrDoi,
    paperRawText: 'Consider the bulk action.',
    isPreAnalysisConfirmed: true,
    feedbackHistory: [],
    paperChatHistory: upsertPaperChatTurns({}, samplePaper.paperId, chatTurns),
    activeParagraphByPaperId: { [samplePaper.paperId]: 'p-1-2' },
    activeTab: 'translation',
    settings: { annotationDetailLevel: 5 },
  };

  assert.equal(saveWorkspaceState(workspace, storage), true);

  const restored = loadSavedWorkspace(storage);
  assert.ok(restored);
  assert.equal(restored.activeTab, 'translation');
  assert.equal(restored.activeParagraphByPaperId?.[samplePaper.paperId], 'p-1-2');
  assert.equal(restored.settings?.annotationDetailLevel, 5);

  const restoredTurns = getChatTurnsForPaper(restored.paperChatHistory, samplePaper);
  assert.equal(restoredTurns.length, 3);
  assert.equal(restoredTurns[1]?.paragraphId, 'p-1-2');
  assert.equal(restoredTurns[1]?.content, '为什么边界抵消项的系数恰好取 1/2？');
  assert.equal(restoredTurns[2]?.pinnedToManuscript, true);

  clearSavedWorkspace(storage);
  assert.equal(storage.getItem(WORKSPACE_STORAGE_KEY), null);
  assert.equal(loadSavedWorkspace(storage), null);
});

test('normalizePersistedWorkspaceState safely upgrades legacy workspace payloads without paperChatHistory', () => {
  const legacyPayload = {
    materials: [],
    knowledgeNodes: [],
    report: null,
    currentPreAnalysis: null,
    currentDocument: samplePaper,
    paperTitleEn: samplePaper.titleEn,
    paperAuthors: samplePaper.authors,
    paperArxivId: samplePaper.arxivIdOrDoi,
    paperRawText: '',
    isPreAnalysisConfirmed: true,
    feedbackHistory: [],
  };

  const normalized = normalizePersistedWorkspaceState(legacyPayload);
  assert.ok(normalized);
  assert.deepEqual(normalized.paperChatHistory, {});
  assert.equal(normalized.activeTab, 'knowledge');
  assert.equal(normalized.settings?.annotationDetailLevel, 3);

  const fallbackTurns = getChatTurnsForPaper(normalized.paperChatHistory, samplePaper);
  assert.equal(fallbackTurns.length, 1);
  assert.equal(fallbackTurns[0]?.id, 'welcome-turn');
  assert.equal(fallbackTurns[0]?.paragraphId, 'p-1-1');
});

test('filterChatTurnsByParagraph and countUserQuestionsByParagraph isolate paragraph-specific Q&A records', () => {
  const turns: PaperChatTurn[] = [
    {
      id: 'welcome-turn',
      role: 'assistant',
      content: 'welcome',
      locationLabel: '就绪',
      paragraphId: 'p-1-1',
      timestamp: '10:00:00',
    },
    {
      id: 'u1',
      role: 'user',
      content: '问题 A',
      locationLabel: '§1.1',
      paragraphId: 'p-1-1',
      timestamp: '10:01:00',
    },
    {
      id: 'a1',
      role: 'assistant',
      content: '回答 A',
      locationLabel: '§1.1',
      paragraphId: 'p-1-1',
      timestamp: '10:01:03',
    },
    {
      id: 'u2',
      role: 'user',
      content: '问题 B',
      locationLabel: '§1.2',
      paragraphId: 'p-1-2',
      timestamp: '10:02:00',
    },
    {
      id: 'a2',
      role: 'assistant',
      content: '回答 B',
      locationLabel: '§1.2',
      paragraphId: 'p-1-2',
      timestamp: '10:02:04',
    },
  ];

  const counts = countUserQuestionsByParagraph(turns);
  assert.equal(counts['p-1-1'], 1);
  assert.equal(counts['p-1-2'], 1);

  const p2Only = filterChatTurnsByParagraph(turns, 'p-1-2', true);
  assert.equal(p2Only.length, 2);
  assert.equal(p2Only[0]?.id, 'u2');
  assert.equal(p2Only[1]?.id, 'a2');

  const allTurns = filterChatTurnsByParagraph(turns, 'p-1-2', false);
  assert.equal(allTurns.length, 5);
});

test('splitAcademicParagraphIntoSentences splits Chinese and English sentences while keeping LaTeX math intact', async () => {
  const { splitAcademicParagraphIntoSentences } = await import('../src/utils/workspacePersistence.ts');

  const zhParagraph =
    '考虑体时空作用量 $S_{\\text{bulk}} = \\int d^{d+1}x \\sqrt{-g} (R - 2\\Lambda)$。边界抵消项用于消除紫外发散；参见公式 $$\\delta S = \\frac{1}{2} \\int d^dx \\sqrt{-\\gamma} T_{ij} \\delta \\gamma^{ij}$$。因此全息重整化流保持有限！';

  const zhSentences = splitAcademicParagraphIntoSentences(zhParagraph);
  assert.equal(zhSentences.length, 4);
  assert.equal(
    zhSentences[0],
    '考虑体时空作用量 $S_{\\text{bulk}} = \\int d^{d+1}x \\sqrt{-g} (R - 2\\Lambda)$。'
  );
  assert.equal(zhSentences[1], '边界抵消项用于消除紫外发散；');
  assert.ok(zhSentences[2]?.includes('$$\\delta S = \\frac{1}{2}'));
  assert.equal(zhSentences[3], '因此全息重整化流保持有限！');

  const enParagraph =
    'As shown in Eq. (12), the drift velocity satisfies $v_d = \\mu F(x) + \\nabla \\cdot D(x)$. Consequently, spurious drift emerges when $\\nabla D \\neq 0$.';
  const enSentences = splitAcademicParagraphIntoSentences(enParagraph);
  assert.equal(enSentences.length, 2);
  assert.ok(enSentences[0]?.startsWith('As shown in Eq. (12)'));
  assert.ok(enSentences[1]?.startsWith('Consequently, spurious drift'));

  const fallbackParagraph =
    '【实时翻译已降级，暂保留英文原文供核对｜原因：未配置 GEMINI_API_KEY，当前已降级为本地结构化响应。】\n\nWe investigate $H = \\sum J S_i \\cdot S_j$. Second sentence.';
  const fallbackSentences = splitAcademicParagraphIntoSentences(fallbackParagraph);
  assert.equal(fallbackSentences.length, 3);
  assert.ok(fallbackSentences[0]?.startsWith('【实时翻译已降级'));
  assert.ok(fallbackSentences[0]?.endsWith('】'));
  assert.ok(fallbackSentences[1]?.startsWith('We investigate'));
  assert.equal(fallbackSentences[2], 'Second sentence.');
});

test('upsertArchivedPaper, removeArchivedPaper, and normalizePersistedWorkspaceState manage multi-paper archive and sanitize missing arrays', async () => {
  const { upsertArchivedPaper, removeArchivedPaper } = await import('../src/utils/workspacePersistence.ts');

  const corruptedDoc = {
    ...samplePaper,
    paperId: 'paper-corrupted-1',
    sections: [
      {
        sectionNumber: '1',
        titleZh: '损坏段落测试',
        titleEn: 'Corrupted Section',
        paragraphs: [
          {
            id: 'p-bad-1',
            paragraphIndex: 1,
            statementType: '正文论述',
            originalEnExcerpt: 'Raw text',
            translatedZhText: '译文文本',
            // annotations is undefined here!
          },
        ],
      },
    ],
  } as any;

  let archive = upsertArchivedPaper([], {
    paperId: 'paper-corrupted-1',
    titleZh: '第一篇归档论文',
    titleEn: 'First Archived Paper',
    authors: 'Author A',
    arxivIdOrDoi: 'arXiv:2401.11111',
    savedAt: '2026-11-16T10:00:00Z',
    annotationDetailLevel: 3,
    completedChunks: 2,
    totalChunks: 4,
    preAnalysis: null,
    document: corruptedDoc,
    paperRawText: 'Raw text',
  });

  assert.equal(archive.length, 1);
  assert.ok(Array.isArray(archive[0].document.sections[0].paragraphs[0].annotations));

  // Upserting the same paperId updates it in place rather than duplicating
  archive = upsertArchivedPaper(archive, {
    ...archive[0],
    completedChunks: 4,
    totalChunks: 4,
  });
  assert.equal(archive.length, 1);
  assert.equal(archive[0].completedChunks, 4);

  const normalizedState = normalizePersistedWorkspaceState({
    materials: [],
    knowledgeNodes: [],
    report: null,
    currentPreAnalysis: null,
    currentDocument: corruptedDoc,
    paperTitleEn: 'First Archived Paper',
    paperAuthors: 'Author A',
    paperArxivId: 'arXiv:2401.11111',
    paperRawText: 'Raw text',
    isPreAnalysisConfirmed: true,
    feedbackHistory: [],
    savedPapersArchive: archive,
    inProgressTranslation: {
      paperId: 'paper-corrupted-1',
      titleEn: 'First Archived Paper',
      titleZh: '第一篇归档论文',
      authors: 'Author A',
      arxivIdOrDoi: 'arXiv:2401.11111',
      rawTextHash: '10:Raw text',
      annotationDetailLevel: 3,
      chunks: [
        {
          chunkIndex: 0,
          totalChunks: 2,
          sectionNumber: '1',
          sectionTitleEn: 'Intro',
          rawChunkText: 'Raw text',
          paragraphCount: 1,
          charCount: 8,
        },
      ],
      outcomes: [
        {
          chunkIndex: 0,
          sectionNumber: '1',
          sectionTitleEn: 'Intro',
          status: 'running', // running should normalize to 'pending' on reload so it can resume
        },
      ],
      updatedAt: '2026-11-16T10:00:00Z',
    },
  });

  assert.ok(normalizedState);
  assert.ok(
    Array.isArray(normalizedState.currentDocument?.sections[0].paragraphs[0].annotations)
  );
  assert.equal(normalizedState.savedPapersArchive?.length, 1);
  assert.equal(normalizedState.inProgressTranslation?.outcomes[0].status, 'pending');

  const afterRemove = removeArchivedPaper(archive, 'paper-corrupted-1');
  assert.equal(afterRemove.length, 0);
});

test('archived degraded papers report accurate non-degraded section counts, drop placeholder "无" paragraphs, and deduplicate textbooks', async () => {
  const { computeDocumentSectionCounts, deduplicateReadingMaterials } = await import(
    '../src/utils/workspacePersistence.ts'
  );
  const { normalizeTranslatedSection } = await import('../src/utils/paperChunker.ts');

  const cleanedSection = normalizeTranslatedSection(
    {
      sectionNumber: 'II',
      titleZh: '全息纠缠熵推导',
      titleEn: 'Holographic Derivation',
      paragraphs: [
        {
          id: 'p-1',
          paragraphIndex: 1,
          translatedZhText: '在 AdS_3/CFT_2 中测地线长度给出纠缠熵。',
          annotations: [],
        },
        {
          id: 'p-2',
          paragraphIndex: 8,
          translatedZhText: '无',
          annotations: [],
        },
      ],
    },
    1
  );
  assert.equal(cleanedSection.paragraphs.length, 1);
  assert.equal(cleanedSection.paragraphs[0]?.paragraphIndex, 1);

  const partiallyDegradedDoc: TranslatedPaperDocument = {
    ...samplePaper,
    chunkStatusSummary: {
      totalChunks: 14,
      geminiChunks: 11,
      degradedChunks: 3,
      failedChunks: 0,
    },
  };
  const counts = computeDocumentSectionCounts(partiallyDegradedDoc, 14, 14);
  assert.equal(counts.completedChunks, 11);
  assert.equal(counts.degradedChunks, 3);
  assert.equal(counts.totalChunks, 14);

  const dedupedMats = deduplicateReadingMaterials(
    [
      {
        id: 'm-peskin-new',
        title: 'An Introduction to Quantum Field Theory',
        authors: 'Peskin & Schroeder',
        editionOrYear: '1995',
        domain: '量子场论',
        readScope: 'Ch. 1-7',
        explicitMastered: [],
        inferredMastered: [],
        unlearnedOrSkipped: [],
        mathTools: [],
        keyTheoremsAndFormulas: [],
        depthRating: '核心',
        supportedPhysicsProblems: [],
        verifiedSources: [],
      },
      {
        id: 'm-peskin-dup',
        title: 'Peskin & Schroeder Quantum Field Theory',
        authors: 'Michael E. Peskin',
        editionOrYear: '1995',
        domain: '量子场论',
        readScope: 'Ch. 1-4',
        explicitMastered: [],
        inferredMastered: [],
        unlearnedOrSkipped: [],
        mathTools: [],
        keyTheoremsAndFormulas: [],
        depthRating: '核心',
        supportedPhysicsProblems: [],
        verifiedSources: [],
      },
    ],
    []
  );
  assert.equal(dedupedMats.materials.length, 1);
  assert.equal(dedupedMats.materials[0]?.id, 'm-peskin-new');
});

