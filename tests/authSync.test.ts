import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import {
  hashPasswordScrypt,
  normalizeAccountId,
  verifyPasswordScrypt,
} from '../server/authUtils.ts';
import { createDiskAtomicStateStore } from '../server/stateStore.ts';
import { registerAuthRoutes } from '../server/routes/authRoutes.ts';
import { mergeWorkspaceStates } from '../src/utils/workspaceSync.ts';
import type { ArchivedPaperEntry, PersistedWorkspaceState } from '../src/types/physics.ts';

function buildArchivedPaper(paperId: string, titleZh: string): ArchivedPaperEntry {
  return {
    paperId,
    titleZh,
    titleEn: `English ${paperId}`,
    authors: 'Physicist A',
    arxivIdOrDoi: `arXiv:2501.${paperId}`,
    savedAt: '2026-12-07T12:00:00.000Z',
    annotationDetailLevel: 3,
    completedChunks: 2,
    totalChunks: 2,
    preAnalysis: null,
    document: {
      paperId,
      titleZh,
      titleEn: `English ${paperId}`,
      authors: 'Physicist A',
      institutionOrJournal: 'arXiv',
      arxivIdOrDoi: `arXiv:2501.${paperId}`,
      abstractZh: '摘要内容',
      sections: [],
      terminologyTable: [],
      citations: [],
      groundingSources: [],
    },
    paperRawText: 'Sample raw text',
  };
}

function buildWorkspace(
  papers: ArchivedPaperEntry[],
  currentPaperId?: string
): PersistedWorkspaceState {
  const currentDoc =
    papers.find((p) => p.paperId === currentPaperId)?.document ?? papers[0]?.document ?? null;
  return {
    materials: [],
    knowledgeNodes: [],
    report: null,
    currentPreAnalysis: null,
    currentDocument: currentDoc,
    paperTitleEn: currentDoc?.titleEn || '',
    paperAuthors: currentDoc?.authors || '',
    paperArxivId: currentDoc?.arxivIdOrDoi || '',
    paperRawText: '',
    isPreAnalysisConfirmed: Boolean(currentDoc),
    feedbackHistory: [],
    paperChatHistory: {},
    activeParagraphByPaperId: {},
    activeTab: 'translation',
    derivationMindMapsByPaperId: {},
    savedPapersArchive: papers,
    inProgressTranslation: null,
  };
}

test('authUtils validates account identifiers and verifies scrypt passwords safely', () => {
  assert.equal(normalizeAccountId('  Physicist@Example.COM  '), 'physicist@example.com');
  assert.equal(normalizeAccountId('liucw_0318'), 'liucw_0318');
  assert.equal(normalizeAccountId('ab'), null);
  assert.equal(normalizeAccountId('bad user with spaces'), null);

  const { salt, hash } = hashPasswordScrypt('quantum-mechanics-2026');
  assert.equal(verifyPasswordScrypt('quantum-mechanics-2026', salt, hash), true);
  assert.equal(verifyPasswordScrypt('wrong-password', salt, hash), false);
});

test('mergeWorkspaceStates respects deletedPaperIds and falls back currentDocument cleanly', () => {
  const p1 = buildArchivedPaper('paper-1', '量子场论论文一');
  const p2 = buildArchivedPaper('paper-2', '弦论论文二');
  const local = buildWorkspace([p2], 'paper-2');
  const remote = buildWorkspace([p1, p2], 'paper-1');

  const merged = mergeWorkspaceStates(local, remote, { deletedPaperIds: ['paper-1'] });
  assert.deepEqual(
    merged.savedPapersArchive?.map((p) => p.paperId),
    ['paper-2']
  );
  assert.equal(merged.currentDocument?.paperId, 'paper-2');
});

test('end-to-end account login and cross-device cloud document sync across two devices', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'physica-auth-e2e-'));
  const store = createDiskAtomicStateStore(tmpDir);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  registerAuthRoutes(app, store);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Register on Device A
    const regResp = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: 'physicist@example.com',
        password: 'password123',
        displayName: '量子研读号',
      }),
    });
    assert.equal(regResp.status, 201);
    const regData = (await regResp.json()) as {
      ok: boolean;
      token: string;
      user: { accountId: string; displayName: string };
    };
    assert.equal(regData.ok, true);
    assert.ok(regData.token);
    const tokenDeviceA = regData.token;

    // 2. Duplicate registration rejected cleanly (409)
    const dupResp = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: 'PHYSICIST@example.com',
        password: 'password123',
      }),
    });
    assert.equal(dupResp.status, 409);

    // 3. Invalid password rejected (401), valid login succeeds (200) on Device B
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: 'physicist@example.com', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const loginB = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: 'physicist@example.com', password: 'password123' }),
    });
    assert.equal(loginB.status, 200);
    const loginBData = (await loginB.json()) as { token: string };
    const tokenDeviceB = loginBData.token;

    // 4. Verify /api/auth/me with Bearer token
    const meResp = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${tokenDeviceA}` },
    });
    const meData = (await meResp.json()) as {
      authenticated: boolean;
      user: { displayName: string };
    };
    assert.equal(meData.authenticated, true);
    assert.equal(meData.user.displayName, '量子研读号');

    // 5. Device A translates Paper 1 and syncs to cloud
    const paper1 = buildArchivedPaper('paper-1', 'AdS/CFT 综述精译');
    const syncA = await fetch(`${baseUrl}/api/auth/workspace/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenDeviceA}`,
      },
      body: JSON.stringify({ workspace: buildWorkspace([paper1], 'paper-1') }),
    });
    assert.equal(syncA.status, 200);

    // 6. Device B pulls workspace and immediately sees Paper 1
    const pullB = await fetch(`${baseUrl}/api/auth/workspace`, {
      headers: { Authorization: `Bearer ${tokenDeviceB}` },
    });
    assert.equal(pullB.status, 200);
    const pullBData = (await pullB.json()) as {
      hasWorkspace: boolean;
      workspace: PersistedWorkspaceState;
    };
    assert.equal(pullBData.hasWorkspace, true);
    assert.deepEqual(
      pullBData.workspace.savedPapersArchive?.map((p) => p.paperId),
      ['paper-1']
    );

    // 7. Device B translates Paper 2 and syncs -> server merges Paper 1 + Paper 2
    const paper2 = buildArchivedPaper('paper-2', '纠缠熵全息公式');
    const syncB = await fetch(`${baseUrl}/api/auth/workspace/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenDeviceB}`,
      },
      body: JSON.stringify({ workspace: buildWorkspace([paper2], 'paper-2') }),
    });
    assert.equal(syncB.status, 200);
    const syncBData = (await syncB.json()) as {
      archivedPapersCount: number;
      workspace: PersistedWorkspaceState;
    };
    assert.equal(syncBData.archivedPapersCount, 2);

    // 8. Device A pulls and sees BOTH Paper 1 & Paper 2
    const pullA2 = await fetch(`${baseUrl}/api/auth/workspace`, {
      headers: { Authorization: `Bearer ${tokenDeviceA}` },
    });
    const pullA2Data = (await pullA2.json()) as { workspace: PersistedWorkspaceState };
    const idsOnDeviceA = (pullA2Data.workspace.savedPapersArchive || []).map((p) => p.paperId);
    assert.equal(idsOnDeviceA.includes('paper-1'), true);
    assert.equal(idsOnDeviceA.includes('paper-2'), true);

    // 9. Device A deletes Paper 1 and syncs with deletedPaperIds -> Paper 2 remains
    const delSync = await fetch(`${baseUrl}/api/auth/workspace/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenDeviceA}`,
      },
      body: JSON.stringify({
        workspace: buildWorkspace([paper2], 'paper-2'),
        deletedPaperIds: ['paper-1'],
      }),
    });
    assert.equal(delSync.status, 200);
    const delSyncData = (await delSync.json()) as {
      archivedPapersCount: number;
      workspace: PersistedWorkspaceState;
    };
    assert.equal(delSyncData.archivedPapersCount, 1);
    assert.equal(delSyncData.workspace.savedPapersArchive?.[0]?.paperId, 'paper-2');

    // 10. Logout revokes session cleanly
    const logoutResp = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenDeviceA}` },
    });
    assert.equal(logoutResp.status, 200);

    const afterLogout = await fetch(`${baseUrl}/api/auth/workspace`, {
      headers: { Authorization: `Bearer ${tokenDeviceA}` },
    });
    assert.equal(afterLogout.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
