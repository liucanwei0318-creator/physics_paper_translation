/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import {
  ReadingMaterial,
  KnowledgeNode,
  KnowledgeAnalysisReport,
  PaperPreAnalysis,
  TranslatedPaperDocument,
  DynamicFeedbackEvent,
  KnowledgeLevel,
  ChapterScopeItem,
  PrecisionAnnotation,
  ActiveWorkspaceTab,
  PaperChatTurn,
  PersistedWorkspaceState,
  DerivationMindMapTree,
  AnnotationDetailLevel,
  InProgressTranslationSnapshot,
  ArchivedPaperEntry,
  SelectableGeminiModel,
  ModelRoutingMode,
  GeminiAccountTier,
  GeminiUsageLogEntry,
} from './types/physics';
import {
  applyDynamicKnowledgeFeedback,
  exportAcademicMarkdown,
} from './utils/knowledgeEngine';
import { rebuildMaterialFromChapterBreakdown } from './utils/scopeParser';
import {
  normalizeTranslatedPaperDocument,
  normalizePrecisionAnnotation,
} from './utils/paperChunker';
import {
  DEFAULT_ANNOTATION_DETAIL_LEVEL,
  DEFAULT_MANUSCRIPT_WIDTH_PERCENT,
} from './utils/annotationSettings';
import {
  DEFAULT_PREFERRED_GEMINI_MODEL,
  DEFAULT_MODEL_ROUTING_MODE,
  DEFAULT_GEMINI_ACCOUNT_TIER,
  DEFAULT_DAILY_TOKEN_BUDGET,
  GEMINI_MODEL_PROFILES,
  computeOfficialModelQuotas,
  apiFetch,
  setActiveGeminiModelConfig,
  loadStoredUsageLedger,
  clearStoredUsageLedger,
  subscribeToUsageLedger,
} from './utils/quotaTracker';
import {
  loadSavedWorkspace,
  saveWorkspaceStateDetailed,
  clearSavedWorkspace,
  upsertPaperChatTurns,
  removeArchivedPaper,
  getMaterialCanonicalKey,
} from './utils/workspacePersistence';
import {
  isIndexedDbAvailable,
  loadArchivedPapersFromIdb,
  saveArchivedPapersToIdb,
  clearArchivedPapersFromIdb,
} from './utils/archiveIdbStorage';
import { normalizeWorkspaceSettings } from './utils/annotationSettings';
import { useChunkedTranslation } from './hooks/useChunkedTranslation';
import { useCloudAccountSync } from './hooks/useCloudAccountSync';
import { KnowledgeStageView } from './components/KnowledgeStageView';
import { PreAnalysisStageView } from './components/PreAnalysisStageView';
import { TranslationDocumentView } from './components/TranslationDocumentView';
import { TerminologyAndVerificationView } from './components/TerminologyAndVerificationView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { WorkspaceHeader } from './components/layout/WorkspaceHeader';
import { EmptyStageGateCard } from './components/layout/EmptyStageGateCard';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyWithRetry<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  retries = 2
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await loader();
      } catch (err) {
        lastError = err;
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }
    throw lastError;
  });
}

const PaperHistoryModal = lazyWithRetry(() =>
  import('./components/PaperHistoryModal').then((m) => ({ default: m.PaperHistoryModal }))
);
const QuotaAndModelModal = lazyWithRetry(() =>
  import('./components/QuotaAndModelModal').then((m) => ({ default: m.QuotaAndModelModal }))
);
const AcademicExportModal = lazyWithRetry(() =>
  import('./components/AcademicExportModal').then((m) => ({ default: m.AcademicExportModal }))
);
const AccountAuthModal = lazyWithRetry(() =>
  import('./components/AccountAuthModal').then((m) => ({ default: m.AccountAuthModal }))
);

export type { PersistedWorkspaceState };

export default function App() {
  const saved = React.useMemo(() => loadSavedWorkspace(), []);

  const [activeTab, setActiveTab] = useState<ActiveWorkspaceTab>(
    saved?.activeTab ?? 'knowledge'
  );

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeTab]);

  // Stage 1 State
  const [materials, setMaterials] = useState<ReadingMaterial[]>(saved?.materials ?? []);
  const [knowledgeNodes, setKnowledgeNodes] = useState<KnowledgeNode[]>(
    saved?.knowledgeNodes ?? []
  );
  const [report, setReport] = useState<KnowledgeAnalysisReport | null>(saved?.report ?? null);
  const [isGeneratingReport, setIsGeneratingReport] = useState<boolean>(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Stage 2 State
  const [paperTitleEn, setPaperTitleEn] = useState<string>(saved?.paperTitleEn ?? '');
  const [paperAuthors, setPaperAuthors] = useState<string>(saved?.paperAuthors ?? '');
  const [paperArxivId, setPaperArxivId] = useState<string>(saved?.paperArxivId ?? '');
  const [paperRawText, setPaperRawText] = useState<string>(saved?.paperRawText ?? '');
  const [currentPreAnalysis, setCurrentPreAnalysis] = useState<PaperPreAnalysis | null>(
    saved?.currentPreAnalysis ?? null
  );
  const [isPreAnalysisConfirmed, setIsPreAnalysisConfirmed] = useState<boolean>(
    saved?.isPreAnalysisConfirmed ?? false
  );

  // Stage 3 & 4 State
  const [currentDocument, setCurrentDocument] = useState<TranslatedPaperDocument | null>(
    saved?.currentDocument ?? null
  );

  // Stage 6 State
  const [feedbackHistory, setFeedbackHistory] = useState<DynamicFeedbackEvent[]>(
    saved?.feedbackHistory ?? []
  );
  const [paperChatHistory, setPaperChatHistory] = useState<Record<string, PaperChatTurn[]>>(
    saved?.paperChatHistory ?? {}
  );
  const [activeParagraphByPaperId, setActiveParagraphByPaperId] = useState<
    Record<string, string>
  >(saved?.activeParagraphByPaperId ?? {});
  const [derivationMindMapsByPaperId, setDerivationMindMapsByPaperId] = useState<
    Record<string, Record<string, DerivationMindMapTree>>
  >(saved?.derivationMindMapsByPaperId ?? {});
  const [annotationDetailLevel, setAnnotationDetailLevel] = useState<AnnotationDetailLevel>(
    saved?.settings?.annotationDetailLevel ?? DEFAULT_ANNOTATION_DETAIL_LEVEL
  );
  const [manuscriptWidthPercent, setManuscriptWidthPercent] = useState<number>(
    saved?.settings?.manuscriptWidthPercent ?? DEFAULT_MANUSCRIPT_WIDTH_PERCENT
  );
  const [preferredGeminiModel, setPreferredGeminiModel] = useState<SelectableGeminiModel>(
    saved?.settings?.preferredGeminiModel ?? DEFAULT_PREFERRED_GEMINI_MODEL
  );
  const [modelRoutingMode, setModelRoutingMode] = useState<ModelRoutingMode>(
    saved?.settings?.modelRoutingMode ?? DEFAULT_MODEL_ROUTING_MODE
  );
  const [geminiAccountTier, setGeminiAccountTier] = useState<GeminiAccountTier>(
    saved?.settings?.geminiAccountTier ?? DEFAULT_GEMINI_ACCOUNT_TIER
  );
  const [dailyTokenBudget, setDailyTokenBudget] = useState<number>(
    saved?.settings?.dailyTokenBudget ?? DEFAULT_DAILY_TOKEN_BUDGET
  );
  const [usageEntries, setUsageEntries] = useState<GeminiUsageLogEntry[]>(() =>
    loadStoredUsageLedger()
  );
  const [quotaModalOpen, setQuotaModalOpen] = useState<boolean>(false);

  // Upfront API Key health onboarding state
  const [healthChecked, setHealthChecked] = useState<boolean>(false);
  const [hasEffectiveGeminiKey, setHasEffectiveGeminiKey] = useState<boolean>(true);
  const [keyBannerDismissed, setKeyBannerDismissed] = useState<boolean>(false);

  const refreshHealthStatus = useCallback(async () => {
    try {
      const resp = await apiFetch('/api/health');
      if (resp.ok) {
        const data = (await resp.json()) as { hasGeminiKey?: boolean };
        setHasEffectiveGeminiKey(Boolean(data.hasGeminiKey));
        setHealthChecked(true);
      }
    } catch {
      // Ignore transient network check errors
    }
  }, []);

  useEffect(() => {
    void refreshHealthStatus();
  }, [refreshHealthStatus]);

  useEffect(() => {
    setActiveGeminiModelConfig(preferredGeminiModel, modelRoutingMode);
  }, [preferredGeminiModel, modelRoutingMode]);

  useEffect(() => {
    return subscribeToUsageLedger((entries) => {
      setUsageEntries(entries);
    });
  }, []);

  const activeOfficialQuota = React.useMemo(() => {
    const list = computeOfficialModelQuotas(usageEntries, geminiAccountTier);
    return list.find((q) => q.model === preferredGeminiModel) ?? list[0];
  }, [usageEntries, geminiAccountTier, preferredGeminiModel]);

  const [inProgressTranslation, setInProgressTranslation] =
    useState<InProgressTranslationSnapshot | null>(saved?.inProgressTranslation ?? null);
  const [savedPapersArchive, setSavedPapersArchive] = useState<ArchivedPaperEntry[]>(
    saved?.savedPapersArchive ?? []
  );
  const [historyModalOpen, setHistoryModalOpen] = useState<boolean>(false);
  const [accountModalOpen, setAccountModalOpen] = useState<boolean>(false);
  const [toastBanner, setToastBanner] = useState<string | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idbReadyRef = useRef<boolean>(false);
  const quotaToastShownRef = useRef<boolean>(false);
  const recordDeletedPaperRef = useRef<(paperId: string) => void>(() => {});

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastBanner(msg);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastBanner((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 5500);
  }, []);

  // Hydrate / migrate large paper archive via IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    if (!isIndexedDbAvailable()) return;

    (async () => {
      const idbEntries = await loadArchivedPapersFromIdb();
      if (cancelled) return;
      if (idbEntries && idbEntries.length > 0) {
        idbReadyRef.current = true;
        setSavedPapersArchive((prev) => {
          const seen = new Set(idbEntries.map((e) => e.paperId));
          const merged = [...idbEntries, ...prev.filter((e) => !seen.has(e.paperId))];
          return merged.slice(0, 15);
        });
      } else {
        const legacyArchive = saved?.savedPapersArchive ?? [];
        if (legacyArchive.length > 0) {
          const ok = await saveArchivedPapersToIdb(legacyArchive);
          if (!cancelled && ok) {
            idbReadyRef.current = true;
          }
        } else {
          idbReadyRef.current = true;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [saved]);

  // Persist archive to IndexedDB whenever savedPapersArchive changes
  useEffect(() => {
    if (!isIndexedDbAvailable()) return;
    void saveArchivedPapersToIdb(savedPapersArchive).then((ok) => {
      if (ok) {
        idbReadyRef.current = true;
      }
    });
  }, [savedPapersArchive]);

  const stateToSaveRef = useRef<PersistedWorkspaceState | null>(null);

  const currentWorkspaceState = React.useMemo<PersistedWorkspaceState>(
    () => ({
      materials,
      knowledgeNodes,
      report,
      currentPreAnalysis,
      currentDocument,
      paperTitleEn,
      paperAuthors,
      paperArxivId,
      paperRawText,
      isPreAnalysisConfirmed,
      feedbackHistory,
      paperChatHistory,
      activeParagraphByPaperId,
      activeTab,
      derivationMindMapsByPaperId,
      settings: {
        annotationDetailLevel,
        manuscriptWidthPercent,
        preferredGeminiModel,
        modelRoutingMode,
        geminiAccountTier,
        dailyTokenBudget,
      },
      inProgressTranslation,
      savedPapersArchive,
    }),
    [
      materials,
      knowledgeNodes,
      report,
      currentPreAnalysis,
      currentDocument,
      paperTitleEn,
      paperAuthors,
      paperArxivId,
      paperRawText,
      isPreAnalysisConfirmed,
      feedbackHistory,
      paperChatHistory,
      activeParagraphByPaperId,
      activeTab,
      derivationMindMapsByPaperId,
      annotationDetailLevel,
      manuscriptWidthPercent,
      preferredGeminiModel,
      modelRoutingMode,
      geminiAccountTier,
      dailyTokenBudget,
      inProgressTranslation,
      savedPapersArchive,
    ]
  );

  stateToSaveRef.current = currentWorkspaceState;

  const flushWorkspacePersistence = useCallback(() => {
    if (!stateToSaveRef.current) return;
    const res = saveWorkspaceStateDetailed(stateToSaveRef.current, {
      omitArchiveBody: idbReadyRef.current,
    });
    if (res.quotaExceeded && !quotaToastShownRef.current) {
      quotaToastShownRef.current = true;
      showToast(
        '提示：浏览器本地存储空间接近上限，历史论文归档已自动转存至大容量 IndexedDB。'
      );
    }
  }, [showToast]);

  // Debounce workspace persistence (500ms) to avoid blocking keystrokes on long papers
  useEffect(() => {
    const timer = window.setTimeout(() => {
      flushWorkspacePersistence();
    }, 500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [currentWorkspaceState, flushWorkspacePersistence]);

  // Flush synchronously before page unload/hide so no edits are lost
  useEffect(() => {
    const handleFlush = () => flushWorkspacePersistence();
    window.addEventListener('pagehide', handleFlush);
    window.addEventListener('beforeunload', handleFlush);
    return () => {
      window.removeEventListener('pagehide', handleFlush);
      window.removeEventListener('beforeunload', handleFlush);
    };
  }, [flushWorkspacePersistence]);

  const {
    isTranslatingFull,
    translationProgress,
    translationError,
    retryingChunkIndices,
    handleConfirmAndTranslate,
    handleResumeIncompleteTranslation,
    handleRetryDegradedSections,
  } = useChunkedTranslation({
    materials,
    knowledgeNodes,
    paperTitleEn,
    paperAuthors,
    paperArxivId,
    paperRawText,
    currentPreAnalysis,
    currentDocument,
    inProgressTranslation,
    annotationDetailLevel,
    setIsPreAnalysisConfirmed,
    setCurrentPreAnalysis,
    setCurrentDocument,
    setInProgressTranslation,
    setSavedPapersArchive,
    setActiveTab,
    showToast,
  });

  const handleClearAllWorkspace = () => {
    setMaterials([]);
    setKnowledgeNodes([]);
    setReport(null);
    setPaperTitleEn('');
    setPaperAuthors('');
    setPaperArxivId('');
    setPaperRawText('');
    setCurrentPreAnalysis(null);
    setCurrentDocument(null);
    setIsPreAnalysisConfirmed(false);
    setFeedbackHistory([]);
    setPaperChatHistory({});
    setActiveParagraphByPaperId({});
    setDerivationMindMapsByPaperId({});
    setInProgressTranslation(null);
    setSavedPapersArchive([]);
    setAnnotationDetailLevel(DEFAULT_ANNOTATION_DETAIL_LEVEL);
    setActiveTab('knowledge');
    clearSavedWorkspace();
    void clearArchivedPapersFromIdb();
    showToast('已清空重置全部工作区数据，您可以从零开始录入新的阅读书目与待译论文。');
  };

  const handleAutoRepairWorkspaceState = () => {
    setCurrentDocument((prev) => normalizeTranslatedPaperDocument(prev));
    setSavedPapersArchive((prev) =>
      (prev || [])
        .map((entry) => {
          const normDoc = normalizeTranslatedPaperDocument(entry.document);
          return normDoc ? { ...entry, document: normDoc } : null;
        })
        .filter((e): e is ArchivedPaperEntry => e !== null)
    );
    showToast('已完成文稿数据结构自动修复与缺省数组补齐，您可以继续正常阅读。');
  };

  const handleAddMaterial = (newMat: ReadingMaterial, newNodes: KnowledgeNode[]) => {
    const incomingKey = getMaterialCanonicalKey(newMat);
    const existingDuplicateIds = materials
      .filter((m) => getMaterialCanonicalKey(m) === incomingKey)
      .map((m) => m.id);

    setMaterials((prev) => [
      newMat,
      ...prev.filter((m) => getMaterialCanonicalKey(m) !== incomingKey),
    ]);
    setKnowledgeNodes((prev) => [
      ...newNodes,
      ...prev.filter(
        (n) => !n.sourceMaterialIds.some((sid) => existingDuplicateIds.includes(sid))
      ),
    ]);
    showToast(
      existingDuplicateIds.length > 0
        ? `已更新已有教材《${newMat.title}》的阅读范围（${newMat.readScope}），合并更新 ${newNodes.length} 个知识分级节点。`
        : `已通过联网检索核验并录入《${newMat.title}》（实际阅读范围：${newMat.readScope}），拆解出 ${newNodes.length} 个知识分级节点。`
    );
  };

  const handleUpdateMaterialBreakdown = (
    materialId: string,
    newBreakdown: ChapterScopeItem[]
  ) => {
    const targetMat = materials.find((m) => m.id === materialId);
    if (!targetMat) return;
    const { updatedMaterial, rebuiltNodesForMaterial } =
      rebuildMaterialFromChapterBreakdown(targetMat, newBreakdown);
    setMaterials((prev) =>
      prev.map((m) => (m.id === materialId ? updatedMaterial : m))
    );
    setKnowledgeNodes((prev) => [
      ...rebuiltNodesForMaterial,
      ...prev.filter((n) => !n.sourceMaterialIds.includes(materialId)),
    ]);
    showToast(
      `已更新《${targetMat.title}》的章节级阅读范围映射：${updatedMaterial.parsedScopeSummary}`
    );
  };

  const handleRemoveMaterial = (id: string) => {
    const target = materials.find((m) => m.id === id);
    setMaterials((prev) => prev.filter((m) => m.id !== id));
    setKnowledgeNodes((prev) => prev.filter((n) => !n.sourceMaterialIds.includes(id)));
    if (target) {
      showToast(`已从个人知识背景库移除《${target.title}》及其关联节点。`);
    }
  };

  const handleAddCustomNode = (node: KnowledgeNode) => {
    setKnowledgeNodes((prev) => [node, ...prev]);
    showToast(`已手动添加知识节点「${node.conceptNameZh} (${node.level})」。`);
  };

  const handleRemoveNode = (nodeId: string) => {
    setKnowledgeNodes((prev) => prev.filter((n) => n.id !== nodeId));
  };

  const handleUpdateNodeLevel = (
    nodeId: string,
    newLevel: KnowledgeLevel,
    reason: string
  ) => {
    const targetNode = knowledgeNodes.find((n) => n.id === nodeId);
    if (!targetNode) return;

    const prevLevel = targetNode.level;
    setKnowledgeNodes((prev) =>
      prev.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              level: newLevel,
              epistemicStatus: newLevel === 'K1' ? '已学习知识' : n.epistemicStatus,
              lastUpdatedReason: reason,
            }
          : n
      )
    );

    const fbEvent: DynamicFeedbackEvent = {
      id: `fb-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      conceptZh: targetNode.conceptNameZh,
      conceptEn: targetNode.conceptNameEn,
      previousLevel: prevLevel,
      newLevel,
      feedbackType: newLevel === 'K1' ? 'mastered' : 'prerequisite_gap',
      reason,
      effectOnDocument:
        newLevel === 'K1'
          ? `已将「${targetNode.conceptNameZh}」设为 K1 基础知识，正文中对应基础批注将自动省去。`
          : `已将「${targetNode.conceptNameZh}」设为 ${newLevel}，正文中对应深度批注将强制展开。`,
    };
    setFeedbackHistory((prev) => [fbEvent, ...prev]);
    showToast(fbEvent.effectOnDocument);
  };

  const handleGenerateReport = async () => {
    if (materials.length === 0) {
      showToast('请先在左侧录入至少一部您已阅读过的教材或论文。');
      return;
    }
    setReportError(null);
    setIsGeneratingReport(true);
    try {
      const resp = await apiFetch('/api/generate-knowledge-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materials, knowledgeNodes }),
      });
      const data = await resp.json();
      if (resp.ok && data.report) {
        setReport(data.report);
        if (data.report.generationMeta?.degraded) {
          showToast(
            `▲ 《个人知识背景分析报告》已生成（部分降级：${data.report.generationMeta.reason || 'Gemini 响应异常'}）`
          );
        } else {
          showToast('《个人知识背景分析报告》已生成！您现在可以进入第二步导入待译英文论文。');
        }
      } else {
        const errMsg = data.error || '生成《个人知识背景分析报告》时出现异常。';
        setReportError(errMsg);
        showToast(errMsg);
      }
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : '生成《个人知识背景分析报告》请求失败，请稍后重试。';
      setReportError(errMsg);
      showToast(errMsg);
    } finally {
      setIsGeneratingReport(false);
    }
  };

  const handleDynamicFeedback = (
    conceptZh: string,
    conceptEn: string,
    action: 'mark_mastered' | 'mark_unfamiliar' | 'request_deep_derivation',
    userNote?: string
  ) => {
    const { updatedNodes, feedbackEvent } = applyDynamicKnowledgeFeedback(
      knowledgeNodes,
      conceptZh,
      conceptEn,
      action,
      userNote
    );
    setKnowledgeNodes(updatedNodes);
    setFeedbackHistory((prev) => [feedbackEvent, ...prev]);
    showToast(feedbackEvent.effectOnDocument);
  };

  const handleAppendAnnotationToParagraph = (
    paragraphId: string,
    newAnnotation: PrecisionAnnotation
  ) => {
    const safeNewAnn = normalizePrecisionAnnotation(newAnnotation, `ann-${paragraphId}-99`);
    setCurrentDocument((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sections: (prev.sections || []).map((sec) => ({
          ...sec,
          paragraphs: (sec.paragraphs || []).map((p) =>
            p.id === paragraphId
              ? {
                  ...p,
                  annotations: [...(p.annotations || []), safeNewAnn],
                }
              : p
          ),
        })),
      };
    });
    showToast(
      `已将 Gemini 伴读导师针对「${safeNewAnn.targetConceptZh}」的补充推导直接加入正文段落批注中！`
    );
  };

  const handlePreAnalysisGenerated = (preAnalysis: PaperPreAnalysis) => {
    setCurrentPreAnalysis(preAnalysis);
    setIsPreAnalysisConfirmed(false);
    showToast('论文预分析与逐章知识缺口诊断已完成！请核对预分析方案后点击确认开始全文深度翻译。');
  };

  const handleSelectArchivedPaper = (entry: ArchivedPaperEntry) => {
    const normalizedDoc = normalizeTranslatedPaperDocument(entry.document);
    if (!normalizedDoc) return;
    setPaperTitleEn(entry.titleEn);
    setPaperAuthors(entry.authors);
    setPaperArxivId(entry.arxivIdOrDoi);
    if (entry.paperRawText) {
      setPaperRawText(entry.paperRawText);
    }
    if (entry.preAnalysis) {
      setCurrentPreAnalysis(entry.preAnalysis);
      setIsPreAnalysisConfirmed(true);
    }
    setCurrentDocument(normalizedDoc);
    setActiveTab('translation');
    showToast(`已从历史论文库加载《${entry.titleZh}》（已译 ${entry.completedChunks}/${entry.totalChunks} 节）。`);
  };

  const handleDeleteArchivedPaper = (paperId: string) => {
    const target = savedPapersArchive.find((p) => p.paperId === paperId);
    setSavedPapersArchive((prev) => removeArchivedPaper(prev, paperId));
    recordDeletedPaperRef.current(paperId);
    if (target) {
      showToast(`已从历史论文库中移除《${target.titleZh}》。`);
    }
  };

  const handleExportArchivedPaperMarkdown = (entry: ArchivedPaperEntry) => {
    const md = exportAcademicMarkdown(
      entry.document,
      knowledgeNodes,
      report,
      entry.preAnalysis,
      false
    );
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${entry.titleZh || '理论物理论文中文批注文稿'}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`已导出《${entry.titleZh}》的 Markdown + LaTeX 学术批注文稿。`);
  };

  const handleApplySyncedWorkspace = useCallback(
    (
      nextState: PersistedWorkspaceState,
      sourceLabel: string,
      options?: { silent?: boolean }
    ) => {
      setMaterials(nextState.materials || []);
      setKnowledgeNodes(nextState.knowledgeNodes || []);
      setReport(nextState.report ?? null);
      setCurrentPreAnalysis(nextState.currentPreAnalysis ?? null);
      setCurrentDocument(nextState.currentDocument ?? null);
      setPaperTitleEn(nextState.paperTitleEn || '');
      setPaperAuthors(nextState.paperAuthors || '');
      setPaperArxivId(nextState.paperArxivId || '');
      setPaperRawText(nextState.paperRawText || '');
      setIsPreAnalysisConfirmed(Boolean(nextState.isPreAnalysisConfirmed));
      setFeedbackHistory(nextState.feedbackHistory || []);
      setPaperChatHistory(nextState.paperChatHistory || {});
      setActiveParagraphByPaperId(nextState.activeParagraphByPaperId || {});
      setDerivationMindMapsByPaperId(nextState.derivationMindMapsByPaperId || {});
      setInProgressTranslation(nextState.inProgressTranslation ?? null);
      const nextArchive = nextState.savedPapersArchive || [];
      setSavedPapersArchive(nextArchive);
      if (isIndexedDbAvailable()) {
        void saveArchivedPapersToIdb(nextArchive);
      }
      if (nextState.settings) {
        const normalizedSettings = normalizeWorkspaceSettings(nextState.settings);
        setAnnotationDetailLevel(normalizedSettings.annotationDetailLevel);
        if (normalizedSettings.manuscriptWidthPercent !== undefined) {
          setManuscriptWidthPercent(normalizedSettings.manuscriptWidthPercent);
        }
        if (normalizedSettings.preferredGeminiModel) {
          setPreferredGeminiModel(normalizedSettings.preferredGeminiModel);
        }
        if (normalizedSettings.modelRoutingMode) {
          setModelRoutingMode(normalizedSettings.modelRoutingMode);
        }
        if (normalizedSettings.geminiAccountTier) {
          setGeminiAccountTier(normalizedSettings.geminiAccountTier);
        }
        if (normalizedSettings.dailyTokenBudget) {
          setDailyTokenBudget(normalizedSettings.dailyTokenBudget);
        }
      }
      if (!options?.silent && nextState.activeTab) {
        setActiveTab(nextState.activeTab);
      }
      if (!options?.silent) {
        showToast(
          `● 已通过「${sourceLabel}」同步恢复工作区（${nextState.materials.length} 部教材、${nextArchive.length} 篇历史论文）。`
        );
      }
    },
    [showToast]
  );

  const {
    authUser,
    persistenceMode: cloudPersistenceMode,
    cloudSyncState,
    lastCloudSyncAt,
    cloudSyncError,
    handleAuthenticated,
    handleLogout,
    syncNow,
    recordDeletedPaperId,
  } = useCloudAccountSync({
    currentWorkspaceState,
    isTranslatingFull,
    onApplyCloudWorkspace: handleApplySyncedWorkspace,
    showToast,
  });

  recordDeletedPaperRef.current = recordDeletedPaperId;

  const exportedMarkdownText = React.useMemo(
    () =>
      exportAcademicMarkdown(
        currentDocument,
        knowledgeNodes,
        report,
        currentPreAnalysis,
        false
      ),
    [currentDocument, knowledgeNodes, report, currentPreAnalysis]
  );

  const handleDownloadMarkdownFile = () => {
    const blob = new Blob([exportedMarkdownText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentDocument?.titleZh || currentPreAnalysis?.titleZh || '理论物理论文中文批注文稿'}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <ErrorBoundary
      fallbackTitle="PhysicaAnnotate 工作台捕获到意外渲染异常"
      onAutoRepairAndReset={handleAutoRepairWorkspaceState}
      onExportBackup={handleDownloadMarkdownFile}
    >
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900 overflow-x-clip">
        <WorkspaceHeader
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          preferredGeminiModel={preferredGeminiModel}
          todayRequests={activeOfficialQuota.todayRequests}
          dailyRpdLimit={activeOfficialQuota.limits.rpd}
          annotationDetailLevel={annotationDetailLevel}
          savedPapersCount={savedPapersArchive.length}
          authUser={authUser}
          cloudSyncState={cloudSyncState}
          onOpenAccountModal={() => setAccountModalOpen(true)}
          onOpenQuotaModal={() => setQuotaModalOpen(true)}
          onOpenHistoryModal={() => setHistoryModalOpen(true)}
          onOpenExportModal={() => setExportModalOpen(true)}
          showMissingKeyBanner={healthChecked && !hasEffectiveGeminiKey && !keyBannerDismissed}
          onDismissMissingKeyBanner={() => setKeyBannerDismissed(true)}
          toastBanner={toastBanner}
          onDismissToast={() => setToastBanner(null)}
        />

        {/* Main Content Container */}
        <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {activeTab === 'knowledge' && (
            <ErrorBoundary
              fallbackTitle="知识背景建模视图遇到数据格式异常"
              onAutoRepairAndReset={handleAutoRepairWorkspaceState}
              onExportBackup={handleDownloadMarkdownFile}
            >
              <KnowledgeStageView
                materials={materials}
                knowledgeNodes={knowledgeNodes}
                report={report}
                isGeneratingReport={isGeneratingReport}
                reportError={reportError}
                onAddMaterial={handleAddMaterial}
                onUpdateMaterialBreakdown={handleUpdateMaterialBreakdown}
                onRemoveMaterial={handleRemoveMaterial}
                onAddCustomNode={handleAddCustomNode}
                onRemoveNode={handleRemoveNode}
                onUpdateNodeLevel={handleUpdateNodeLevel}
                onGenerateReport={handleGenerateReport}
                onProceedToPreAnalysis={() => setActiveTab('pre_analysis')}
                onClearAllWorkspace={handleClearAllWorkspace}
              />
            </ErrorBoundary>
          )}

          {activeTab === 'pre_analysis' && (
            <ErrorBoundary
              fallbackTitle="论文预分析视图遇到数据格式异常"
              onAutoRepairAndReset={handleAutoRepairWorkspaceState}
              onExportBackup={handleDownloadMarkdownFile}
            >
              <PreAnalysisStageView
                materials={materials}
                knowledgeNodes={knowledgeNodes}
                currentPreAnalysis={currentPreAnalysis}
                paperTitleEn={paperTitleEn}
                paperAuthors={paperAuthors}
                paperArxivId={paperArxivId}
                paperRawText={paperRawText}
                onChangePaperTitle={setPaperTitleEn}
                onChangePaperAuthors={setPaperAuthors}
                onChangePaperArxivId={setPaperArxivId}
                onChangePaperRawText={setPaperRawText}
                isPreAnalysisConfirmed={isPreAnalysisConfirmed}
                isTranslatingFull={isTranslatingFull}
                translationProgress={translationProgress}
                translationError={translationError}
                onPreAnalysisGenerated={handlePreAnalysisGenerated}
                onInvalidatePreAnalysis={() => {
                  setCurrentPreAnalysis(null);
                  setIsPreAnalysisConfirmed(false);
                }}
                onConfirmAndTranslate={handleConfirmAndTranslate}
                onBackToKnowledgeStage={() => setActiveTab('knowledge')}
                annotationDetailLevel={annotationDetailLevel}
                onOpenSettings={() => setQuotaModalOpen(true)}
                inProgressTranslation={inProgressTranslation}
                onResumeIncompleteTranslation={handleResumeIncompleteTranslation}
                hasPartialTranslatedDocument={Boolean(currentDocument)}
                onSwitchToTranslationTab={() => setActiveTab('translation')}
              />
            </ErrorBoundary>
          )}

          {activeTab === 'translation' && (
            <ErrorBoundary
              fallbackTitle="深度翻译与批注文稿视图捕获到非标准模型字段"
              onAutoRepairAndReset={handleAutoRepairWorkspaceState}
              onExportBackup={handleDownloadMarkdownFile}
            >
              <div className="space-y-6">
                {!currentDocument ? (
                  <EmptyStageGateCard
                    variant="translation"
                    savedPapersCount={savedPapersArchive.length}
                    onSelectTab={setActiveTab}
                    onOpenHistoryModal={() => setHistoryModalOpen(true)}
                  />
                ) : (
                  <TranslationDocumentView
                    document={currentDocument}
                    knowledgeNodes={knowledgeNodes}
                    materials={materials}
                    persistedChatTurns={paperChatHistory[currentDocument.paperId]}
                    onChatTurnsChange={(paperId, turns) =>
                      setPaperChatHistory((prev) => upsertPaperChatTurns(prev, paperId, turns))
                    }
                    persistedActiveParagraphId={activeParagraphByPaperId[currentDocument.paperId]}
                    onActiveParagraphChange={(paperId, paragraphId) =>
                      setActiveParagraphByPaperId((prev) =>
                        prev[paperId] === paragraphId ? prev : { ...prev, [paperId]: paragraphId }
                      )
                    }
                    persistedMindMaps={derivationMindMapsByPaperId[currentDocument.paperId]}
                    onMindMapsChange={(paperId, maps) =>
                      setDerivationMindMapsByPaperId((prev) => ({ ...prev, [paperId]: maps }))
                    }
                    onDynamicFeedback={handleDynamicFeedback}
                    onAppendAnnotation={handleAppendAnnotationToParagraph}
                    onExportDocument={() => setExportModalOpen(true)}
                    annotationDetailLevel={annotationDetailLevel}
                    manuscriptWidthPercent={manuscriptWidthPercent}
                    onManuscriptWidthPercentChange={setManuscriptWidthPercent}
                    onOpenSettings={() => setQuotaModalOpen(true)}
                    onRetryDegradedSections={handleRetryDegradedSections}
                    retryingChunkIndices={retryingChunkIndices}
                    isTranslatingFull={isTranslatingFull}
                    inProgressTranslation={inProgressTranslation}
                    translationProgress={translationProgress}
                    onResumeIncompleteTranslation={handleResumeIncompleteTranslation}
                  />
                )}
              </div>
            </ErrorBoundary>
          )}

          {activeTab === 'verification' && (
            <ErrorBoundary
              fallbackTitle="术语与文献核验视图遇到数据格式异常"
              onAutoRepairAndReset={handleAutoRepairWorkspaceState}
              onExportBackup={handleDownloadMarkdownFile}
            >
              <div>
                {!currentDocument ? (
                  <EmptyStageGateCard
                    variant="verification"
                    savedPapersCount={savedPapersArchive.length}
                    onSelectTab={setActiveTab}
                  />
                ) : (
                  <TerminologyAndVerificationView
                    document={currentDocument}
                    feedbackHistory={feedbackHistory}
                    knowledgeNodes={knowledgeNodes}
                  />
                )}
              </div>
            </ErrorBoundary>
          )}
        </main>

        {/* Quiet Academic Footer */}
        <footer className="border-t border-slate-200 bg-white py-5 px-6 mt-12">
          <div className="max-w-[1380px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
            <div>
              PhysicaAnnotate · 基于个人知识背景（K1–K4 分级）的理论物理英文论文深度翻译与精准批注系统
            </div>
            <div className="flex items-center gap-4">
              <span>八阶段标准科研精读工作流</span>
              <span>·</span>
              <span>arXiv / ar5iv / CrossRef / OpenLibrary 实时联网检索</span>
            </div>
          </div>
        </footer>

        {exportModalOpen && (
          <Suspense fallback={null}>
            <AcademicExportModal
              isOpen={exportModalOpen}
              onClose={() => setExportModalOpen(false)}
              document={currentDocument}
              knowledgeNodes={knowledgeNodes}
              report={report}
              preAnalysis={currentPreAnalysis}
            />
          </Suspense>
        )}

        {historyModalOpen && (
          <Suspense fallback={null}>
            <PaperHistoryModal
              isOpen={historyModalOpen}
              onClose={() => setHistoryModalOpen(false)}
              archivedPapers={savedPapersArchive}
              activePaperId={currentDocument?.paperId}
              inProgressTranslation={inProgressTranslation}
              onSelectPaper={handleSelectArchivedPaper}
              onDeletePaper={handleDeleteArchivedPaper}
              onExportPaperMarkdown={handleExportArchivedPaperMarkdown}
              onResumeInProgressTranslation={handleResumeIncompleteTranslation}
              workspaceSnapshot={currentWorkspaceState}
              onApplyWorkspaceSnapshot={handleApplySyncedWorkspace}
              authUser={authUser}
              cloudSyncState={cloudSyncState}
              lastCloudSyncAt={lastCloudSyncAt}
              onOpenAccountModal={() => setAccountModalOpen(true)}
              onSyncAccountNow={() => void syncNow()}
            />
          </Suspense>
        )}

        {accountModalOpen && (
          <Suspense fallback={null}>
            <AccountAuthModal
              isOpen={accountModalOpen}
              onClose={() => setAccountModalOpen(false)}
              authUser={authUser}
              cloudSyncState={cloudSyncState}
              lastCloudSyncAt={lastCloudSyncAt}
              cloudSyncError={cloudSyncError}
              persistenceMode={cloudPersistenceMode}
              archivedPapersCount={savedPapersArchive.length}
              materialsCount={materials.length}
              onAuthenticated={handleAuthenticated}
              onLogout={handleLogout}
              onSyncNow={syncNow}
              onOpenHistoryModal={() => setHistoryModalOpen(true)}
            />
          </Suspense>
        )}

        {quotaModalOpen && (
          <Suspense fallback={null}>
            <QuotaAndModelModal
              isOpen={quotaModalOpen}
              onClose={() => {
                setQuotaModalOpen(false);
                void refreshHealthStatus();
              }}
              activeWorkspaceTab={activeTab}
              preferredModel={preferredGeminiModel}
              onChangePreferredModel={(nextModel) => {
                setPreferredGeminiModel(nextModel);
                showToast(
                  `● 已切换首选计算模型为 ${GEMINI_MODEL_PROFILES[nextModel].titleZh}`
                );
              }}
              routingMode={modelRoutingMode}
              onChangeRoutingMode={(nextMode) => {
                setModelRoutingMode(nextMode);
                showToast(
                  nextMode === 'strict'
                    ? `● 已开启「严格锁定模型」：仅调用 ${GEMINI_MODEL_PROFILES[preferredGeminiModel].shortName}`
                    : '● 已开启「智能级联容错」：优先调用所选模型，遇拥塞、超时或配额受限时自动平滑回退至备用模型'
                );
              }}
              accountTier={geminiAccountTier}
              onChangeAccountTier={(nextTier) => {
                setGeminiAccountTier(nextTier);
                showToast(
                  nextTier === 'tier1'
                    ? '● 已切换官方配额参考标准为：付费层级 (Tier 1)'
                    : '● 已切换官方配额参考标准为：免费层级 (Free Tier)'
                );
              }}
              dailyTokenBudget={dailyTokenBudget}
              onChangeDailyTokenBudget={(nextBudget) => {
                setDailyTokenBudget(nextBudget);
                showToast(`● 已更新每日 Token 预算上限为 ${nextBudget.toLocaleString()} Tokens`);
              }}
              annotationDetailLevel={annotationDetailLevel}
              onChangeAnnotationDetailLevel={(nextLevel) => {
                setAnnotationDetailLevel(nextLevel);
              }}
              hasActivePaperForRegen={Boolean(currentPreAnalysis && paperRawText.trim())}
              isTranslatingFull={isTranslatingFull}
              onRegenerateWithNewLevel={handleConfirmAndTranslate}
              usageEntries={usageEntries}
              onClearUsageEntries={() => {
                clearStoredUsageLedger();
                showToast('已清空本地 AI 额度统计流水记录。');
              }}
              onApiKeyChanged={() => {
                void refreshHealthStatus();
              }}
              hasEffectiveServerOrCustomKey={hasEffectiveGeminiKey}
            />
          </Suspense>
        )}
      </div>
    </ErrorBoundary>
  );
}
