import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateRandomSyncPassphrase,
  mergeWorkspaceStates,
  parseWorkspaceBackupJson,
  serializeWorkspaceBackupJson,
} from '../src/utils/workspaceSync.ts';
import type { PersistedWorkspaceState } from '../src/types/physics.ts';

function buildBaseWorkspace(overrides: Partial<PersistedWorkspaceState> = {}): PersistedWorkspaceState {
  return {
    materials: [],
    knowledgeNodes: [],
    report: null,
    currentPreAnalysis: null,
    currentDocument: null,
    paperTitleEn: '',
    paperAuthors: '',
    paperArxivId: '',
    paperRawText: '',
    isPreAnalysisConfirmed: false,
    feedbackHistory: [],
    paperChatHistory: {},
    activeParagraphByPaperId: {},
    activeTab: 'knowledge',
    derivationMindMapsByPaperId: {},
    savedPapersArchive: [],
    inProgressTranslation: null,
    ...overrides,
  };
}

test('generateRandomSyncPassphrase generates URL-safe high-entropy passphrases >= 14 chars', () => {
  const p1 = generateRandomSyncPassphrase();
  const p2 = generateRandomSyncPassphrase();
  assert.match(p1, /^phys-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);
  assert.notEqual(p1, p2);
});

test('mergeWorkspaceStates combines cloud and local materials, newer archives, and chat history without duplicates', () => {
  const local = buildBaseWorkspace({
    materials: [
      {
        id: 'mat-local-peskin',
        title: 'An Introduction to Quantum Field Theory (Peskin & Schroeder)',
        authors: 'Michael E. Peskin',
        editionOrYear: '1995',
        domain: '量子场论',
        readScope: '第1–4章',
        explicitMastered: ['Klein-Gordon'],
        inferredMastered: [],
        unlearnedOrSkipped: [],
        mathTools: [],
        keyTheoremsAndFormulas: [],
        depthRating: '4 章',
        supportedPhysicsProblems: [],
        verifiedSources: [],
      },
    ],
    paperChatHistory: {
      'paper-1': [
        {
          id: 'turn-1',
          role: 'user',
          content: 'Local question',
          locationLabel: '§1.1',
          paragraphId: 'p-1',
          timestamp: '10:00:00',
        },
      ],
    },
    savedPapersArchive: [
      {
        paperId: 'paper-1',
        titleZh: '本地旧版译文',
        titleEn: 'Paper One',
        authors: 'Author A',
        arxivIdOrDoi: 'arXiv:2401.00001',
        savedAt: '2026-12-01T00:00:00.000Z',
        annotationDetailLevel: 3,
        completedChunks: 1,
        totalChunks: 2,
        preAnalysis: null,
        document: {
          paperId: 'paper-1',
          titleZh: '本地旧版译文',
          titleEn: 'Paper One',
          authors: 'Author A',
          institutionOrJournal: 'arXiv',
          arxivIdOrDoi: 'arXiv:2401.00001',
          abstractZh: '摘要',
          sections: [],
          terminologyTable: [],
          citations: [],
          groundingSources: [],
        },
        paperRawText: 'Body',
      },
    ],
  });

  const remote = buildBaseWorkspace({
    materials: [
      {
        id: 'mat-remote-peskin-dup',
        title: 'Peskin QFT',
        authors: 'Peskin',
        editionOrYear: '1995',
        domain: '量子场论',
        readScope: '第1–4章',
        explicitMastered: ['Klein-Gordon'],
        inferredMastered: [],
        unlearnedOrSkipped: [],
        mathTools: [],
        keyTheoremsAndFormulas: [],
        depthRating: '4 章',
        supportedPhysicsProblems: [],
        verifiedSources: [],
      },
      {
        id: 'mat-remote-sakurai',
        title: 'Modern Quantum Mechanics (Sakurai)',
        authors: 'J. J. Sakurai',
        editionOrYear: '2020',
        domain: '量子力学',
        readScope: '第1–3章',
        explicitMastered: ['Ket'],
        inferredMastered: [],
        unlearnedOrSkipped: [],
        mathTools: [],
        keyTheoremsAndFormulas: [],
        depthRating: '3 章',
        supportedPhysicsProblems: [],
        verifiedSources: [],
      },
    ],
    paperChatHistory: {
      'paper-1': [
        {
          id: 'turn-1',
          role: 'user',
          content: 'Local question',
          locationLabel: '§1.1',
          paragraphId: 'p-1',
          timestamp: '10:00:00',
        },
        {
          id: 'turn-2',
          role: 'assistant',
          content: 'Remote answer',
          locationLabel: '§1.1',
          paragraphId: 'p-1',
          timestamp: '10:00:05',
        },
      ],
    },
    savedPapersArchive: [
      {
        paperId: 'paper-1',
        titleZh: '云端较新版译文',
        titleEn: 'Paper One',
        authors: 'Author A',
        arxivIdOrDoi: 'arXiv:2401.00001',
        savedAt: '2026-12-07T00:00:00.000Z',
        annotationDetailLevel: 3,
        completedChunks: 2,
        totalChunks: 2,
        preAnalysis: null,
        document: {
          paperId: 'paper-1',
          titleZh: '云端较新版译文',
          titleEn: 'Paper One',
          authors: 'Author A',
          institutionOrJournal: 'arXiv',
          arxivIdOrDoi: 'arXiv:2401.00001',
          abstractZh: '摘要',
          sections: [],
          terminologyTable: [],
          citations: [],
          groundingSources: [],
        },
        paperRawText: 'Body',
      },
    ],
  });

  const merged = mergeWorkspaceStates(local, remote);
  assert.equal(merged.materials.length, 2, 'Duplicate Peskin textbook should merge cleanly');
  assert.equal(merged.savedPapersArchive?.length, 1);
  assert.equal(merged.savedPapersArchive?.[0].titleZh, '云端较新版译文');
  assert.equal(merged.paperChatHistory['paper-1']?.length, 2);
});

test('serializeWorkspaceBackupJson and parseWorkspaceBackupJson roundtrip cleanly', () => {
  const original = buildBaseWorkspace({ paperTitleEn: 'Holographic Entanglement Entropy' });
  const serialized = serializeWorkspaceBackupJson(original);
  const restored = parseWorkspaceBackupJson(serialized);
  assert.equal(restored.paperTitleEn, 'Holographic Entanglement Entropy');

  assert.throws(() => parseWorkspaceBackupJson('{invalid json'), /有效的 JSON/);
});
