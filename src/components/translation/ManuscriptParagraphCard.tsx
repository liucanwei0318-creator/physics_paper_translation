import React from 'react';
import {
  TranslatedParagraph,
  KnowledgeNode,
  PrecisionAnnotation,
  AnnotationType,
  DerivationMindMapTree,
} from '../../types/physics';
import { shouldDisplayAnnotation } from '../../utils/knowledgeEngine';
import { splitAcademicParagraphIntoSentences } from '../../utils/workspacePersistence';
import { paragraphHasComplexFormula } from '../../utils/derivationMindMap';
import { LatexBlock, MixedAcademicText } from '../LatexRenderer';
import { DerivationMindMap } from '../DerivationMindMap';
import { AnnotationCard } from './AnnotationCard';
import { ManuscriptFigureCard } from './ManuscriptFigureCard';
import {
  RefreshCw,
  MessageSquare,
  MapPin,
  Sparkles,
  History,
  GitBranch,
} from 'lucide-react';

interface ManuscriptParagraphCardProps {
  para: TranslatedParagraph;
  sectionNumber: string;
  sectionTitleZh: string;
  knowledgeNodes: KnowledgeNode[];
  isOriginalShown: boolean;
  isParaActive: boolean;
  generatedMindMap?: DerivationMindMapTree;
  isMindMapOpen: boolean;
  isGeneratingMindMap: boolean;
  questionCount: number;
  selectedTextSnippet: string;
  isSendingChat: boolean;
  selectedAnnotationType: 'ALL' | AnnotationType;
  showSuppressedK1: boolean;
  focusedAnnotation: PrecisionAnnotation | null;
  paragraphRef: (el: HTMLDivElement | null) => void;
  onSelectParagraphContext: (
    paraId: string,
    ann: PrecisionAnnotation | null,
    autoQuestion?: string,
    scrollIntoView?: boolean,
    autoSend?: boolean
  ) => void;
  onFocusParagraphChatFilter: (paraId: string) => void;
  onGenerateMindMap: (
    para: TranslatedParagraph,
    sectionNumber: string,
    sectionTitleZh: string,
    forceRegenerate?: boolean
  ) => Promise<void>;
  onCollapseMindMap: (paraId: string) => void;
  onToggleOriginal: (paraId: string) => void;
  onSelectSentenceForInquiry: (paraId: string, sentence: string, autoSend: boolean) => void;
  onFocusChatInputMobileAware: () => void;
  onClearSelectedSnippet: () => void;
  onDynamicFeedback: (
    conceptZh: string,
    conceptEn: string,
    action: 'mark_mastered' | 'mark_unfamiliar' | 'request_deep_derivation',
    userNote?: string
  ) => void;
}

/** Single translated paragraph block with sentence selection, figures, equations, mind map, and K1–K4 annotations. */
export const ManuscriptParagraphCard: React.FC<ManuscriptParagraphCardProps> = ({
  para,
  sectionNumber,
  sectionTitleZh,
  knowledgeNodes,
  isOriginalShown,
  isParaActive,
  generatedMindMap,
  isMindMapOpen,
  isGeneratingMindMap,
  questionCount,
  selectedTextSnippet,
  isSendingChat,
  selectedAnnotationType,
  showSuppressedK1,
  focusedAnnotation,
  paragraphRef,
  onSelectParagraphContext,
  onFocusParagraphChatFilter,
  onGenerateMindMap,
  onCollapseMindMap,
  onToggleOriginal,
  onSelectSentenceForInquiry,
  onFocusChatInputMobileAware,
  onClearSelectedSnippet,
  onDynamicFeedback,
}) => {
  const hasComplexFormula = paragraphHasComplexFormula(para);

  return (
    <div
      ref={paragraphRef}
      data-paragraph-id={para.id}
      onClick={() => onSelectParagraphContext(para.id, null)}
      className={`p-4 rounded-lg border transition-colors space-y-4 cursor-pointer ${
        isParaActive
          ? 'bg-blue-50/20 border-blue-300'
          : 'bg-white border-transparent hover:border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular text-slate-500">
        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded font-semibold ${
              isParaActive ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-800'
            }`}
          >
            §{sectionNumber}.{para.paragraphIndex}
          </span>
          <span>逻辑属性：{para.statementType}</span>
          {isParaActive && (
            <span className="text-blue-700 font-semibold inline-flex items-center gap-1">
              <MapPin className="w-3 h-3" />
              <span>Gemini 正在感知此段</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {questionCount > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFocusParagraphChatFilter(para.id);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 font-medium cursor-pointer"
            >
              <History className="w-3 h-3" />
              <span>已存伴读 {questionCount} 问</span>
            </button>
          )}

          {hasComplexFormula && (
            <button
              type="button"
              disabled={isGeneratingMindMap}
              onClick={(e) => {
                e.stopPropagation();
                void onGenerateMindMap(para, sectionNumber, sectionTitleZh);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded border font-medium transition-colors whitespace-nowrap cursor-pointer ${
                isMindMapOpen
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white hover:bg-blue-50 text-blue-700 border-blue-200'
              }`}
            >
              {isGeneratingMindMap ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <GitBranch className="w-3 h-3" />
              )}
              <span>
                {isGeneratingMindMap
                  ? '正在生成导图...'
                  : isMindMapOpen
                  ? '收起数学推导思维导图'
                  : generatedMindMap
                  ? '展开数学推导思维导图'
                  : '数学推导思维导图'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleOriginal(para.id);
            }}
            className="text-slate-500 hover:text-slate-900 underline cursor-pointer"
          >
            {isOriginalShown ? '收起英文原文核对' : '核对本段英文原文'}
          </button>
        </div>
      </div>

      <div className="text-base font-academic-serif text-slate-900 leading-[1.85] tracking-[0.01em]">
        {splitAcademicParagraphIntoSentences(para.translatedZhText).map((sentence, sIdx) => {
          const isSentenceSelected = isParaActive && selectedTextSnippet === sentence;
          return (
            <span
              key={`${para.id}-sent-${sIdx}`}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onSelectSentenceForInquiry(para.id, sentence, false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectSentenceForInquiry(para.id, sentence, false);
                }
              }}
              title="点击选中此句，可一键询问这句话的意思或围绕此句与 AI 自由对话"
              className={`inline rounded px-0.5 transition-colors cursor-pointer ${
                isSentenceSelected
                  ? 'bg-blue-100/90 text-blue-950 underline decoration-blue-600 decoration-2 underline-offset-4'
                  : 'hover:bg-blue-50/80 hover:underline decoration-blue-300 underline-offset-4'
              }`}
            >
              <MixedAcademicText text={sentence} />{' '}
            </span>
          );
        })}
      </div>

      {isParaActive && selectedTextSnippet && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="p-3 bg-blue-50/90 border border-blue-200 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
        >
          <div className="text-slate-800 line-clamp-2">
            <span className="font-semibold text-blue-900">已选中句子：</span>
            「<MixedAcademicText text={selectedTextSnippet} />」
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isSendingChat}
              onClick={() => onSelectSentenceForInquiry(para.id, selectedTextSnippet, true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded transition-colors cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>询问这句话的意思</span>
            </button>
            <button
              type="button"
              onClick={onFocusChatInputMobileAware}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-blue-100 text-blue-800 border border-blue-200 font-medium rounded transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>围绕此句自由提问</span>
            </button>
            <button
              type="button"
              onClick={onClearSelectedSnippet}
              className="px-2 py-1 text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              取消选中
            </button>
          </div>
        </div>
      )}

      {isOriginalShown && (
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded text-xs font-mono-tabular text-slate-600 leading-relaxed">
          <div className="font-semibold text-slate-800 mb-1">
            英文原文片段 (供忠实度独立核验)：
          </div>
          {para.originalEnExcerpt}
        </div>
      )}

      {para.equations &&
        para.equations.map((eq) => (
          <div
            key={eq.number}
            onClick={(e) => {
              e.stopPropagation();
              onSelectParagraphContext(
                para.id,
                null,
                `请帮我一步步推导 §${sectionNumber}.${para.paragraphIndex} 中的公式 (${eq.number})，并解释每个符号的物理意义。`,
                false,
                true
              );
            }}
            title="点击此公式可直接向右侧 Gemini 伴读导师提问"
          >
            <LatexBlock latex={eq.latex} displayMode={true} equationNumber={eq.number} />
          </div>
        ))}

      {para.figures &&
        para.figures.map((fig) => (
          <ManuscriptFigureCard
            key={fig.id}
            figure={fig}
            sectionNumber={sectionNumber}
            paragraphIndex={para.paragraphIndex}
            onAskAboutFigure={(targetFig) =>
              onSelectParagraphContext(
                para.id,
                null,
                `请结合 §${sectionNumber}.${para.paragraphIndex} 中的「图 ${targetFig.figureNumber}」（原图注：${targetFig.captionZh || targetFig.captionEn}），向我详细解释这张图展示的物理图像、坐标含义及核心结论。`,
                false,
                true
              )
            }
          />
        ))}

      {isMindMapOpen && generatedMindMap && (
        <DerivationMindMap
          tree={generatedMindMap}
          isRegenerating={isGeneratingMindMap}
          onRegenerate={() =>
            void onGenerateMindMap(para, sectionNumber, sectionTitleZh, true)
          }
          onCollapsePanel={() => onCollapseMindMap(para.id)}
          onAskGeminiAboutNode={(node) => {
            onSelectParagraphContext(
              para.id,
              null,
              `针对 §${sectionNumber}.${para.paragraphIndex} 数学推导思维导图中的步骤「${node.title}」${
                node.formulaLatex ? `（公式 $${node.formulaLatex}$）` : ''
              }，请进一步详细解释这一步是如何推导出来的？`,
              false,
              true
            );
          }}
        />
      )}

      <div className="space-y-4">
        {(para.annotations || []).map((ann) => {
          if (!ann) return null;
          if (selectedAnnotationType !== 'ALL' && ann.type !== selectedAnnotationType) {
            return null;
          }

          const visibility = shouldDisplayAnnotation(ann, knowledgeNodes, showSuppressedK1);

          return (
            <AnnotationCard
              key={ann.id}
              annotation={ann}
              paragraphId={para.id}
              currentLevel={visibility.currentLevel}
              visible={visibility.visible}
              isFocused={focusedAnnotation?.id === ann.id}
              onFocusAnnotation={(pid, a) => onSelectParagraphContext(pid, a)}
              onDynamicFeedback={onDynamicFeedback}
            />
          );
        })}
      </div>
    </div>
  );
};
