import crypto from 'crypto';
import express from 'express';
import { sharedStateStore } from '../stateStore.ts';

const SYNC_PASSPHRASE_REGEX = /^[\x21-\x7E]{8,128}$/;

export function hashSyncPassphrase(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!SYNC_PASSPHRASE_REGEX.test(trimmed)) return null;
  return crypto
    .createHash('sha256')
    .update(`physica-sync-v1:${trimmed}`)
    .digest('hex');
}

export function registerWorkspaceRoutes(app: express.Express): void {
  app.post('/api/workspace-sync/push', async (req, res) => {
    try {
      const body = (req.body || {}) as { syncPassphrase?: unknown; workspace?: unknown };
      const hash = hashSyncPassphrase(body.syncPassphrase);
      if (!hash) {
        res.status(400).json({
          error: '同步口令无效（需 8–128 位可见 ASCII 字符，不可含空格或控制字符）。',
        });
        return;
      }
      if (!body.workspace || typeof body.workspace !== 'object' || Array.isArray(body.workspace)) {
        res.status(400).json({ error: '缺少有效的工作区快照负载。' });
        return;
      }

      const saved = await sharedStateStore.saveWorkspaceSnapshot(hash, body.workspace);
      res.json({
        ok: true,
        updatedAt: saved.updatedAt,
        persistenceMode: sharedStateStore.backendName,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '云端工作区上传失败';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/workspace-sync/pull', async (req, res) => {
    try {
      const body = (req.body || {}) as { syncPassphrase?: unknown };
      const hash = hashSyncPassphrase(body.syncPassphrase);
      if (!hash) {
        res.status(400).json({
          error: '同步口令无效（需 8–128 位可见 ASCII 字符，不可含空格或控制字符）。',
        });
        return;
      }

      const found = await sharedStateStore.getWorkspaceSnapshot(hash);
      if (!found) {
        res.status(404).json({
          error:
            '未找到该同步口令对应的云端工作区档案，请确认口令无误或先在原设备点击「上传至云端」。',
        });
        return;
      }

      res.json({
        ok: true,
        updatedAt: found.updatedAt,
        persistenceMode: sharedStateStore.backendName,
        workspace: found.payload,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '云端工作区拉取失败';
      res.status(500).json({ error: msg });
    }
  });
}
