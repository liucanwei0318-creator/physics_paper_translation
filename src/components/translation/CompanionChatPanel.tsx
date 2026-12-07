import React from 'react';
import {
  CheckCircle2,
  MapPin,
  PlusCircle,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { PaperChatTurn, PrecisionAnnotation, TranslatedParagraph } from '../../types/physics';
import { DiagnosticAlert } from '../DiagnosticAlert';
import { MixedAcademicText } from '../LatexRenderer';

export interface FlattenedParagraphLocation {
  sectionNumber: string;
  sectionTitleZh: string;
  sectionTitleEn: string;
  paragraph: TranslatedParagraph;
}

interface CompanionChatPanelProps {
  chatPanelRef: React.RefObject<HTMLElement | null>;
  chatScrollRef: React.RefObject<HTMLDivElement | null>;
  chatInputRef: React.RefObject<HTMLInputElement | null>;
  activeLocationBadge: string;
  locationUpdateMode: 'scroll' | 'click' | 'selection';
  activeParagraphId: string;
  activeLocationObj: FlattenedParagraphLocation | null;
  flatLocations: FlattenedParagraphLocation[];
  questionCountByParagraph: Record<string, number>;
  onlyCurrentParagraphChat: boolean;
  onChangeOnlyCurrentParagraphChat: (onlyCurrent: boolean) => void;
  totalUserQuestions: number;
  displayedChatTurns: PaperChatTurn[];
  selectedTextSnippet: string;
  onClearSelectedSnippet: () => void;
  chatInput: string;
  onChangeChatInput: (val: string) => void;
  isSendingChat: boolean;
  canPinAnnotation: boolean;
  onSelectParagraphFromDropdown: (paragraphId: string) => void;
  onJumpToParagraph: (paragraphId: string) => void;
  onClearChatHistory: () => void;
  onSendChatMessage: (
    customPrompt?: string,
    overrideContext?: { paraId?: string; ann?: PrecisionAnnotation | null; selectedSentence?: string }
  ) => Promise<void>;
  onPinChatAnswer: (turn: PaperChatTurn) => void;
}

export const CompanionChatPanel: React.FC<CompanionChatPanelProps> = ({
  chatPanelRef,
  chatScrollRef,
  chatInputRef,
  activeLocationBadge,
  locationUpdateMode,
  activeParagraphId,
  activeLocationObj,
  flatLocations,
  questionCountByParagraph,
  onlyCurrentParagraphChat,
  onChangeOnlyCurrentParagraphChat,
  totalUserQuestions,
  displayedChatTurns,
  selectedTextSnippet,
  onClearSelectedSnippet,
  chatInput,
  onChangeChatInput,
  isSendingChat,
  canPinAnnotation,
  onSelectParagraphFromDropdown,
  onJumpToParagraph,
  onClearChatHistory,
  onSendChatMessage,
  onPinChatAnswer,
}) => {
  return (
    <aside
      ref={chatPanelRef}
      aria-label="Gemini 论文伴读导师"
      className="w-full lg:flex-1 lg:min-w-0 lg:sticky lg:top-20 lg:self-start bg-white border border-slate-200 rounded-lg shadow-xs flex flex-col h-[720px] lg:h-[calc(100vh-6.25rem)] lg:max-h-[820px]"
    >
      {/* Chatbot Header */}
      <div className="p-4 border-b border-slate-200 space-y-3 bg-slate-900 text-white rounded-t-lg">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-400 shrink-0" />
            <h3 className="text-sm font-bold tracking-tight">
              Gemini 论文伴读导师（实时位置感知）
            </h3>
          </div>
          <span className="text-[11px] font-mono-tabular text-emerald-300">
            ● 随时知道您在问哪里
          </span>
        </div>

        {/* Real-Time Location Awareness Anchor Box */}
        <div className="p-2.5 bg-slate-800/95 border border-slate-700 rounded text-xs space-y-1.5 min-w-0 overflow-hidden">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1.5 text-blue-300 font-semibold min-w-0 truncate">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">当前感知位置：{activeLocationBadge}</span>
            </div>
            <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
              {locationUpdateMode === 'selection'
                ? '通过划词锁定'
                : locationUpdateMode === 'click'
                ? '通过点击锁定'
                : '随滚动自动同步'}
            </span>
          </div>

          <div className="flex items-center gap-2 pt-0.5 min-w-0">
            <label htmlFor="chatbot-location-select" className="text-[11px] text-slate-400 shrink-0">
              切换定位段落：
            </label>
            <select
              id="chatbot-location-select"
              value={activeParagraphId}
              onChange={(e) => onSelectParagraphFromDropdown(e.target.value)}
              className="flex-1 min-w-0 truncate bg-slate-900 text-slate-100 border border-slate-700 rounded px-2 py-1 text-[11px] font-mono-tabular focus:outline-none focus:ring-1 focus:ring-blue-400"
            >
              {flatLocations.map((loc) => {
                const qCount = questionCountByParagraph[loc.paragraph.id] || 0;
                return (
                  <option key={loc.paragraph.id} value={loc.paragraph.id}>
                    §{loc.sectionNumber}.{loc.paragraph.paragraphIndex}{' '}
                    {loc.sectionTitleZh.slice(0, 18)}
                    {loc.paragraph.equations?.[0]
                      ? ` (公式 ${loc.paragraph.equations[0].number})`
                      : ''}
                    {qCount > 0 ? ` [${qCount}问]` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
            <div className="flex items-center gap-1 bg-slate-900/90 p-0.5 rounded border border-slate-700">
              <button
                type="button"
                onClick={() => onChangeOnlyCurrentParagraphChat(false)}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  !onlyCurrentParagraphChat
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                全部对话 ({totalUserQuestions} 问)
              </button>
              <button
                type="button"
                onClick={() => onChangeOnlyCurrentParagraphChat(true)}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  onlyCurrentParagraphChat
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                仅看当前段 ({questionCountByParagraph[activeParagraphId] || 0} 问)
              </button>
            </div>

            {totalUserQuestions > 0 && (
              <button
                type="button"
                onClick={onClearChatHistory}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                title="清空当前论文的伴读对话记录"
              >
                <Trash2 className="w-3 h-3" />
                <span>清空记录</span>
              </button>
            )}
          </div>

          {selectedTextSnippet && (
            <div className="p-2 bg-blue-950/80 border border-blue-700/80 rounded flex items-start justify-between gap-2 text-[11px] text-blue-100">
              <div className="line-clamp-2">
                <span className="font-semibold text-blue-300">已选中句子/片段：</span>
                「<MixedAcademicText text={selectedTextSnippet} />」
              </div>
              <button
                type="button"
                onClick={onClearSelectedSnippet}
                aria-label="清除划选片段"
                className="text-blue-300 hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Multi-Turn Conversation Thread */}
      <div
        ref={chatScrollRef}
        data-testid="paper-chat-thread"
        className="flex-1 p-4 overflow-y-auto space-y-4 bg-slate-50/60"
      >
        {displayedChatTurns.length === 0 ? (
          <div className="p-5 bg-white border border-slate-200 rounded-lg text-center space-y-2 text-xs text-slate-500">
            <div>
              当前段落（§
              {activeLocationObj
                ? `${activeLocationObj.sectionNumber}.${activeLocationObj.paragraph.paragraphIndex}`
                : '1.1'}
              ）暂无历史提问记录。
            </div>
            <button
              type="button"
              onClick={() => onChangeOnlyCurrentParagraphChat(false)}
              className="text-blue-600 hover:underline font-medium cursor-pointer"
            >
              查看本篇论文全部伴读记录 ({totalUserQuestions} 问)
            </button>
          </div>
        ) : (
          displayedChatTurns.map((turn) => (
            <div
              key={turn.id}
              className={`flex flex-col ${
                turn.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div className="text-[10px] font-mono-tabular text-slate-400 mb-1 flex items-center gap-1.5 max-w-full">
                <span className="shrink-0">{turn.role === 'user' ? '您的提问' : 'Gemini 伴读导师'}</span>
                <span className="shrink-0">·</span>
                <button
                  type="button"
                  onClick={() => onJumpToParagraph(turn.paragraphId)}
                  className="text-blue-600 hover:underline font-medium truncate max-w-[270px] cursor-pointer"
                  title="点击定位回文稿对应段落"
                >
                  <MixedAcademicText text={turn.locationLabel} />
                </button>
                <span className="shrink-0">·</span>
                <span className="shrink-0">{turn.timestamp}</span>
              </div>

              <div
                className={`max-w-[94%] rounded-lg p-3.5 text-xs sm:text-sm leading-relaxed space-y-2.5 ${
                  turn.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-800 shadow-2xs'
                }`}
              >
                <div className="whitespace-pre-line">
                  <MixedAcademicText text={turn.content} />
                </div>

                {turn.role === 'assistant' && turn.generationMeta?.degraded && (
                  <DiagnosticAlert
                    variant={turn.id.startsWith('err-') ? 'error' : 'degraded'}
                    title={
                      turn.id.startsWith('err-')
                        ? '伴读导师请求失败'
                        : '伴读导师当前响应已降级'
                    }
                    message={
                      turn.generationMeta.reason ||
                      '未能从 Gemini 获取实时推导回复，未虚构物理结论。'
                    }
                    meta={turn.generationMeta}
                    retryLabel="重新向 Gemini 提问"
                    isRetrying={isSendingChat}
                    onRetry={() =>
                      void onSendChatMessage(turn.retryPrompt || '请重新解答上一问题')
                    }
                  />
                )}

                {turn.role === 'assistant' &&
                  turn.suggestedAnnotation &&
                  canPinAnnotation && (
                    <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        可将此解答直接写入左侧正文对应段落：
                      </span>
                      <button
                        type="button"
                        disabled={turn.pinnedToManuscript}
                        onClick={() => onPinChatAnswer(turn)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                          turn.pinnedToManuscript
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-slate-900 hover:bg-slate-800 text-white'
                        }`}
                      >
                        {turn.pinnedToManuscript ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>已补充为本段批注</span>
                          </>
                        ) : (
                          <>
                            <PlusCircle className="w-3.5 h-3.5" />
                            <span>将此解答补充为本段批注</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
              </div>
            </div>
          ))
        )}

        {isSendingChat && (
          <div className="p-3.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-600 flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
            <span>
              Gemini 正在结合您当前所在的【{activeLocationBadge}】及您的 K1–K4 知识背景进行推导...
            </span>
          </div>
        )}
      </div>

      {/* Quick Contextual Question Shortcuts & Input Box */}
      <div className="p-3.5 border-t border-slate-200 bg-white rounded-b-lg space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedTextSnippet && (
            <button
              type="button"
              disabled={isSendingChat}
              onClick={() =>
                void onSendChatMessage(
                  `请帮我详细解释这句话的意思：「${selectedTextSnippet}」，包括它的字面含义、背后的物理/数学实质，以及在当前段落论证中的作用。`,
                  { selectedSentence: selectedTextSnippet }
                )
              }
              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-medium transition-colors cursor-pointer"
            >
              询问所选句子的意思
            </button>
          )}
          <button
            type="button"
            disabled={isSendingChat}
            onClick={() =>
              void onSendChatMessage(
                selectedTextSnippet
                  ? `请结合上下文推导并解释我所选句子「${selectedTextSnippet}」涉及的数学关系与物理图像。`
                  : '请一步步推导我当前正在看的这一段中的核心公式，把作者省略的中间步骤补齐。'
              )
            }
            className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 rounded text-[11px] font-medium transition-colors cursor-pointer"
          >
            推导当前位置公式
          </button>
          <button
            type="button"
            disabled={isSendingChat}
            onClick={() =>
              void onSendChatMessage(
                '请结合我已经读过的教材章节（K1），解释我现在看的这一段的核心物理图像是什么？'
              )
            }
            className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 rounded text-[11px] font-medium transition-colors cursor-pointer"
          >
            解释本段物理机制
          </button>
          <button
            type="button"
            disabled={isSendingChat}
            onClick={() =>
              void onSendChatMessage(
                '我当前看的这一段有哪些隐含的物理假设、适用范围或容易混淆的符号？'
              )
            }
            className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 rounded text-[11px] font-medium transition-colors cursor-pointer"
          >
            辨析隐含假设与符号
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSendChatMessage();
          }}
          className="flex gap-2"
        >
          <label htmlFor="gemini-paper-chat-input" className="sr-only">
            向 Gemini 论文伴读导师提问
          </label>
          <input
            ref={chatInputRef}
            id="gemini-paper-chat-input"
            type="text"
            value={chatInput}
            onChange={(e) => onChangeChatInput(e.target.value)}
            placeholder={
              selectedTextSnippet
                ? `围绕所选句子「${selectedTextSnippet.slice(0, 16)}...」自由提问，或询问任何问题...`
                : `针对「${
                    activeLocationObj
                      ? `§${activeLocationObj.sectionNumber}.${activeLocationObj.paragraph.paragraphIndex}`
                      : '当前论文'
                  }」自由对话提问（如：这句话是什么意思？这里第二项为什么抵消了？）...`
            }
            className="flex-1 min-w-0 px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="submit"
            disabled={isSendingChat || !chatInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>发送</span>
          </button>
        </form>
      </div>
    </aside>
  );
};
