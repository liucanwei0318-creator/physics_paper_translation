import React, { useRef, useState } from 'react';
import type { PersistedWorkspaceState } from '../../types/physics';
import { apiFetch } from '../../utils/quotaTracker';
import {
  generateRandomSyncPassphrase,
  loadSavedSyncPassphrase,
  saveSyncPassphrase,
  mergeWorkspaceStates,
  serializeWorkspaceBackupJson,
  parseWorkspaceBackupJson,
} from '../../utils/workspaceSync';
import {
  CloudDownload,
  CloudUpload,
  Download,
  KeyRound,
  RefreshCw,
  Upload,
} from 'lucide-react';

interface WorkspaceCloudSyncPanelProps {
  workspaceSnapshot: PersistedWorkspaceState;
  onApplyWorkspaceSnapshot: (nextState: PersistedWorkspaceState, sourceLabel: string) => void;
}

/** Cross-device passphrase cloud sync and full workspace JSON snapshot backup panel. */
export const WorkspaceCloudSyncPanel: React.FC<WorkspaceCloudSyncPanelProps> = ({
  workspaceSnapshot,
  onApplyWorkspaceSnapshot,
}) => {
  const [syncPassphrase, setSyncPassphrase] = useState<string>(() => loadSavedSyncPassphrase());
  const [isPushingCloud, setIsPushingCloud] = useState(false);
  const [isPullingCloud, setIsPullingCloud] = useState(false);
  const [syncStatusMsg, setSyncStatusMsg] = useState<string | null>(null);
  const [syncErrorMsg, setSyncErrorMsg] = useState<string | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleGeneratePassphrase = () => {
    const next = generateRandomSyncPassphrase();
    setSyncPassphrase(next);
    saveSyncPassphrase(next);
    setSyncErrorMsg(null);
    setSyncStatusMsg(
      '已生成安全随机同步口令（请妥善保存，在另一台设备输入即可拉取合并档案）。'
    );
  };

  const handlePushToCloud = async () => {
    if (isPushingCloud) return;
    const clean = syncPassphrase.trim();
    if (clean.length < 8) {
      setSyncErrorMsg('请先输入至少 8 位同步口令（或点击左侧「生成口令」）。');
      return;
    }
    saveSyncPassphrase(clean);
    setSyncErrorMsg(null);
    setSyncStatusMsg(null);
    setIsPushingCloud(true);
    try {
      const resp = await apiFetch('/api/workspace-sync/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncPassphrase: clean, workspace: workspaceSnapshot }),
      });
      const data = (await resp.json()) as {
        error?: string;
        updatedAt?: string;
        persistenceMode?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `上传失败 (HTTP ${resp.status})`);
      }
      const modeLabel =
        data.persistenceMode === 'upstash-redis-rest' ? '分布式云端 Redis' : '服务端持久化存储';
      setSyncStatusMsg(
        `● 已成功同步至${modeLabel}（更新时间：${new Date(
          data.updatedAt || Date.now()
        ).toLocaleString('zh-CN')}）`
      );
    } catch (err) {
      setSyncErrorMsg(err instanceof Error ? err.message : '云端上传失败');
    } finally {
      setIsPushingCloud(false);
    }
  };

  const handlePullFromCloud = async () => {
    if (isPullingCloud) return;
    const clean = syncPassphrase.trim();
    if (clean.length < 8) {
      setSyncErrorMsg('请输入至少 8 位同步口令后再拉取云端档案。');
      return;
    }
    saveSyncPassphrase(clean);
    setSyncErrorMsg(null);
    setSyncStatusMsg(null);
    setIsPullingCloud(true);
    try {
      const resp = await apiFetch('/api/workspace-sync/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncPassphrase: clean }),
      });
      const data = (await resp.json()) as {
        error?: string;
        updatedAt?: string;
        workspace?: unknown;
      };
      if (!resp.ok || !data.workspace) {
        throw new Error(data.error || `拉取失败 (HTTP ${resp.status})`);
      }
      const merged = mergeWorkspaceStates(workspaceSnapshot, data.workspace);
      onApplyWorkspaceSnapshot(merged, '云端跨设备同步');
      setSyncStatusMsg(
        `● 已拉取云端档案（版本时间：${new Date(
          data.updatedAt || Date.now()
        ).toLocaleString('zh-CN')}）并与本地安全合并`
      );
    } catch (err) {
      setSyncErrorMsg(err instanceof Error ? err.message : '云端拉取失败');
    } finally {
      setIsPullingCloud(false);
    }
  };

  const handleExportJsonBackup = () => {
    const jsonStr = serializeWorkspaceBackupJson(workspaceSnapshot);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `physica-annotate-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setSyncErrorMsg(null);
    setSyncStatusMsg(
      '● 已导出完整工作区快照 (.json)，包含全部教材范围、K1–K4 节点、历史论文与伴读对话。'
    );
  };

  const handleImportJsonBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSyncErrorMsg(null);
    try {
      const text = await file.text();
      const imported = parseWorkspaceBackupJson(text);
      const merged = mergeWorkspaceStates(workspaceSnapshot, imported);
      onApplyWorkspaceSnapshot(merged, 'JSON 快照导入');
      setSyncStatusMsg(`● 已导入并合并快照文件「${file.name}」`);
    } catch (err) {
      setSyncErrorMsg(err instanceof Error ? err.message : '导入 JSON 备份失败');
    }
  };

  return (
    <div
      data-testid="workspace-cloud-sync-panel"
      className="mx-4 sm:mx-6 mt-4 p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-slate-900 flex items-center gap-1.5 min-w-0">
          <KeyRound className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span>跨设备云端同步与全量快照备份 (.json)</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="export-json-backup-btn"
            onClick={handleExportJsonBackup}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded font-medium cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3 h-3" />
            <span>导出全量备份 (.json)</span>
          </button>
          <button
            type="button"
            data-testid="import-json-backup-btn"
            onClick={() => jsonFileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded font-medium cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3 h-3" />
            <span>导入备份 (.json)</span>
          </button>
          <input
            ref={jsonFileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportJsonBackupFile}
            className="hidden"
          />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <input
            type="text"
            data-testid="sync-passphrase-input"
            value={syncPassphrase}
            onChange={(e) => {
              setSyncPassphrase(e.target.value);
              saveSyncPassphrase(e.target.value);
            }}
            placeholder="输入自定义或生成的同步口令 (如 phys-xxxx-xxxx)..."
            aria-label="跨设备同步口令"
            className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono-tabular text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="button"
            data-testid="generate-sync-passphrase-btn"
            onClick={handleGeneratePassphrase}
            className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            生成口令
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="cloud-sync-push-btn"
            disabled={isPushingCloud}
            onClick={handlePushToCloud}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium rounded cursor-pointer whitespace-nowrap"
          >
            {isPushingCloud ? (
              <RefreshCw className="w-3 h-3 animate-spin" />
            ) : (
              <CloudUpload className="w-3 h-3" />
            )}
            <span>上传至云端</span>
          </button>
          <button
            type="button"
            data-testid="cloud-sync-pull-btn"
            disabled={isPullingCloud}
            onClick={handlePullFromCloud}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded cursor-pointer whitespace-nowrap"
          >
            {isPullingCloud ? (
              <RefreshCw className="w-3 h-3 animate-spin" />
            ) : (
              <CloudDownload className="w-3 h-3" />
            )}
            <span>云端拉取合并</span>
          </button>
        </div>
      </div>

      {syncStatusMsg && (
        <div
          data-testid="cloud-sync-status"
          className="text-[11px] text-emerald-700 font-medium"
        >
          {syncStatusMsg}
        </div>
      )}
      {syncErrorMsg && (
        <div data-testid="cloud-sync-error" className="text-[11px] text-rose-700 font-medium">
          {syncErrorMsg}
        </div>
      )}
    </div>
  );
};
