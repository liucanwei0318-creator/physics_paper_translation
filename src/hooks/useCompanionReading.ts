import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnnotationDetailLevel,
  DerivationMindMapTree,
  KnowledgeNode,
  PaperChatTurn,
  PrecisionAnnotation,
  ReadingMaterial,
  TranslatedPaperDocument,
  TranslatedParagraph,
} from '../types/physics';
import {
  countUserQuestionsByParagraph,
  createWelcomeChatTurn,
  filterChatTurnsByParagraph,
  getChatTurnsForPaper,
} from '../utils/workspacePersistence';
import { buildDeterministicDerivationMindMap } from '../utils/derivationMindMap';
import { apiFetch } from '../utils/quotaTracker';
import type { FlattenedParagraphLocation } from '../components/translation/CompanionChatPanel';

interface UseCompanionReadingParams {
  paperDoc: TranslatedPaperDocument;
  flatLocations: FlattenedParagraphLocation[];
  activeParagraphId: string;
  setActiveParagraphId: React.Dispatch<React.SetStateAction<string>>;
  focusedAnnotation: PrecisionAnnotation | null;
  selectedTextSnippet: string;
  activeLocationObj: FlattenedParagraphLocation | null;
  activeLocationBadge: string;
  onlyCurrentParagraphChat: boolean;
  setOnlyCurrentParagraphChat: React.Dispatch<React.SetStateAction<boolean>>;
  knowledgeNodes: KnowledgeNode[];
  materials: ReadingMaterial[];
  annotationDetailLevel: AnnotationDetailLevel;
  persistedChatTurns?: PaperChatTurn[];
  onChatTurnsChange?: (paperId: string, turns: PaperChatTurn[]) => void;
  persistedMindMaps?: Record<string, DerivationMindMapTree>;
  onMindMapsChange?: (paperId: string, mindMaps: Record<string, DerivationMindMapTree>) => void;
  onAppendAnnotation?: (paragraphId: string, newAnnotation: PrecisionAnnotation) => void;
}

/**
 * Manages AI companion chat threads, persistence, paragraph Q&A filtering,
 * and mathematical derivation mind-map generation inside Stage 3.
 */
export function useCompanionReading({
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
}: UseCompanionReadingParams) {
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

  const [mindMapsByParaId, setMindMapsByParaId] = useState<
    Record<string, DerivationMindMapTree>
  >(() => persistedMindMaps ?? {});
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
  }, [paperDoc, persistedChatTurns, persistedMindMaps, setOnlyCurrentParagraphChat]);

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

  const handleClearPaperChatHistory = () => {
    const fresh = [createWelcomeChatTurn(paperDoc, activeParagraphId)];
    chatTurnsRef.current = fresh;
    setChatTurns(fresh);
    setOnlyCurrentParagraphChat(false);
    onChatTurnsChange?.(paperDoc.paperId, fresh);
  };

  const handleSendChatMessage = async (
    customPrompt?: string,
    overrideContext?: {
      paraId?: string;
      ann?: PrecisionAnnotation | null;
      selectedSentence?: string;
    }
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
    let fallbackReason =
      'Gemini 实时推导导图生成失败，已显示基于原文公式构建的本地结构骨架。';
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

  return {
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
  };
}
