import React, { useState, useMemo, useRef } from 'react';
import type {
  ArchivedPaperEntry,
  InProgressTranslationSnapshot,
  PersistedWorkspaceState,
} from '../types/physics';
import {
  X,
  BookOpen,
  Download,
  Trash2,
  Search,
  Clock,
  CheckCircle2,
  AlertTriangle,
  PlayCircle,
  FileText,
  CloudUpload,
  CloudDownload,
  KeyRound,
  Upload,
  RefreshCw,
} from 'lucide-react';
import { computeDocumentSectionCounts } from '../utils/workspacePersistence';
import { apiFetch } from '../utils/quotaTracker';
import {
  generateRandomSyncPassphrase,
  loadSavedSyncPassphrase,
  saveSyncPassphrase,
  mergeWorkspaceStates,
  serializeWorkspaceBackupJson,
  parseWorkspaceBackupJson,
} from '../utils/workspaceSync';
import { useModalEscape } from '../hooks/useModalEscape';

interface PaperHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  archivedPapers: ArchivedPaperEntry[];
  activePaperId?: string;
  inProgressTranslation?: InProgressTranslationSnapshot | null;
  onSelectPaper: (entry: ArchivedPaperEntry) => void;
  onDeletePaper: (paperId: string) => void;
  onExportPaperMarkdown: (entry: ArchivedPaperEntry) => void;
  onResumeInProgressTranslation?: () => void;
  workspaceSnapshot?: PersistedWorkspaceState;
  onApplyWorkspaceSnapshot?: (nextState: PersistedWorkspaceState, sourceLabel: string) => void;
}

export const PaperHistoryModal: React.FC<PaperHistoryModalProps> = ({
  isOpen,
  onClose,
  archivedPapers,
  activePaperId,
  inProgressTranslation,
  onSelectPaper,
  onDeletePaper,
  onExportPaperMarkdown,
  onResumeInProgressTranslation,
  workspaceSnapshot,
  onApplyWorkspaceSnapshot,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [syncPassphrase, setSyncPassphrase] = useState<string>(() => loadSavedSyncPassphrase());
  const [isPushingCloud, setIsPushingCloud] = useState(false);
  const [isPullingCloud, setIsPullingCloud] = useState(false);
  const [syncStatusMsg, setSyncStatusMsg] = useState<string | null>(null);
  const [syncErrorMsg, setSyncErrorMsg] = useState<string | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  useModalEscape(isOpen, onClose);

  const filteredPapers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return archivedPapers;
    return archivedPapers.filter(
      (p) =>
        p.titleZh.toLowerCase().includes(q) ||
        p.titleEn.toLowerCase().includes(q) ||
        p.authors.toLowerCase().includes(q) ||
        p.arxivIdOrDoi.toLowerCase().includes(q)
    );
  }, [archivedPapers, searchQuery]);

  if (!isOpen) return null;

  const handleGeneratePassphrase = () => {
    const next = generateRandomSyncPassphrase();
    setSyncPassphrase(next);
    saveSyncPassphrase(next);
    setSyncErrorMsg(null);
    setSyncStatusMsg('已生成安全随机同步口令（请妥善保存，在另一台设备输入即可拉取合并档案）。');
  };

  const handlePushToCloud = async () => {
    if (isPushingCloud || !workspaceSnapshot) return;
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
    if (isPullingCloud || !workspaceSnapshot || !onApplyWorkspaceSnapshot) return;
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
    if (!workspaceSnapshot) return;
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
    setSyncStatusMsg('● 已导出完整工作区快照 (.json)，包含全部教材范围、K1–K4 节点、历史论文与伴读对话。');
  };

  const handleImportJsonBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !workspaceSnapshot || !onApplyWorkspaceSnapshot) return;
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

  const inProgressCompletedCount = inProgressTranslation
    ? inProgressTranslation.outcomes.filter(
        (o) => o.status === 'completed' || o.status === 'degraded' || o.status === 'failed'
      ).length
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="paper-history-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full max-h-[85vh] flex flex-col shadow-lg overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="space-y-0.5">
            <h2 id="paper-history-modal-title" className="text-base font-bold text-slate-900">
              历史精读论文档案库（本地自动归档 · 共 {archivedPapers.length} 篇）
            </h2>
            <p className="text-xs text-slate-500">
              每篇论文的分节翻译进度、K1–K4 精准批注文稿、伴读对话记录与公式推导导图均已自动保存在本地，支持随时一键切换或断点续译。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭历史论文库窗口"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unfinished / In-Progress Translation Banner */}
        {inProgressTranslation &&
          inProgressCompletedCount < inProgressTranslation.chunks.length && (
            <div className="mx-6 mt-4 p-4 bg-blue-50/80 border border-blue-200 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 text-xs">
                <div className="font-semibold text-blue-950 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>
                    检测到可断点续译的论文：《
                    {inProgressTranslation.titleZh || inProgressTranslation.titleEn}》
                  </span>
                </div>
                <div className="text-slate-600 font-mono-tabular">
                  已保存进度：{inProgressCompletedCount} / {inProgressTranslation.chunks.length} 节 ·
                  上次更新：{new Date(inProgressTranslation.updatedAt).toLocaleString('zh-CN')}
                </div>
              </div>
              {onResumeInProgressTranslation && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onResumeInProgressTranslation();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <PlayCircle className="w-3.5 h-3.5" />
                  <span>
                    从第 {inProgressCompletedCount + 1} 节继续翻译
                  </span>
                </button>
              )}
            </div>
          )}

        {/* Cloud Workspace Sync & JSON Snapshot Backup Panel */}
        {workspaceSnapshot && onApplyWorkspaceSnapshot && (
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
              <div data-testid="cloud-sync-status" className="text-[11px] text-emerald-700 font-medium">
                {syncStatusMsg}
              </div>
            )}
            {syncErrorMsg && (
              <div data-testid="cloud-sync-error" className="text-[11px] text-rose-700 font-medium">
                {syncErrorMsg}
              </div>
            )}
          </div>
        )}

        {/* Search Filter Bar */}
        <div className="px-4 sm:px-6 pt-3 pb-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索已保存论文的中文标题、英文标题、作者或 arXiv 编号..."
              aria-label="搜索历史精读论文"
              className="w-full pl-9 pr-4 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {/* Paper List */}
        <div className="px-6 py-3 flex-1 overflow-y-auto space-y-3">
          {filteredPapers.length === 0 ? (
            <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-10 text-center space-y-2.5 my-4">
              <div className="w-10 h-10 rounded-full bg-white border border-slate-200 text-slate-600 flex items-center justify-center mx-auto">
                <FileText className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-slate-900">
                {archivedPapers.length === 0
                  ? '暂无已归档的历史翻译论文'
                  : '未找到匹配搜索关键词的历史论文'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                当您在「2. 论文预分析与缺口」中确认并开始全文翻译时，每译完一节系统都会自动将文稿实时归档至此，方便您随时切换审阅多篇文献。
              </p>
            </div>
          ) : (
            filteredPapers.map((entry) => {
              const isCurrent = entry.paperId === activePaperId;
              const counts = computeDocumentSectionCounts(
                entry.document,
                entry.completedChunks,
                entry.totalChunks
              );
              const isComplete =
                counts.totalChunks > 0 &&
                counts.completedChunks >= counts.totalChunks &&
                counts.degradedChunks === 0;

              return (
                <article
                  key={entry.paperId}
                  data-testid={`archived-paper-${entry.paperId}`}
                  className={`p-4 rounded-lg border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    isCurrent
                      ? 'bg-blue-50/30 border-blue-300'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular">
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-semibold">
                          当前正在阅读
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          isComplete ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {isComplete ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>
                          已译 {counts.completedChunks} / {counts.totalChunks} 节
                          {counts.degradedChunks > 0 ? `（降级 ${counts.degradedChunks} 节）` : ''}
                        </span>
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">
                        详略 Lv.{entry.annotationDetailLevel}
                      </span>
                      {entry.arxivIdOrDoi && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-500 truncate max-w-[200px]">
                            {entry.arxivIdOrDoi}
                          </span>
                        </>
                      )}
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                      {entry.titleZh}
                    </h3>

                    <div className="text-xs text-slate-500 truncate">
                      {entry.titleEn} {entry.authors ? `— ${entry.authors}` : ''}
                    </div>

                    <div className="text-[11px] font-mono-tabular text-slate-400">
                      保存时间：{new Date(entry.savedAt).toLocaleString('zh-CN')} · 共{' '}
                      {entry.document.sections.reduce(
                        (acc, s) => acc + (s.paragraphs?.length || 0),
                        0
                      )}{' '}
                      个自然段 · {entry.document.terminologyTable?.length || 0} 条核心术语
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPaper(entry);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md transition-colors cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{isCurrent ? '返回阅读此文稿' : '加载并阅读此文稿'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onExportPaperMarkdown(entry)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-md transition-colors cursor-pointer"
                      title="直接下载该篇论文的 Markdown + LaTeX 批注文稿"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>导出 .md</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeletePaper(entry.paperId)}
                      aria-label={`从历史记录中删除《${entry.titleZh}》`}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                      title="从历史档案库中移除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 text-xs text-slate-500 rounded-b-lg">
          <span className="min-w-0 leading-relaxed">
            最多自动保留最近精读的 15 篇理论物理论文档案
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            关闭窗口
          </button>
        </div>
      </div>
    </div>
  );
};
