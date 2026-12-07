import { useState } from 'react';
import type {
  ChapterScopeItem,
  DynamicFeedbackEvent,
  KnowledgeAnalysisReport,
  KnowledgeLevel,
  KnowledgeNode,
  PersistedWorkspaceState,
  ReadingMaterial,
} from '../types/physics';
import { applyDynamicKnowledgeFeedback } from '../utils/knowledgeEngine';
import { rebuildMaterialFromChapterBreakdown } from '../utils/scopeParser';
import { getMaterialCanonicalKey } from '../utils/workspacePersistence';
import { apiFetch } from '../utils/quotaTracker';

interface UseKnowledgeWorkspaceParams {
  initialState: PersistedWorkspaceState | null;
  setFeedbackHistory: React.Dispatch<React.SetStateAction<DynamicFeedbackEvent[]>>;
  showToast: (msg: string) => void;
}

/** Manages Stage 1 reading materials, K1–K4 knowledge nodes, synthesis report, and feedback mutations. */
export function useKnowledgeWorkspace({
  initialState,
  setFeedbackHistory,
  showToast,
}: UseKnowledgeWorkspaceParams) {
  const [materials, setMaterials] = useState<ReadingMaterial[]>(
    initialState?.materials ?? []
  );
  const [knowledgeNodes, setKnowledgeNodes] = useState<KnowledgeNode[]>(
    initialState?.knowledgeNodes ?? []
  );
  const [report, setReport] = useState<KnowledgeAnalysisReport | null>(
    initialState?.report ?? null
  );
  const [isGeneratingReport, setIsGeneratingReport] = useState<boolean>(false);
  const [reportError, setReportError] = useState<string | null>(null);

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

  return {
    materials,
    setMaterials,
    knowledgeNodes,
    setKnowledgeNodes,
    report,
    setReport,
    isGeneratingReport,
    reportError,
    handleAddMaterial,
    handleUpdateMaterialBreakdown,
    handleRemoveMaterial,
    handleAddCustomNode,
    handleRemoveNode,
    handleUpdateNodeLevel,
    handleGenerateReport,
    handleDynamicFeedback,
  };
}
