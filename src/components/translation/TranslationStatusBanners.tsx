import React from 'react';
import type {
  InProgressTranslationSnapshot,
  TranslatedPaperDocument,
  TranslationProgressState,
} from '../../types/physics';
import { DiagnosticAlert } from '../DiagnosticAlert';
import { MixedAcademicText } from '../LatexRenderer';
import { History, RefreshCw } from 'lucide-react';

interface TranslationStatusBannersProps {
  paperDoc: TranslatedPaperDocument;
  isTranslatingFull: boolean;
  inProgressTranslation: InProgressTranslationSnapshot | null;
  translationProgress: TranslationProgressState | null;
  retryingChunkIndices: number[];
  onResumeIncompleteTranslation?: () => void;
  onRetryDegradedSections?: (chunkIndices?: number[]) => Promise<void>;
}

/**
 * Displays incremental SSE streaming progress / resume banner and degraded section quick-jump alerts.
 */
export const TranslationStatusBanners: React.FC<TranslationStatusBannersProps> = ({
  paperDoc,
  isTranslatingFull,
  inProgressTranslation,
  translationProgress,
  retryingChunkIndices,
  onResumeIncompleteTranslation,
  onRetryDegradedSections,
}) => {
  const doneCount = inProgressTranslation
    ? inProgressTranslation.outcomes.filter(
        (o) => o.status === 'completed' || o.status === 'degraded' || o.status === 'failed'
      ).length
    : 0;
  const totalCount = inProgressTranslation ? inProgressTranslation.chunks.length : 0;
  const showIncrementalBanner = Boolean(inProgressTranslation && doneCount < totalCount);

  const degradedSecs = paperDoc.generationMeta?.degraded
    ? (paperDoc.sections || [])
        .map((sec, idx) => ({ sec, idx }))
        .filter(({ sec }) => Boolean(sec.generationMeta?.degraded))
    : [];

  return (
    <>
      {showIncrementalBanner && (
        <div
          data-testid="incremental-translation-banner"
          className="p-4 bg-blue-50/90 border border-blue-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <div className="space-y-1">
            <div className="font-semibold text-blue-950 flex items-center gap-2">
              {isTranslatingFull ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                  <span>
                    正在后台边译边存（实时可读模式）：已完成 {doneCount} / {totalCount} 节，新译完的章节将自动追加至下方文稿
                  </span>
                </>
              ) : (
                <>
                  <History className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>
                    断点续译就绪：本篇论文已保存前 {doneCount} / {totalCount} 节，尚有{' '}
                    {totalCount - doneCount} 节待继续翻译
                  </span>
                </>
              )}
            </div>
            <progress
              value={doneCount}
              max={Math.max(1, totalCount)}
              className="w-full sm:w-80 h-1.5 accent-blue-600 rounded overflow-hidden block"
            />
            {isTranslatingFull && translationProgress?.streamingPreviewZh && (
              <div
                data-testid="sse-streaming-preview"
                className="mt-2 p-2.5 bg-white border border-blue-200 rounded text-xs space-y-1 max-w-2xl"
              >
                <div className="text-[11px] font-mono-tabular text-blue-700 flex items-center justify-between gap-2">
                  <span>
                    ● SSE 实时译文流（
                    {translationProgress.streamingHeadingZh ||
                      translationProgress.currentSectionLabel}
                    ）
                  </span>
                  <span>
                    {translationProgress.streamingModel || 'Gemini'} ·{' '}
                    {translationProgress.streamingCharsReceived || 0} 字符
                  </span>
                </div>
                <div className="text-xs font-academic-serif text-slate-800 max-h-32 overflow-y-auto whitespace-pre-wrap">
                  <MixedAcademicText text={translationProgress.streamingPreviewZh} />
                </div>
              </div>
            )}
          </div>
          {!isTranslatingFull && onResumeIncompleteTranslation && (
            <button
              type="button"
              onClick={onResumeIncompleteTranslation}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>从第 {doneCount + 1} 节继续断点续译</span>
            </button>
          )}
        </div>
      )}

      {paperDoc.generationMeta?.degraded && (
        <div className="space-y-2.5">
          <DiagnosticAlert
            variant="degraded"
            title="本文档存在部分章节降级翻译或保留原文（Gemini 未全量完成）"
            message={
              paperDoc.chunkStatusSummary
                ? `${paperDoc.generationMeta.reason || '部分章节未能完成实时翻译'}（已完成 ${paperDoc.chunkStatusSummary.geminiChunks} / ${paperDoc.chunkStatusSummary.totalChunks} 节，降级 ${paperDoc.chunkStatusSummary.degradedChunks + paperDoc.chunkStatusSummary.failedChunks} 节）`
                : paperDoc.generationMeta.reason ||
                  '部分章节已降级保留真实英文原文，可点击右侧重试。'
            }
            meta={paperDoc.generationMeta}
            retryLabel="重试全部降级章节"
            isRetrying={retryingChunkIndices.length > 0}
            onRetry={onRetryDegradedSections ? () => onRetryDegradedSections() : undefined}
          />
          {degradedSecs.length > 0 && (
            <div className="px-3.5 py-2 bg-amber-50/50 border border-amber-200 rounded-md flex flex-wrap items-center gap-2 text-xs text-amber-950">
              <span className="font-semibold">快速定位降级章节 ({degradedSecs.length})：</span>
              {degradedSecs.map(({ sec, idx }) => (
                <button
                  key={`jump-deg-${sec.sectionNumber}-${idx}`}
                  type="button"
                  onClick={() => {
                    const el = window.document.getElementById(`manuscript-section-${idx}`);
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="px-2 py-0.5 bg-white hover:bg-amber-100 border border-amber-300 rounded font-mono-tabular font-medium transition-colors cursor-pointer"
                >
                  §{sec.sectionNumber}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
};
