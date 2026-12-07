import React from 'react';
import type {
  InProgressTranslationSnapshot,
  TranslationProgressState,
} from '../../types/physics';
import { MixedAcademicText } from '../LatexRenderer';
import { ArrowRight, RefreshCw } from 'lucide-react';

interface TranslationProgressPanelProps {
  isTranslatingFull: boolean;
  inProgressTranslation: InProgressTranslationSnapshot | null;
  translationProgress: TranslationProgressState | null;
  hasPartialTranslatedDocument: boolean;
  onSwitchToTranslationTab?: () => void;
  onResumeIncompleteTranslation?: () => void;
}

/** Stage 2 breakpoint-resume banner and real-time SSE chunk translation progress panel. */
export const TranslationProgressPanel: React.FC<TranslationProgressPanelProps> = ({
  isTranslatingFull,
  inProgressTranslation,
  translationProgress,
  hasPartialTranslatedDocument,
  onSwitchToTranslationTab,
  onResumeIncompleteTranslation,
}) => {
  const resumeCompletedCount =
    !isTranslatingFull && inProgressTranslation
      ? inProgressTranslation.outcomes.filter(
          (o) => o.status === 'completed' || o.status === 'degraded' || o.status === 'failed'
        ).length
      : 0;
  const resumeTotalCount = inProgressTranslation ? inProgressTranslation.chunks.length : 0;
  const showResumeBanner =
    !isTranslatingFull &&
    inProgressTranslation &&
    resumeCompletedCount > 0 &&
    resumeCompletedCount < resumeTotalCount;

  return (
    <>
      {showResumeBanner && inProgressTranslation && (
        <div
          data-testid="resume-translation-banner"
          className="p-4 bg-amber-50/90 border border-amber-300 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <div className="space-y-1">
            <div className="font-semibold text-amber-950">
              ● 检测到未完成的分节翻译进度：《
              {inProgressTranslation.titleZh || inProgressTranslation.titleEn}》（已自动保存{' '}
              {resumeCompletedCount} / {resumeTotalCount} 节）
            </div>
            <div className="text-amber-800">
              您可以直接前往阅读已译完的 {resumeCompletedCount} 节内容，或点击右侧按钮从第{' '}
              {resumeCompletedCount + 1} 节继续断点续译（无需重头翻译）。
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasPartialTranslatedDocument && onSwitchToTranslationTab && (
              <button
                type="button"
                onClick={onSwitchToTranslationTab}
                className="px-3 py-2 bg-white hover:bg-amber-100 text-amber-950 border border-amber-300 font-medium rounded-md transition-colors cursor-pointer"
              >
                阅读已译 {resumeCompletedCount} 节文稿
              </button>
            )}
            {onResumeIncompleteTranslation && (
              <button
                type="button"
                onClick={onResumeIncompleteTranslation}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-md transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>从第 {resumeCompletedCount + 1} 节继续续译</span>
              </button>
            )}
          </div>
        </div>
      )}

      {isTranslatingFull && translationProgress && (
        <div
          data-testid="chunked-translation-progress"
          className="border border-blue-200 bg-blue-50/40 rounded-md p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
              <span>
                正在分节深度翻译（边译边存防丢失流水线）：{translationProgress.currentSectionLabel}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular text-blue-700 font-semibold">
                已完成 {translationProgress.currentChunk} / {translationProgress.totalChunks} 节
              </span>
              {translationProgress.currentChunk >= 1 &&
                hasPartialTranslatedDocument &&
                onSwitchToTranslationTab && (
                  <button
                    type="button"
                    onClick={onSwitchToTranslationTab}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded transition-colors cursor-pointer"
                  >
                    <span>边译边读：先看已译 {translationProgress.currentChunk} 节</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
            </div>
          </div>

          <progress
            value={translationProgress.currentChunk}
            max={Math.max(1, translationProgress.totalChunks)}
            className="w-full h-2 accent-blue-600 rounded overflow-hidden block"
          />

          {translationProgress.streamingPreviewZh && (
            <div
              data-testid="sse-streaming-preview"
              className="p-3 bg-white border border-blue-200 rounded-md space-y-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-blue-700">
                <span>
                  ● SSE 实时译文流（
                  {translationProgress.streamingHeadingZh ||
                    translationProgress.currentSectionLabel}
                  ）
                </span>
                <span>
                  {translationProgress.streamingModel || 'Gemini'} · 已接收{' '}
                  {translationProgress.streamingCharsReceived || 0} 字符
                </span>
              </div>
              <div className="text-xs font-academic-serif text-slate-800 leading-relaxed max-h-40 overflow-y-auto whitespace-pre-wrap">
                <MixedAcademicText text={translationProgress.streamingPreviewZh} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] font-mono-tabular">
            {translationProgress.chunks.map((c) => (
              <div
                key={c.chunkIndex}
                className={`px-2.5 py-1.5 border rounded flex items-center justify-between gap-2 ${
                  c.status === 'completed'
                    ? 'bg-white border-emerald-200 text-emerald-800'
                    : c.status === 'degraded' || c.status === 'failed'
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : c.status === 'running'
                    ? 'bg-white border-blue-300 text-blue-800'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                <span className="truncate">
                  §{c.sectionNumber} {c.sectionTitleEn}
                </span>
                <span className="shrink-0">
                  {c.status === 'completed'
                    ? '● 已存'
                    : c.status === 'running'
                    ? '⟳ 翻译中'
                    : c.status === 'degraded'
                    ? '▲ 降级已存'
                    : c.status === 'failed'
                    ? '◆ 失败已存'
                    : '○ 待译'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
};
