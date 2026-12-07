import React from 'react';
import { BookOpen, CheckCircle2 } from 'lucide-react';
import type { KnowledgeLevel, PrecisionAnnotation } from '../../types/physics';
import { LatexBlock, MixedAcademicText } from '../LatexRenderer';

interface AnnotationCardProps {
  annotation: PrecisionAnnotation;
  paragraphId: string;
  currentLevel: KnowledgeLevel;
  visible: boolean;
  isFocused: boolean;
  onFocusAnnotation: (paragraphId: string, annotation: PrecisionAnnotation) => void;
  onDynamicFeedback: (
    conceptZh: string,
    conceptEn: string,
    action: 'mark_mastered' | 'mark_unfamiliar' | 'request_deep_derivation',
    userNote?: string
  ) => void;
}

export const AnnotationCard: React.FC<AnnotationCardProps> = ({
  annotation: ann,
  paragraphId,
  currentLevel,
  visible,
  isFocused,
  onFocusAnnotation,
  onDynamicFeedback,
}) => {
  if (!visible) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="px-4 py-2.5 bg-slate-50 border border-slate-200/80 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500"
      >
        <div>
          <span className="font-mono-tabular font-semibold text-slate-700">
            [已省略 K1 基础批注]
          </span>{' '}
          <span>
            「{ann.targetConceptZh} ({ann.targetConceptEn})」在您的个人知识模型中属于已掌握的 K1 基础知识，已遵循“不重复解释已知内容”原则自动折叠。
          </span>
        </div>
        <button
          type="button"
          onClick={() =>
            onDynamicFeedback(
              ann.targetConceptZh,
              ann.targetConceptEn,
              'mark_unfamiliar',
              `用户请求重新展开「${ann.targetConceptZh}」的完整解释`
            )
          }
          className="text-blue-600 hover:underline shrink-0 cursor-pointer"
        >
          我对此概念仍存疑 → 降为 K3 并展开批注
        </button>
      </div>
    );
  }

  return (
    <aside
      onClick={(e) => {
        e.stopPropagation();
        onFocusAnnotation(paragraphId, ann);
      }}
      aria-label={`精准批注：${ann.targetConceptZh}`}
      className={`border rounded-lg p-5 space-y-4 transition-colors ${
        isFocused ? 'bg-blue-50/40 border-blue-400' : 'bg-slate-50/90 border-slate-200'
      }`}
    >
      {/* Annotation Title Bar following Stage 6 Specification: 【批注类型｜目标概念】 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
        <div className="space-y-0.5">
          <div className="text-xs font-mono-tabular text-slate-500">
            <span>知识分级：{currentLevel}</span>
            <span aria-hidden="true"> · </span>
            <span>
              对应位置：<MixedAcademicText text={ann.targetEquationOrClause} />
            </span>
            {ann.derivationAuthenticity && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="font-semibold text-blue-800">
                  【{ann.derivationAuthenticity}】
                </span>
              </>
            )}
            <span aria-hidden="true"> · </span>
            <span>资料核验：{ann.verificationStatus}</span>
          </div>
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            【{ann.type}｜<MixedAcademicText text={ann.targetConceptZh} />（
            <MixedAcademicText text={ann.targetConceptEn} />）】
          </h3>
        </div>

        {/* Dynamic Knowledge Feedback Controls (Stage 5) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDynamicFeedback(ann.targetConceptZh, ann.targetConceptEn, 'mark_mastered');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200 rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>已掌握 (升为 K1 折叠)</span>
          </button>
        </div>
      </div>

      {/* 7-Dimension Deep Explanation Body */}
      <div className="space-y-3 text-xs sm:text-sm text-slate-800 leading-relaxed">
        <div>
          <span className="font-semibold text-slate-900">1. 概念实质与数学定义：</span>
          <MixedAcademicText text={ann.whatItIs} />
        </div>

        <div>
          <span className="font-semibold text-slate-900">
            2. 为何在此出现（与您已读教材的衔接障碍）：
          </span>
          <MixedAcademicText text={ann.whyHereAndRole} />
        </div>

        {ann.prerequisitesNeeded && (
          <div>
            <span className="font-semibold text-slate-900">3. 必需前置知识锚点：</span>
            <MixedAcademicText text={ann.prerequisitesNeeded} />
          </div>
        )}

        <div>
          <span className="font-semibold text-slate-900">4. 核心数学与物理机制：</span>
          <MixedAcademicText text={ann.mathOrPhysicalMechanism} />
        </div>

        {ann.commonMisconceptions && (
          <div className="p-3 bg-white border border-slate-200 rounded-md">
            <span className="font-semibold text-amber-900">5. 关键辨析与常见误区：</span>
            <MixedAcademicText text={ann.commonMisconceptions} />
          </div>
        )}

        {ann.impactOnSubsequentArgs && (
          <div>
            <span className="font-semibold text-slate-900">6. 对后续论证与全文结论的影响：</span>
            <MixedAcademicText text={ann.impactOnSubsequentArgs} />
          </div>
        )}
      </div>

      {/* Stage 4: Deep Mathematical Formula Breakdown & Step-by-Step Derivation */}
      {ann.formulaAnalysis && (
        <div className="mt-4 pt-4 border-t border-slate-200 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-blue-600" />
              <span>
                核心公式 ({ann.formulaAnalysis.equationNumber}) 符号拆解与分步推导核验
              </span>
            </div>
            <div className="text-xs font-mono-tabular text-slate-500">
              来源：{ann.formulaAnalysis.originAndContext}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-white p-3.5 border border-slate-200 rounded-md">
            {(ann.formulaAnalysis.symbols || []).map((sym, sIdx) => (
              <div key={sIdx} className="flex items-baseline gap-2">
                <span className="font-mono-tabular font-semibold text-slate-900 shrink-0">
                  <LatexBlock latex={sym?.symbolLatex || ''} /> :
                </span>
                <span className="text-slate-600">
                  <MixedAcademicText text={sym?.meaningZh || ''} />
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 bg-white border border-slate-200 rounded">
              <span className="font-semibold text-slate-900">使用的数学定理依据：</span>
              <span className="text-slate-700 ml-1">
                <MixedAcademicText text={(ann.formulaAnalysis.theoremsUsed || []).join('；')} />
              </span>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded">
              <span className="font-semibold text-slate-900">公式成立的物理/数学条件：</span>
              <span className="text-slate-700 ml-1">
                <MixedAcademicText text={ann.formulaAnalysis.validityConditions || ''} />
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <div className="text-xs font-semibold text-slate-800">
              关键中间推导步骤（严格区分作者原文与 AI 补充推导）：
            </div>
            {(ann.formulaAnalysis.derivationSteps || []).map((step, stepIdx) => (
              <div
                key={step?.stepIndex ?? stepIdx}
                className="p-3.5 bg-white border border-slate-200 rounded-md space-y-2"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    步骤 {step?.stepIndex ?? stepIdx + 1} · 【{step?.sourceType || '原文推导'}】
                  </span>
                  <span className="text-slate-400 font-mono-tabular">
                    {step?.sourceType === '原文推导'
                      ? '论文作者显式给出的步骤'
                      : step?.sourceType === '补充推导'
                      ? '为跨越理解障碍补充的被省略步骤'
                      : '独立核验量纲、系数或极限一致性'}
                  </span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  <MixedAcademicText text={step?.descriptionZh || ''} />
                </p>
                {step?.latex && step.latex.trim() && (
                  <LatexBlock latex={step.latex} displayMode={true} />
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
