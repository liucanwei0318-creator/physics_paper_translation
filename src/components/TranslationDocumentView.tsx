import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  TranslatedPaperDocument,
  KnowledgeNode,
  ReadingMaterial,
  PrecisionAnnotation,
  AnnotationType,
  PaperChatTurn,
  DerivationMindMapTree,
  AnnotationDetailLevel,
  InProgressTranslationSnapshot,
  TranslationProgressState,
} from '../types/physics';
import { shouldDisplayAnnotation } from '../utils/knowledgeEngine';
import {
  getAnnotationDetailProfile,
  DEFAULT_MANUSCRIPT_WIDTH_PERCENT,
  clampManuscriptWidthPercent,
  computeManuscriptWidthPercentFromPointer,
} from '../utils/annotationSettings';
import { useCompanionReading } from '../hooks/useCompanionReading';
import { MixedAcademicText } from './LatexRenderer';
import { DiagnosticAlert } from './DiagnosticAlert';
import { TranslationToolbar } from './translation/TranslationToolbar';
import { TranslationStatusBanners } from './translation/TranslationStatusBanners';
import { ManuscriptParagraphCard } from './translation/ManuscriptParagraphCard';
import { SplitPaneResizer } from './translation/SplitPaneResizer';
import {
  CompanionChatPanel,
  type FlattenedParagraphLocation,
} from './translation/CompanionChatPanel';

const MANUSCRIPT_WIDTH_CLASSES: Record<number, string> = {
  36: 'lg:w-[36%]',
  37: 'lg:w-[37%]',
  38: 'lg:w-[38%]',
  39: 'lg:w-[39%]',
  40: 'lg:w-[40%]',
  41: 'lg:w-[41%]',
  42: 'lg:w-[42%]',
  43: 'lg:w-[43%]',
  44: 'lg:w-[44%]',
  45: 'lg:w-[45%]',
  46: 'lg:w-[46%]',
  47: 'lg:w-[47%]',
  48: 'lg:w-[48%]',
  49: 'lg:w-[49%]',
  50: 'lg:w-[50%]',
  51: 'lg:w-[51%]',
  52: 'lg:w-[52%]',
  53: 'lg:w-[53%]',
  54: 'lg:w-[54%]',
  55: 'lg:w-[55%]',
  56: 'lg:w-[56%]',
  57: 'lg:w-[57%]',
  58: 'lg:w-[58%]',
  59: 'lg:w-[59%]',
  60: 'lg:w-[60%]',
  61: 'lg:w-[61%]',
  62: 'lg:w-[62%]',
  63: 'lg:w-[63%]',
  64: 'lg:w-[64%]',
  65: 'lg:w-[65%]',
  66: 'lg:w-[66%]',
  67: 'lg:w-[67%]',
  68: 'lg:w-[68%]',
  69: 'lg:w-[69%]',
  70: 'lg:w-[70%]',
  71: 'lg:w-[71%]',
  72: 'lg:w-[72%]',
  73: 'lg:w-[73%]',
  74: 'lg:w-[74%]',
  75: 'lg:w-[75%]',
  76: 'lg:w-[76%]',
};

interface TranslationDocumentViewProps {
  document: TranslatedPaperDocument;
  knowledgeNodes: KnowledgeNode[];
  materials?: ReadingMaterial[];
  persistedChatTurns?: PaperChatTurn[];
  onChatTurnsChange?: (paperId: string, turns: PaperChatTurn[]) => void;
  persistedActiveParagraphId?: string;
  onActiveParagraphChange?: (paperId: string, paragraphId: string) => void;
  persistedMindMaps?: Record<string, DerivationMindMapTree>;
  onMindMapsChange?: (paperId: string, mindMaps: Record<string, DerivationMindMapTree>) => void;
  onDynamicFeedback: (
    conceptZh: string,
    conceptEn: string,
    action: 'mark_mastered' | 'mark_unfamiliar' | 'request_deep_derivation',
    userNote?: string
  ) => void;
  onAppendAnnotation?: (paragraphId: string, newAnnotation: PrecisionAnnotation) => void;
  onExportDocument: () => void;
  annotationDetailLevel?: AnnotationDetailLevel;
  manuscriptWidthPercent?: number;
  onManuscriptWidthPercentChange?: (nextPercent: number) => void;
  onOpenSettings?: () => void;
  onRetryDegradedSections?: (chunkIndices?: number[]) => Promise<void>;
  retryingChunkIndices?: number[];
  isTranslatingFull?: boolean;
  inProgressTranslation?: InProgressTranslationSnapshot | null;
  translationProgress?: TranslationProgressState | null;
  onResumeIncompleteTranslation?: () => void;
}

export const TranslationDocumentView: React.FC<TranslationDocumentViewProps> = ({
  document: paperDoc,
  knowledgeNodes,
  materials = [],
  persistedChatTurns,
  onChatTurnsChange,
  persistedActiveParagraphId,
  onActiveParagraphChange,
  persistedMindMaps,
  onMindMapsChange,
  onDynamicFeedback,
  onAppendAnnotation,
  onExportDocument,
  annotationDetailLevel = 3,
  manuscriptWidthPercent = DEFAULT_MANUSCRIPT_WIDTH_PERCENT,
  onManuscriptWidthPercentChange,
  onOpenSettings,
  onRetryDegradedSections,
  retryingChunkIndices = [],
  isTranslatingFull = false,
  inProgressTranslation = null,
  translationProgress = null,
  onResumeIncompleteTranslation,
}) => {
  const detailProfile = getAnnotationDetailProfile(annotationDetailLevel);
  const [showSuppressedK1, setShowSuppressedK1] = useState(false);
  const [selectedAnnotationType, setSelectedAnnotationType] = useState<'ALL' | AnnotationType>('ALL');
  const [showOriginalPopoverId, setShowOriginalPopoverId] = useState<string | null>(null);

  const [leftPanePercent, setLeftPanePercent] = useState<number>(() =>
    clampManuscriptWidthPercent(manuscriptWidthPercent)
  );
  const [isDraggingSplit, setIsDraggingSplit] = useState<boolean>(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLeftPanePercent(clampManuscriptWidthPercent(manuscriptWidthPercent));
  }, [manuscriptWidthPercent]);

  const updateManuscriptWidth = useCallback(
    (nextRaw: number) => {
      const clamped = clampManuscriptWidthPercent(nextRaw);
      setLeftPanePercent(clamped);
      onManuscriptWidthPercentChange?.(clamped);
    },
    [onManuscriptWidthPercentChange]
  );

  useEffect(() => {
    if (!isDraggingSplit) return;

    const handlePointerMove = (clientX: number) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const nextPercent = computeManuscriptWidthPercentFromPointer(
        clientX,
        rect.left,
        rect.width
      );
      updateManuscriptWidth(nextPercent);
    };

    const handleMouseMove = (e: MouseEvent) => {
      e.preventDefault();
      handlePointerMove(e.clientX);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        handlePointerMove(e.touches[0].clientX);
      }
    };

    const handleDragEnd = () => {
      setIsDraggingSplit(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleDragEnd);
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleDragEnd);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleDragEnd);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleDragEnd);
    };
  }, [isDraggingSplit, updateManuscriptWidth]);

  const paragraphRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const flatLocations = useMemo(() => {
    const list: FlattenedParagraphLocation[] = [];
    for (const sec of paperDoc.sections || []) {
      for (const para of sec.paragraphs || []) {
        list.push({
          sectionNumber: sec.sectionNumber || '1',
          sectionTitleZh: sec.titleZh || '本节正文',
          sectionTitleEn: sec.titleEn || 'Section',
          paragraph: para,
        });
      }
    }
    return list;
  }, [paperDoc]);

  const [activeParagraphId, setActiveParagraphId] = useState<string>(() => {
    if (
      persistedActiveParagraphId &&
      flatLocations.some((l) => l.paragraph.id === persistedActiveParagraphId)
    ) {
      return persistedActiveParagraphId;
    }
    return flatLocations[0]?.paragraph.id || 'p-1-1';
  });
  const [focusedAnnotation, setFocusedAnnotation] = useState<PrecisionAnnotation | null>(null);
  const [selectedTextSnippet, setSelectedTextSnippet] = useState<string>('');
  const [locationUpdateMode, setLocationUpdateMode] = useState<'scroll' | 'click' | 'selection'>('click');
  const [onlyCurrentParagraphChat, setOnlyCurrentParagraphChat] = useState<boolean>(false);
  const suppressInitialObserverRef = useRef<boolean>(Boolean(persistedActiveParagraphId));

  useEffect(() => {
    if (
      flatLocations.length > 0 &&
      !flatLocations.some((l) => l.paragraph.id === activeParagraphId)
    ) {
      setActiveParagraphId(flatLocations[0].paragraph.id);
    }
  }, [flatLocations, activeParagraphId]);

  useEffect(() => {
    if (activeParagraphId) {
      onActiveParagraphChange?.(paperDoc.paperId, activeParagraphId);
    }
  }, [paperDoc.paperId, activeParagraphId, onActiveParagraphChange]);

  useEffect(() => {
    if (!persistedActiveParagraphId) return;
    suppressInitialObserverRef.current = true;
    const timer = setTimeout(() => {
      suppressInitialObserverRef.current = false;
    }, 600);
    return () => clearTimeout(timer);
  }, [paperDoc.paperId, persistedActiveParagraphId]);

  const activeLocationObj = useMemo(() => {
    return (
      flatLocations.find((l) => l.paragraph.id === activeParagraphId) ||
      flatLocations[0] ||
      null
    );
  }, [flatLocations, activeParagraphId]);

  const activeLocationBadge = useMemo(() => {
    if (!activeLocationObj) return '§1.1 全文概览';
    const eqNums = activeLocationObj.paragraph.equations?.map((e) => `(${e.number})`).join(', ');
    return [
      `§${activeLocationObj.sectionNumber}.${activeLocationObj.paragraph.paragraphIndex}《${activeLocationObj.sectionTitleZh}》`,
      eqNums ? `公式 ${eqNums}` : null,
      focusedAnnotation ? `批注【${focusedAnnotation.targetConceptZh}】` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }, [activeLocationObj, focusedAnnotation]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (suppressInitialObserverRef.current) return;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.45) {
            const pid = entry.target.getAttribute('data-paragraph-id');
            if (pid && !selectedTextSnippet) {
              setActiveParagraphId(pid);
              setLocationUpdateMode('scroll');
            }
          }
        }
      },
      { threshold: [0.5] }
    );

    const currentRefs = paragraphRefs.current;
    Object.values(currentRefs).forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [flatLocations, selectedTextSnippet]);

  const extractCleanSelectionWithLatex = (range: Range): string => {
    const fragment = range.cloneContents();
    const container = window.document.createElement('div');
    container.appendChild(fragment);

    container.querySelectorAll('[data-latex]').forEach((el) => {
      const rawLatex = el.getAttribute('data-latex');
      if (rawLatex) {
        el.replaceWith(window.document.createTextNode(` ${rawLatex} `));
      }
    });

    return (container.textContent || '')
      .replace(/[ \t\r\n]+/g, ' ')
      .trim();
  };

  const handleManuscriptMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const rawText = extractCleanSelectionWithLatex(sel.getRangeAt(0));
    const text = rawText.length >= 2 ? rawText : sel.toString().trim();
    if (text.length < 2) return;

    let node: Node | null = sel.anchorNode;
    while (node && node !== window.document.body) {
      if (node instanceof HTMLElement) {
        const pid = node.getAttribute('data-paragraph-id');
        if (pid) {
          setActiveParagraphId(pid);
          break;
        }
      }
      node = node.parentNode;
    }
    setSelectedTextSnippet(text.slice(0, 260));
    setLocationUpdateMode('selection');
  };

  const {
    chatInput,
    setChatInput,
    isSendingChat,
    chatScrollRef,
    chatPanelRef,
    chatInputRef,
    mindMapsByParaId,
    openMindMapIds,
    setOpenMindMapIds,
    generatingMindMapParaId,
    questionCountByParagraph,
    displayedChatTurns,
    totalUserQuestions,
    handleClearPaperChatHistory,
    handleSendChatMessage,
    handlePinChatAnswerToManuscript,
    handleGenerateMindMap,
  } = useCompanionReading({
    paperDoc,
    flatLocations,
    activeParagraphId,
    setActiveParagraphId,
    focusedAnnotation,
    selectedTextSnippet,
    activeLocationObj,
    activeLocationBadge,
    onlyCurrentParagraphChat,
    setOnlyCurrentParagraphChat,
    knowledgeNodes,
    materials,
    annotationDetailLevel,
    persistedChatTurns,
    onChatTurnsChange,
    persistedMindMaps,
    onMindMapsChange,
    onAppendAnnotation,
  });

  let visibleAnnotations = 0;
  let suppressedK1Count = 0;

  for (const sec of paperDoc.sections || []) {
    for (const para of sec.paragraphs || []) {
      for (const ann of para.annotations || []) {
        if (!ann) continue;
        const status = shouldDisplayAnnotation(ann, knowledgeNodes, showSuppressedK1);
        if (status.currentLevel === 'K1') {
          suppressedK1Count++;
        }
        if (status.visible) {
          visibleAnnotations++;
        }
      }
    }
  }

  const handleSelectParagraphContext = (
    paraId: string,
    ann: PrecisionAnnotation | null = null,
    promptPrefill?: string,
    scrollToParagraph: boolean = false,
    autoSend: boolean = false
  ) => {
    suppressInitialObserverRef.current = true;
    setTimeout(() => {
      suppressInitialObserverRef.current = false;
    }, 1500);
    setActiveParagraphId(paraId);
    setFocusedAnnotation(ann);
    setLocationUpdateMode('click');
    if (scrollToParagraph) {
      const el = paragraphRefs.current[paraId];
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (promptPrefill) {
      if (autoSend) {
        if (chatPanelRef.current && window.innerWidth < 1024) {
          chatPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        void handleSendChatMessage(promptPrefill, { paraId, ann });
      } else {
        setChatInput(promptPrefill);
        if (chatPanelRef.current && window.innerWidth < 1024) {
          chatPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        setTimeout(() => {
          chatInputRef.current?.focus();
        }, 60);
      }
    }
  };

  const handleSelectSentenceForInquiry = (
    paraId: string,
    sentence: string,
    autoAskMeaning: boolean = false
  ) => {
    suppressInitialObserverRef.current = true;
    setTimeout(() => {
      suppressInitialObserverRef.current = false;
    }, 1500);
    setActiveParagraphId(paraId);
    setFocusedAnnotation(null);
    setSelectedTextSnippet(sentence);
    setLocationUpdateMode('selection');

    if (autoAskMeaning) {
      if (chatPanelRef.current && window.innerWidth < 1024) {
        chatPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      void handleSendChatMessage(
        `请帮我详细解释这句话的意思：「${sentence}」，包括它的字面含义、背后的物理/数学实质，以及在当前段落论证中的作用。`,
        { paraId, ann: null, selectedSentence: sentence }
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Document Control & Precision Filter Ribbon */}
      <TranslationToolbar
        visibleAnnotations={visibleAnnotations}
        suppressedK1Count={suppressedK1Count}
        detailProfile={detailProfile}
        showSuppressedK1={showSuppressedK1}
        onToggleSuppressedK1={() => setShowSuppressedK1((prev) => !prev)}
        selectedAnnotationType={selectedAnnotationType}
        onSelectAnnotationType={setSelectedAnnotationType}
        leftPanePercent={leftPanePercent}
        onUpdateManuscriptWidth={updateManuscriptWidth}
        onOpenSettings={onOpenSettings}
        onExportDocument={onExportDocument}
      />

      <TranslationStatusBanners
        paperDoc={paperDoc}
        isTranslatingFull={isTranslatingFull}
        inProgressTranslation={inProgressTranslation}
        translationProgress={translationProgress}
        retryingChunkIndices={retryingChunkIndices}
        onResumeIncompleteTranslation={onResumeIncompleteTranslation}
        onRetryDegradedSections={onRetryDegradedSections}
      />

      {/* Main Resizable Two-Column Reading & Companion Mentor Layout */}
      <div
        ref={splitContainerRef}
        data-testid="translation-split-container"
        data-manuscript-width={leftPanePercent}
        className={`flex flex-col lg:flex-row items-start gap-6 lg:gap-0 ${
          isDraggingSplit ? 'select-none cursor-col-resize' : ''
        }`}
      >
        {/* Left Column: Pure-Chinese Academic Paper Manuscript */}
        <article
          onMouseUp={handleManuscriptMouseUp}
          className={`w-full ${
            MANUSCRIPT_WIDTH_CLASSES[leftPanePercent] || 'lg:w-[58%]'
          } lg:shrink-0 bg-white border border-slate-200 rounded-lg p-6 sm:p-10 space-y-10`}
        >
          <header className="space-y-4 pb-8 border-b border-slate-200 text-center">
            <div className="text-xs font-mono-tabular text-slate-500">
              {paperDoc.institutionOrJournal} · {paperDoc.arxivIdOrDoi}
            </div>
            <h1 className="text-xl sm:text-2xl lg:text-[26px] font-bold font-academic-serif text-slate-900 leading-snug max-w-4xl mx-auto">
              <MixedAcademicText text={paperDoc.titleZh} />
            </h1>
            <div className="text-sm text-slate-600 font-medium">{paperDoc.authors}</div>
            <div className="text-xs text-slate-400 font-mono-tabular">
              Original Title: <MixedAcademicText text={paperDoc.titleEn} />
            </div>

            <div className="mt-6 pt-6 border-t border-slate-100 text-left max-w-3xl mx-auto space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                摘要 (Abstract)
              </div>
              <p className="text-sm font-academic-serif text-slate-800 leading-relaxed">
                <MixedAcademicText text={paperDoc.abstractZh} />
              </p>
            </div>
          </header>

          <div className="space-y-12">
            {(paperDoc.sections || []).map((section, secIdx) => {
              const targetChunkIdx = section.chunkIndex ?? secIdx;
              const isSectionRetrying = retryingChunkIndices.includes(targetChunkIdx);
              return (
                <section
                  id={`manuscript-section-${secIdx}`}
                  key={`${section.sectionNumber}-${secIdx}`}
                  className="space-y-6 scroll-mt-24"
                >
                  <div className="pb-2 border-b border-slate-200 space-y-2">
                    <div>
                      <h2 className="text-xl font-bold font-academic-serif text-slate-900">
                        {section.sectionNumber} <MixedAcademicText text={section.titleZh} />
                      </h2>
                      <div className="text-xs font-mono-tabular text-slate-400 mt-0.5">
                        Section {section.sectionNumber}: <MixedAcademicText text={section.titleEn} />
                      </div>
                    </div>
                    {section.generationMeta?.degraded && (
                      <DiagnosticAlert
                        variant="degraded"
                        title={`§${section.sectionNumber} 当前保留原文对照（翻译已降级）`}
                        message={
                          section.generationMeta.reason ||
                          '本节未能完成实时 Gemini 翻译，已保留真实英文原文与公式。'
                        }
                        meta={section.generationMeta}
                        retryLabel="重试本节"
                        isRetrying={isSectionRetrying}
                        onRetry={
                          onRetryDegradedSections
                            ? () => onRetryDegradedSections([targetChunkIdx])
                            : undefined
                        }
                      />
                    )}
                  </div>

                  <div className="space-y-8">
                    {(section.paragraphs || []).map((para) => {
                      const generatedMindMap = mindMapsByParaId[para.id];
                      const isMindMapOpen = openMindMapIds.has(para.id) && Boolean(generatedMindMap);

                      return (
                        <ManuscriptParagraphCard
                          key={para.id}
                          para={para}
                          sectionNumber={section.sectionNumber}
                          sectionTitleZh={section.titleZh}
                          knowledgeNodes={knowledgeNodes}
                          isOriginalShown={showOriginalPopoverId === para.id}
                          isParaActive={activeParagraphId === para.id}
                          generatedMindMap={generatedMindMap}
                          isMindMapOpen={isMindMapOpen}
                          isGeneratingMindMap={generatingMindMapParaId === para.id}
                          questionCount={questionCountByParagraph[para.id] || 0}
                          selectedTextSnippet={selectedTextSnippet}
                          isSendingChat={isSendingChat}
                          selectedAnnotationType={selectedAnnotationType}
                          showSuppressedK1={showSuppressedK1}
                          focusedAnnotation={focusedAnnotation}
                          paragraphRef={(el) => {
                            paragraphRefs.current[para.id] = el;
                          }}
                          onSelectParagraphContext={handleSelectParagraphContext}
                          onFocusParagraphChatFilter={(pid) => {
                            handleSelectParagraphContext(pid, null);
                            setOnlyCurrentParagraphChat(true);
                          }}
                          onGenerateMindMap={handleGenerateMindMap}
                          onCollapseMindMap={(pid) => {
                            setOpenMindMapIds((prev) => {
                              const next = new Set(prev);
                              next.delete(pid);
                              return next;
                            });
                          }}
                          onToggleOriginal={(pid) =>
                            setShowOriginalPopoverId(showOriginalPopoverId === pid ? null : pid)
                          }
                          onSelectSentenceForInquiry={handleSelectSentenceForInquiry}
                          onFocusChatInputMobileAware={() => {
                            if (chatPanelRef.current && window.innerWidth < 1024) {
                              chatPanelRef.current.scrollIntoView({
                                behavior: 'smooth',
                                block: 'start',
                              });
                            }
                            chatInputRef.current?.focus();
                          }}
                          onClearSelectedSnippet={() => setSelectedTextSnippet('')}
                          onDynamicFeedback={onDynamicFeedback}
                        />
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </article>

        {/* Interactive Vertical Drag Resizer Handle */}
        <SplitPaneResizer
          leftPanePercent={leftPanePercent}
          isDraggingSplit={isDraggingSplit}
          onStartDragging={() => setIsDraggingSplit(true)}
          onUpdateWidth={updateManuscriptWidth}
        />

        <CompanionChatPanel
          chatPanelRef={chatPanelRef}
          chatScrollRef={chatScrollRef}
          chatInputRef={chatInputRef}
          activeLocationBadge={activeLocationBadge}
          locationUpdateMode={locationUpdateMode}
          activeParagraphId={activeParagraphId}
          activeLocationObj={activeLocationObj}
          flatLocations={flatLocations}
          questionCountByParagraph={questionCountByParagraph}
          onlyCurrentParagraphChat={onlyCurrentParagraphChat}
          onChangeOnlyCurrentParagraphChat={setOnlyCurrentParagraphChat}
          totalUserQuestions={totalUserQuestions}
          displayedChatTurns={displayedChatTurns}
          selectedTextSnippet={selectedTextSnippet}
          onClearSelectedSnippet={() => setSelectedTextSnippet('')}
          chatInput={chatInput}
          onChangeChatInput={setChatInput}
          isSendingChat={isSendingChat}
          canPinAnnotation={Boolean(onAppendAnnotation)}
          onSelectParagraphFromDropdown={(newPid) => {
            setActiveParagraphId(newPid);
            setFocusedAnnotation(null);
            setLocationUpdateMode('click');
            const el = paragraphRefs.current[newPid];
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }}
          onJumpToParagraph={(pid) =>
            handleSelectParagraphContext(pid, null, undefined, true)
          }
          onClearChatHistory={handleClearPaperChatHistory}
          onSendChatMessage={handleSendChatMessage}
          onPinChatAnswer={handlePinChatAnswerToManuscript}
        />
      </div>
    </div>
  );
};
