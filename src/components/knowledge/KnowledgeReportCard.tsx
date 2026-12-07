import React from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import type { KnowledgeAnalysisReport } from '../../types/physics';
import { DiagnosticAlert } from '../DiagnosticAlert';
import { MixedAcademicText } from '../LatexRenderer';

interface KnowledgeReportCardProps {
  report: KnowledgeAnalysisReport | null;
  materialsCount: number;
  nodesCount: number;
  isGeneratingReport: boolean;
  reportError?: string | null;
  onGenerateReport: () => Promise<void>;
}

/** Displays the Stage 1 generated `《个人知识背景分析报告》` or an empty state prompt. */
export const KnowledgeReportCard: React.FC<KnowledgeReportCardProps> = ({
  report,
  materialsCount,
  nodesCount,
  isGeneratingReport,
  reportError,
  onGenerateReport,
}) => {
  return (
    <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="text-xs font-mono-tabular text-slate-500">
            阶段一核心产出 · 供后续论文预分析与精准批注调用
          </div>
          <h2 className="text-lg font-bold text-slate-900 mt-0.5">
            《个人知识背景分析报告》
          </h2>
        </div>

        <button
          type="button"
          onClick={onGenerateReport}
          disabled={isGeneratingReport}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isGeneratingReport ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>正在综合分析...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              <span>{report ? '更新分析报告' : '立即生成分析报告'}</span>
            </>
          )}
        </button>
      </div>

      {reportError && (
        <DiagnosticAlert
          variant="error"
          title="生成《个人知识背景分析报告》失败"
          message={reportError}
          retryLabel="重试生成报告"
          isRetrying={isGeneratingReport}
          onRetry={onGenerateReport}
        />
      )}

      {!report ? (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 leading-relaxed">
          您已录入 <strong>{materialsCount}</strong> 部学习材料并精确识别了{' '}
          <strong>{nodesCount}</strong> 个章节与概念节点。核对右侧（或下方）章节范围无误后，可点击本卡片右上角「立即生成分析报告」综合确立 K1–K4 批注防线；也可直接点击页面右上角「下一步：导入待译论文」开始预分析。
        </div>
      ) : (
        <div className="space-y-4 text-sm text-slate-700 leading-relaxed">
          {report.generationMeta?.degraded && (
            <DiagnosticAlert
              variant="degraded"
              title="分析报告已降级为本地结构化汇总"
              message={
                report.generationMeta.reason ||
                'Gemini 综合分析暂不可用，当前基于您录入的章节节点生成结构化摘要。'
              }
              meta={report.generationMeta}
              retryLabel="重新调用 Gemini 综合分析"
              isRetrying={isGeneratingReport}
              onRetry={onGenerateReport}
            />
          )}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              一、综合知识储备与学术定位
            </h3>
            <p className="text-slate-800 leading-relaxed">
              <MixedAcademicText text={report.overallSummary} />
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2">
              <div className="text-xs font-semibold text-slate-900">
                二、已确立的基础理论优势（K1 直接免批注）
              </div>
              <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                {report.strengths.map((s, idx) => (
                  <li key={idx}>
                    <MixedAcademicText text={s} />
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2">
              <div className="text-xs font-semibold text-slate-900">
                三、知识判断边界防线（严禁默认全书已掌握）
              </div>
              <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                {report.criticalBoundaries.map((b, idx) => (
                  <li key={idx}>
                    <MixedAcademicText text={b} />
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="pt-2 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              四、面向后续翻译的精准批注执行准则
            </h3>
            <div className="border border-slate-200 rounded-md divide-y divide-slate-200 text-xs">
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="sm:w-44 shrink-0 font-semibold text-slate-900">
                  K1 基础知识（不添加批注）
                </div>
                <div className="text-slate-700 flex-1">
                  <MixedAcademicText
                    text={report.annotationPolicySummary.skipK1List.join('；')}
                  />
                </div>
              </div>
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="sm:w-44 shrink-0 font-semibold text-blue-800">
                  K2 相关知识（障碍处触发）
                </div>
                <div className="text-slate-700 flex-1">
                  <MixedAcademicText
                    text={report.annotationPolicySummary.conditionalK2List.join('；')}
                  />
                </div>
              </div>
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-start gap-3 bg-slate-50/70">
                <div className="sm:w-44 shrink-0 font-semibold text-amber-900">
                  K3/K4 核心障碍（重点批注）
                </div>
                <div className="text-slate-800 flex-1 space-y-1">
                  {report.annotationPolicySummary.mandatoryK3K4Focus.map((item, i) => (
                    <div key={i}>
                      · <MixedAcademicText text={item} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
