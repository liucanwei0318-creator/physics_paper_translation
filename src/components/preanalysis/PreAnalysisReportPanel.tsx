import React from 'react';
import type {
  InProgressTranslationSnapshot,
  PaperPreAnalysis,
  TranslationProgressState,
} from '../../types/physics';
import { sanitizeExternalUrl } from '../../utils/urlSafety';
import { DiagnosticAlert } from '../DiagnosticAlert';
import { MixedAcademicText } from '../LatexRenderer';
import { TranslationProgressPanel } from './TranslationProgressPanel';
import { ArrowRight, CheckCircle2, ExternalLink, RefreshCw } from 'lucide-react';

interface PreAnalysisReportPanelProps {
  currentPreAnalysis: PaperPreAnalysis;
  paperTitleEn: string;
  isPreAnalysisStale: boolean;
  isRunningPreAnalysis: boolean;
  onRetryPreAnalysis: () => void;
  translationError: string | null;
  isTranslatingFull: boolean;
  onConfirmAndTranslate: () => Promise<void>;
  inProgressTranslation: InProgressTranslationSnapshot | null;
  translationProgress: TranslationProgressState | null;
  hasPartialTranslatedDocument: boolean;
  onSwitchToTranslationTab?: () => void;
  onResumeIncompleteTranslation?: () => void;
}

/**
 * Renders the Stage 2 pre-analysis report, section-by-section K1–K4 gap diagnosis matrix,
 * grounding sources, live chunked translation progress, and confirmation CTA.
 */
export const PreAnalysisReportPanel: React.FC<PreAnalysisReportPanelProps> = ({
  currentPreAnalysis,
  paperTitleEn,
  isPreAnalysisStale,
  isRunningPreAnalysis,
  onRetryPreAnalysis,
  translationError,
  isTranslatingFull,
  onConfirmAndTranslate,
  inProgressTranslation,
  translationProgress,
  hasPartialTranslatedDocument,
  onSwitchToTranslationTab,
  onResumeIncompleteTranslation,
}) => {
  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-6">
      {isPreAnalysisStale && (
        <DiagnosticAlert
          variant="degraded"
          title="上方论文标题或内容已变更（当前显示的是旧论文预分析报告）"
          message={`您已将论文修改为《${paperTitleEn.trim()}》，但下方报告仍对应《${currentPreAnalysis.titleEn}》。请先点击「重新执行预分析」更新缺口诊断后再启动翻译。`}
          retryLabel="重新执行预分析"
          isRetrying={isRunningPreAnalysis}
          onRetry={onRetryPreAnalysis}
        />
      )}

      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-5 border-b border-slate-200">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="text-xs font-mono-tabular text-blue-600 font-semibold">
            论文预分析报告已生成 · 等待您确认批注策略
          </div>
          <h2 className="text-xl font-bold text-slate-900">
            <MixedAcademicText text={currentPreAnalysis.titleZh} />
          </h2>
          <div className="text-xs text-slate-500">
            原文标题：<MixedAcademicText text={currentPreAnalysis.titleEn} /> · 作者：
            {currentPreAnalysis.authors} · 标识：{currentPreAnalysis.arxivIdOrDoi}
          </div>
        </div>

        <div className="text-xs font-mono-tabular text-slate-600 md:max-w-sm bg-slate-50 border border-slate-200 rounded-md px-3 py-2 leading-relaxed">
          难度定位：
          <strong className="text-slate-900 font-sans">
            <MixedAcademicText text={currentPreAnalysis.overallDifficulty} />
          </strong>
        </div>
      </div>

      {currentPreAnalysis.generationMeta?.degraded && (
        <DiagnosticAlert
          variant="degraded"
          title="预分析已降级为本地章节结构识别（Gemini 未完成完整缺口诊断）"
          message={
            currentPreAnalysis.generationMeta.reason ||
            '当前仅基于您输入的原文识别了章节切片，建议点击右侧按钮重试获取 Gemini 语义诊断。'
          }
          meta={currentPreAnalysis.generationMeta}
          retryLabel="重新调用 Gemini 预分析"
          isRetrying={isRunningPreAnalysis}
          onRetry={onRetryPreAnalysis}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            一、研究方向与论文核心机制概述
          </h3>
          <div className="text-xs font-mono-tabular text-slate-600">
            研究方向：<MixedAcademicText text={currentPreAnalysis.researchDirection} />
          </div>
          <p className="text-sm text-slate-800 leading-relaxed">
            <MixedAcademicText text={currentPreAnalysis.coreInnovationSummary} />
          </p>
        </div>

        <div className="lg:col-span-5 p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            二、论文所需数学工具与您个人储备的对照
          </h3>
          <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
            {(currentPreAnalysis.mathPrerequisitesRequired || []).map((mp, idx) => (
              <li key={idx}>
                <MixedAcademicText text={mp} />
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Section-by-Section Knowledge Gap Matrix */}
      <div className="space-y-4 pt-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            三、对照个人知识模型（K1–K4）的逐章知识缺口诊断与批注计划
          </h3>
          <span className="text-xs font-mono-tabular text-slate-500">
            核心原则：K1 已知内容绝不赘述，K3/K4 核心障碍深入推导
          </span>
        </div>

        <div className="space-y-4">
          {(currentPreAnalysis.sectionGaps || []).map((sec, idx) => (
            <div key={idx} className="border border-slate-200 rounded-lg p-5 space-y-4 bg-white">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <div className="text-xs font-mono-tabular text-slate-500">
                    <span>{sec.sectionNumber}</span>
                    <span aria-hidden="true"> · </span>
                    <span>难度：{sec.difficulty}</span>
                    <span aria-hidden="true"> · </span>
                    <span>预计精选深度批注：{sec.plannedAnnotationCount} 条</span>
                  </div>
                  <h4 className="text-base font-bold text-slate-900 mt-0.5">
                    <MixedAcademicText text={sec.sectionTitleZh} />
                    {sec.sectionTitleEn &&
                      sec.sectionTitleEn.trim().toLowerCase() !==
                        (sec.sectionTitleZh || '').trim().toLowerCase() && (
                        <>
                          {' '}
                          <span className="text-xs font-normal text-slate-500">
                            (<MixedAcademicText text={sec.sectionTitleEn} />)
                          </span>
                        </>
                      )}
                  </h4>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200/70 rounded space-y-1.5">
                  <div className="font-semibold text-slate-700">
                    ● 本节已掌握基础 (K1 · 将跳过批注)
                  </div>
                  <ul className="space-y-1 text-slate-600 list-disc pl-4">
                    {(sec.k1ConceptsToSkip || []).map((c, i) => (
                      <li key={i}>
                        <MixedAcademicText text={c} />
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="p-3 bg-amber-50/40 border border-amber-200/80 rounded space-y-1.5">
                  <div className="font-semibold text-amber-900">
                    ▲ 本节陌生知识缺口 (K3 · 重点补充推导)
                  </div>
                  <ul className="space-y-1 text-slate-800 list-disc pl-4">
                    {(sec.k3UnknownGaps || []).map((c, i) => (
                      <li key={i}>
                        <MixedAcademicText text={c} />
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="p-3 bg-blue-50/40 border border-blue-200/80 rounded space-y-1.5">
                  <div className="font-semibold text-blue-900">
                    ◆ 论文专属核心机制 (K4 · 深度拆解)
                  </div>
                  {(sec.k4PaperSpecificInnovations || []).length > 0 ? (
                    <ul className="space-y-1 text-slate-800 list-disc pl-4">
                      {(sec.k4PaperSpecificInnovations || []).map((c, i) => (
                        <li key={i}>
                          <MixedAcademicText text={c} />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-slate-500">
                      本节以 K3 前置衔接与数学结构还原为主。
                    </div>
                  )}
                </div>
              </div>

              <div className="text-xs text-slate-700 pt-1">
                <span className="font-semibold text-slate-900">本节精准批注策略：</span>
                <MixedAcademicText text={sec.gapAnalysisSummary} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {(currentPreAnalysis.groundingSources || []).length > 0 && (
        <div className="pt-4 border-t border-slate-200 space-y-2">
          <div className="text-xs font-mono-tabular text-slate-500">
            本论文预分析联网核验的权威文献源：
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(currentPreAnalysis.groundingSources || []).map((src, idx) => {
              const safeHref = sanitizeExternalUrl(src.uri);
              return (
                <div
                  key={idx}
                  className="p-3 bg-slate-50 border border-slate-200 rounded text-xs flex items-start justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900">{src.title}</div>
                    {src.snippet && (
                      <div className="text-slate-600 line-clamp-2">{src.snippet}</div>
                    )}
                  </div>
                  {safeHref && (
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-600 hover:underline shrink-0"
                    >
                      <span>链接</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {translationError && (
        <DiagnosticAlert
          variant="error"
          title="全文分节翻译启动或执行异常"
          message={translationError}
          retryLabel="重试全文翻译"
          isRetrying={isTranslatingFull}
          onRetry={onConfirmAndTranslate}
        />
      )}

      {/* Breakpoint Resume Banner & Real-Time SSE Streaming Chunk Progress */}
      <TranslationProgressPanel
        isTranslatingFull={isTranslatingFull}
        inProgressTranslation={inProgressTranslation}
        translationProgress={translationProgress}
        hasPartialTranslatedDocument={hasPartialTranslatedDocument}
        onSwitchToTranslationTab={onSwitchToTranslationTab}
        onResumeIncompleteTranslation={onResumeIncompleteTranslation}
      />

      {/* Bottom Confirmation Call-To-Action */}
      <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="text-xs text-slate-600 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            未经您的确认，系统不会擅自开始全文翻译。请核对上方缺口诊断无误后点击右侧按钮开始深度翻译。
          </span>
        </div>
        <button
          type="button"
          onClick={onConfirmAndTranslate}
          disabled={isTranslatingFull}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 sm:px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-center shrink-0 cursor-pointer"
        >
          {isTranslatingFull ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>正在逐章生成纯中文深度学术翻译与五类精准批注...</span>
            </>
          ) : (
            <>
              <span>我已确认预分析方案，开始全文深度翻译与批注</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </div>
    </section>
  );
};
