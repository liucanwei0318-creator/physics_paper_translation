import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  TranslatedPaperDocument,
  KnowledgeNode,
  ReadingMaterial,
  PrecisionAnnotation,
  AnnotationType,
  TranslatedParagraph,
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
import {
  createWelcomeChatTurn,
  getChatTurnsForPaper,
  filterChatTurnsByParagraph,
  countUserQuestionsByParagraph,
} from '../utils/workspacePersistence';
import { buildDeterministicDerivationMindMap } from '../utils/derivationMindMap';
import { MixedAcademicText } from './LatexRenderer';
import { DiagnosticAlert } from './DiagnosticAlert';
import { TranslationToolbar } from './translation/TranslationToolbar';
import { ManuscriptParagraphCard } from './translation/ManuscriptParagraphCard';
import { SplitPaneResizer } from './translation/SplitPaneResizer';
import {
  CompanionChatPanel,
  type FlattenedParagraphLocation,
} from './translation/CompanionChatPanel';
import { apiFetch } from '../utils/quotaTracker';
import { RefreshCw, History } from 'lucide-react';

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

  const [chatInput, setChatInput] = useState('');
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [chatTurns, setChatTurns] = useState<PaperChatTurn[]>(() =>
    persistedChatTurns && persistedChatTurns.length > 0
      ? persistedChatTurns
      : [createWelcomeChatTurn(paperDoc, flatLocations[0]?.paragraph.id)]
  );
  const chatTurnsRef = useRef<PaperChatTurn[]>(chatTurns);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatPanelRef = useRef<HTMLElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const lastPaperIdRef = useRef<string>(paperDoc.paperId);

  const [mindMapsByParaId, setMindMapsByParaId] = useState<Record<string, DerivationMindMapTree>>(
    () => persistedMindMaps ?? {}
  );
  const mindMapsRef = useRef<Record<string, DerivationMindMapTree>>(mindMapsByParaId);
  const [openMindMapIds, setOpenMindMapIds] = useState<Set<string>>(
    () => new Set(Object.keys(persistedMindMaps ?? {}))
  );
  const [generatingMindMapParaId, setGeneratingMindMapParaId] = useState<string | null>(null);

  useEffect(() => {
    if (lastPaperIdRef.current !== paperDoc.paperId) {
      lastPaperIdRef.current = paperDoc.paperId;
      const restored =
        persistedChatTurns && persistedChatTurns.length > 0
          ? persistedChatTurns
          : getChatTurnsForPaper(undefined, paperDoc);
      chatTurnsRef.current = restored;
      setChatTurns(restored);
      setOnlyCurrentParagraphChat(false);

      const restoredMaps = persistedMindMaps ?? {};
      mindMapsRef.current = restoredMaps;
      setMindMapsByParaId(restoredMaps);
      setOpenMindMapIds(new Set(Object.keys(restoredMaps)));
    }
  }, [paperDoc, persistedChatTurns, persistedMindMaps]);

  const commitChatTurns = useCallback(
    (updater: (prev: PaperChatTurn[]) => PaperChatTurn[]) => {
      const next = updater(chatTurnsRef.current);
      chatTurnsRef.current = next;
      setChatTurns(next);
      onChatTurnsChange?.(paperDoc.paperId, next);
    },
    [onChatTurnsChange, paperDoc.paperId]
  );

  const questionCountByParagraph = useMemo(
    () => countUserQuestionsByParagraph(chatTurns),
    [chatTurns]
  );

  const displayedChatTurns = useMemo(
    () => filterChatTurnsByParagraph(chatTurns, activeParagraphId, onlyCurrentParagraphChat),
    [chatTurns, activeParagraphId, onlyCurrentParagraphChat]
  );

  const totalUserQuestions = useMemo(
    () => chatTurns.filter((t) => t.role === 'user').length,
    [chatTurns]
  );

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [displayedChatTurns, isSendingChat]);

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

  const handleClearPaperChatHistory = () => {
    const fresh = [createWelcomeChatTurn(paperDoc, activeParagraphId)];
    chatTurnsRef.current = fresh;
    setChatTurns(fresh);
    setOnlyCurrentParagraphChat(false);
    onChatTurnsChange?.(paperDoc.paperId, fresh);
  };

  const handleSendChatMessage = async (
    customPrompt?: string,
    overrideContext?: { paraId?: string; ann?: PrecisionAnnotation | null; selectedSentence?: string }
  ) => {
    const messageToSend = (customPrompt ?? chatInput).trim();
    if (!messageToSend || isSendingChat) return;

    const targetParaId = overrideContext?.paraId || activeParagraphId;
    const targetAnn =
      overrideContext && 'ann' in overrideContext ? overrideContext.ann : focusedAnnotation;
    const effectiveSnippet =
      overrideContext && 'selectedSentence' in overrideContext
        ? overrideContext.selectedSentence
        : selectedTextSnippet;

    const currentLoc =
      flatLocations.find((l) => l.paragraph.id === targetParaId) ||
      activeLocationObj ||
      flatLocations[0];
    const currentParaId = currentLoc?.paragraph.id || 'p-1-1';
    const eqNums = currentLoc?.paragraph.equations?.map((e) => `(${e.number})`).join(', ');
    const currentBadge = currentLoc
      ? [
          `§${currentLoc.sectionNumber}.${currentLoc.paragraph.paragraphIndex}《${currentLoc.sectionTitleZh}》`,
          eqNums ? `公式 ${eqNums}` : null,
          targetAnn ? `批注【${targetAnn.targetConceptZh}】` : null,
          effectiveSnippet ? `句子「${effectiveSnippet.slice(0, 18)}...」` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : activeLocationBadge;

    if (onlyCurrentParagraphChat && activeParagraphId !== currentParaId) {
      setActiveParagraphId(currentParaId);
    }

    const previousHistory = chatTurnsRef.current
      .filter((t) => !t.id.startsWith('welcome-') && !t.id.startsWith('err-'))
      .slice(-8)
      .map((t) => ({
        role: t.role,
        content: t.content,
        locationLabel: t.locationLabel,
      }));

    const userTurn: PaperChatTurn = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: messageToSend,
      locationLabel: currentBadge,
      paragraphId: currentParaId,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    };

    commitChatTurns((prev) => [...prev, userTurn]);
    if (!customPrompt) setChatInput('');
    setIsSendingChat(true);

    try {
      const resp = await apiFetch('/api/paper-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userMessage: messageToSend,
          chatHistory: previousHistory,
          activeLocation: currentLoc
            ? {
                sectionNumber: currentLoc.sectionNumber,
                sectionTitleZh: currentLoc.sectionTitleZh,
                sectionTitleEn: currentLoc.sectionTitleEn,
                paragraphId: currentLoc.paragraph.id,
                paragraphIndex: currentLoc.paragraph.paragraphIndex,
                statementType: currentLoc.paragraph.statementType,
                translatedZhText: currentLoc.paragraph.translatedZhText,
                originalEnExcerpt: currentLoc.paragraph.originalEnExcerpt,
                equations: currentLoc.paragraph.equations || [],
                focusedAnnotation: targetAnn
                  ? {
                      id: targetAnn.id,
                      type: targetAnn.type,
                      targetConceptZh: targetAnn.targetConceptZh,
                      targetConceptEn: targetAnn.targetConceptEn,
                      targetEquationOrClause: targetAnn.targetEquationOrClause,
                      whatItIs: targetAnn.whatItIs,
                      mathOrPhysicalMechanism: targetAnn.mathOrPhysicalMechanism,
                    }
                  : undefined,
                selectedTextSnippet: effectiveSnippet || undefined,
              }
            : undefined,
          documentContext: {
            titleZh: paperDoc.titleZh,
            titleEn: paperDoc.titleEn,
            authors: paperDoc.authors,
            abstractZh: paperDoc.abstractZh,
            allSectionTitles: (paperDoc.sections || []).map(
              (s) => `${s.sectionNumber} ${s.titleZh}`
            ),
          },
          knowledgeNodes,
          materials,
          annotationDetailLevel,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Gemini 伴读导师响应失败');
      }

      const assistantTurn: PaperChatTurn = {
        id: `ai-${Date.now()}`,
        role: 'assistant',
        content: data.replyMarkdown || '已完成针对该段落的推导分析。',
        locationLabel: data.recognizedLocationSummary || currentBadge,
        paragraphId: currentParaId,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        suggestedAnnotation: data.suggestedAnnotation,
        generationMeta: data.generationMeta,
        retryPrompt: messageToSend,
      };

      commitChatTurns((prev) => [...prev, assistantTurn]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '请稍后重试';
      const errorTurn: PaperChatTurn = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        content: `抱歉，回答您在「${currentBadge}」的问题时遇到请求异常：${errMsg}`,
        locationLabel: currentBadge,
        paragraphId: currentParaId,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        generationMeta: {
          degraded: true,
          sourceMode: 'deterministic_fallback',
          errorCode: 'NETWORK_ERROR',
          reason: errMsg,
          retryable: true,
        },
        retryPrompt: messageToSend,
      };
      commitChatTurns((prev) => [...prev, errorTurn]);
    } finally {
      setIsSendingChat(false);
    }
  };

  const handlePinChatAnswerToManuscript = (turn: PaperChatTurn) => {
    if (!turn.suggestedAnnotation || !onAppendAnnotation) return;
    onAppendAnnotation(turn.paragraphId, turn.suggestedAnnotation);
    commitChatTurns((prev) =>
      prev.map((t) => (t.id === turn.id ? { ...t, pinnedToManuscript: true } : t))
    );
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

  const handleGenerateMindMap = async (
    para: TranslatedParagraph,
    sectionNumber: string,
    sectionTitleZh: string,
    forceRegenerate: boolean = false
  ) => {
    const existingTree = mindMapsRef.current[para.id];
    if (existingTree && !forceRegenerate) {
      setOpenMindMapIds((prev) => {
        const next = new Set(prev);
        if (next.has(para.id)) next.delete(para.id);
        else next.add(para.id);
        return next;
      });
      return;
    }

    setGeneratingMindMapParaId(para.id);
    setOpenMindMapIds((prev) => new Set(prev).add(para.id));

    let generatedTree: DerivationMindMapTree | null = null;
    let fallbackReason = 'Gemini 实时推导导图生成失败，已显示基于原文公式构建的本地结构骨架。';
    try {
      const resp = await apiFetch('/api/derivation-mindmap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paperTitleZh: paperDoc.titleZh,
          sectionNumber,
          sectionTitleZh,
          paragraph: para,
          knowledgeNodes,
          annotationDetailLevel,
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.mindMap) {
        generatedTree = data.mindMap as DerivationMindMapTree;
      } else {
        fallbackReason = data?.error || fallbackReason;
      }
    } catch (err) {
      fallbackReason = err instanceof Error ? err.message : fallbackReason;
    }

    const finalTree: DerivationMindMapTree =
      generatedTree || {
        ...buildDeterministicDerivationMindMap(
          para,
          sectionNumber,
          sectionTitleZh,
          annotationDetailLevel
        ),
        generationMeta: {
          degraded: true,
          sourceMode: 'deterministic_fallback',
          errorCode: 'NETWORK_ERROR',
          reason: fallbackReason,
          retryable: true,
        },
      };

    const nextMaps = { ...mindMapsRef.current, [para.id]: finalTree };
    mindMapsRef.current = nextMaps;
    setMindMapsByParaId(nextMaps);
    onMindMapsChange?.(paperDoc.paperId, nextMaps);
    setGeneratingMindMapParaId(null);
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

      {/* Incremental Translation Live Reading / Breakpoint Resume Banner */}
      {inProgressTranslation &&
        (() => {
          const doneCount = inProgressTranslation.outcomes.filter(
            (o) =>
              o.status === 'completed' || o.status === 'degraded' || o.status === 'failed'
          ).length;
          const totalCount = inProgressTranslation.chunks.length;
          if (doneCount >= totalCount) return null;
          return (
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
                        ● SSE 实时译文流（{translationProgress.streamingHeadingZh || translationProgress.currentSectionLabel}）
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
          );
        })()}

      {paperDoc.generationMeta?.degraded && (
        <div className="space-y-2.5">
          <DiagnosticAlert
            variant="degraded"
            title="本文档存在部分章节降级翻译或保留原文（Gemini 未全量完成）"
            message={
              paperDoc.chunkStatusSummary
                ? `${paperDoc.generationMeta.reason || '部分章节未能完成实时翻译'}（已完成 ${paperDoc.chunkStatusSummary.geminiChunks} / ${paperDoc.chunkStatusSummary.totalChunks} 节，降级 ${paperDoc.chunkStatusSummary.degradedChunks + paperDoc.chunkStatusSummary.failedChunks} 节）`
                : paperDoc.generationMeta.reason || '部分章节已降级保留真实英文原文，可点击右侧重试。'
            }
            meta={paperDoc.generationMeta}
            retryLabel="重试全部降级章节"
            isRetrying={retryingChunkIndices.length > 0}
            onRetry={onRetryDegradedSections ? () => onRetryDegradedSections() : undefined}
          />
          {(() => {
            const degradedSecs = (paperDoc.sections || [])
              .map((s, idx) => ({ sec: s, idx }))
              .filter(({ sec }) => Boolean(sec.generationMeta?.degraded));
            if (degradedSecs.length === 0) return null;
            return (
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
            );
          })()}
        </div>
      )}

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
