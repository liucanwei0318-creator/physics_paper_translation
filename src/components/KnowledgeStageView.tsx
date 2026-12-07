import React, { useState, useMemo } from 'react';
import {
  ReadingMaterial,
  KnowledgeNode,
  KnowledgeAnalysisReport,
  KnowledgeLevel,
  WebGroundingSource,
  ChapterScopeItem,
} from '../types/physics';
import { computeKnowledgeMetrics } from '../utils/knowledgeEngine';
import {
  analyzeMaterialScopeDeterministically,
  matchTextbookCatalog,
  TextbookCatalogChapter,
} from '../utils/scopeParser';
import { MixedAcademicText } from './LatexRenderer';
import {
  Search,
  Plus,
  ArrowRight,
  RefreshCw,
  ExternalLink,
  Sparkles,
  RotateCcw,
} from 'lucide-react';
import { DiagnosticAlert } from './DiagnosticAlert';
import { KnowledgeReportCard } from './knowledge/KnowledgeReportCard';
import { AddedMaterialCard } from './knowledge/AddedMaterialCard';
import { KnowledgeNodeMatrix } from './knowledge/KnowledgeNodeMatrix';
import { apiFetch } from '../utils/quotaTracker';
import { sanitizeExternalUrl } from '../utils/urlSafety';

interface MaterialPreset {
  label: string;
  title: string;
  authors: string;
  editionOrYear: string;
  readScope: string;
}

const STAGE1_TEXTBOOK_PRESETS: MaterialPreset[] = [
  {
    label: 'Peskin QFT 第1–4章',
    title: 'An Introduction to Quantum Field Theory (Peskin & Schroeder)',
    authors: 'Michael E. Peskin, Daniel V. Schroeder',
    editionOrYear: '1995 / Perseus Books',
    readScope: '第1–4章',
  },
  {
    label: 'Sakurai 量子力学 第1–3章',
    title: 'Modern Quantum Mechanics (Sakurai)',
    authors: 'J. J. Sakurai, Jim Napolitano',
    editionOrYear: '3rd Edition / 2020',
    readScope: '第1–3章',
  },
  {
    label: '喀兴林 高量 第1–4章',
    title: '高等量子力学（喀兴林）',
    authors: '喀兴林',
    editionOrYear: '第二版 / 2001',
    readScope: '第1–4章',
  },
];

interface KnowledgeStageViewProps {
  materials: ReadingMaterial[];
  knowledgeNodes: KnowledgeNode[];
  report: KnowledgeAnalysisReport | null;
  isGeneratingReport: boolean;
  reportError?: string | null;
  onAddMaterial: (mat: ReadingMaterial, newNodes: KnowledgeNode[]) => void;
  onUpdateMaterialBreakdown: (materialId: string, newBreakdown: ChapterScopeItem[]) => void;
  onRemoveMaterial: (id: string) => void;
  onAddCustomNode: (node: KnowledgeNode) => void;
  onRemoveNode: (nodeId: string) => void;
  onUpdateNodeLevel: (nodeId: string, newLevel: KnowledgeLevel, reason: string) => void;
  onGenerateReport: () => Promise<void>;
  onProceedToPreAnalysis: () => void;
  onClearAllWorkspace: () => void;
}

export const KnowledgeStageView: React.FC<KnowledgeStageViewProps> = ({
  materials,
  knowledgeNodes,
  report,
  isGeneratingReport,
  reportError,
  onAddMaterial,
  onUpdateMaterialBreakdown,
  onRemoveMaterial,
  onAddCustomNode,
  onRemoveNode,
  onUpdateNodeLevel,
  onGenerateReport,
  onProceedToPreAnalysis,
  onClearAllWorkspace,
}) => {
  // Form states for adding a reading material
  const [title, setTitle] = useState('');
  const [authors, setAuthors] = useState('');
  const [editionOrYear, setEditionOrYear] = useState('');
  const [readScope, setReadScope] = useState('');
  const [selfReportedMastered, setSelfReportedMastered] = useState('');
  const [selfReportedUnfamiliar, setSelfReportedUnfamiliar] = useState('');
  const [isAnalyzingMaterial, setIsAnalyzingMaterial] = useState(false);
  const [materialError, setMaterialError] = useState('');

  // Authentic book TOC states (fetched from internet or pasted by user for unlisted books)
  const [fetchedBookChapters, setFetchedBookChapters] = useState<TextbookCatalogChapter[]>([]);
  const [fetchedTocSourceLabel, setFetchedTocSourceLabel] = useState('');
  const [isFetchingToc, setIsFetchingToc] = useState(false);
  const [showCustomTocEditor, setShowCustomTocEditor] = useState(false);
  const [customTocText, setCustomTocText] = useState('');

  // Optional per-chapter manual overrides in the form preview before submission
  const [previewChapterOverrides, setPreviewChapterOverrides] = useState<
    Record<number, ChapterScopeItem['status']>
  >({});

  // Track which added material cards have their full chapter table expanded
  const [expandedMaterialIds, setExpandedMaterialIds] = useState<Record<string, boolean>>({});

  // Two-step confirmation for destructive workspace reset
  const [confirmingClearAll, setConfirmingClearAll] = useState(false);

  // Live internet search & verification state (integrated inside material entry card)
  const [showInlineSearch, setShowInlineSearch] = useState(false);
  const [webQuery, setWebQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'textbook' | 'paper' | 'concept'>('textbook');
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [webSearchResult, setWebSearchResult] = useState<{
    query: string;
    synthesis: string;
    sources: WebGroundingSource[];
  } | null>(null);
  const [webSearchError, setWebSearchError] = useState('');

  const metrics = computeKnowledgeMetrics(materials, knowledgeNodes);

  // Real-time preview of chapter-by-chapter scope recognition as user types in the form!
  // Strictly uses real chapters (from customTocText, fetchedBookChapters, or matchedCatalog).
  // Never invents fake 12-chapter placeholders!
  const liveScopePreview = useMemo(() => {
    if (!title.trim() && !readScope.trim()) return null;
    const matchedCatalog = matchTextbookCatalog(title.trim(), authors.trim());
    const base = analyzeMaterialScopeDeterministically({
      title: title.trim() || '当前录入教材',
      authors: authors.trim(),
      editionOrYear: editionOrYear.trim(),
      readScope: readScope.trim() || '尚未填写具体章节',
      selfReportedMastered: selfReportedMastered.trim(),
      selfReportedUnfamiliar: selfReportedUnfamiliar.trim(),
      externalChapters: fetchedBookChapters.length > 0 ? fetchedBookChapters : undefined,
      customTocText: customTocText.trim() || undefined,
    });

    const mergedBreakdown = base.chapterBreakdown.map((ch) => {
      const override = previewChapterOverrides[ch.chapterNumber];
      if (!override) return ch;
      return {
        ...ch,
        status: override,
        statusReason:
          override === 'mastered_k1'
            ? `您手动点选确认第 ${ch.chapterNumber} 章为「已读掌握 (K1)」`
            : override === 'partial_k2'
            ? `您手动点选确认第 ${ch.chapterNumber} 章为「接触过/半熟 (K2)」`
            : `您手动点选确认第 ${ch.chapterNumber} 章为「未读/陌生 (K3)」`,
      };
    });

    const tocSourceDescription = customTocText.trim()
      ? `您自定义的章节目录（共 ${mergedBreakdown.length} 章）`
      : fetchedBookChapters.length > 0
      ? fetchedTocSourceLabel || `互联网实时获取的《${title.trim()}》章节目录（共 ${mergedBreakdown.length} 章）`
      : matchedCatalog
      ? `已匹配《${matchedCatalog.canonicalTitle}》真实目录（共 ${matchedCatalog.chapters.length} 章）`
      : '';

    return {
      ...base,
      matchedCatalog,
      tocSourceDescription,
      chapterBreakdown: mergedBreakdown,
    };
  }, [
    title,
    authors,
    editionOrYear,
    readScope,
    selfReportedMastered,
    selfReportedUnfamiliar,
    fetchedBookChapters,
    fetchedTocSourceLabel,
    customTocText,
    previewChapterOverrides,
  ]);

  const handleFetchBookToc = async () => {
    if (isFetchingToc) return;
    if (!title.trim()) {
      setMaterialError('请先填写「书籍、教材或论文名称」，再点击获取该书的真实章节目录。');
      return;
    }
    setMaterialError('');
    setIsFetchingToc(true);
    try {
      const resp = await apiFetch('/api/fetch-book-toc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          authors: authors.trim(),
          editionOrYear: editionOrYear.trim(),
          customTocText: customTocText.trim() || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || '获取书籍真实章节目录失败');
      }
      if (Array.isArray(data.chapters) && data.chapters.length > 0) {
        setFetchedBookChapters(data.chapters);
        setFetchedTocSourceLabel(
          data.tocSource === 'builtin_catalog'
            ? `已匹配《${data.canonicalTitle}》标准目录（共 ${data.chapters.length} 章）`
            : data.tocSource === 'openlibrary_toc'
            ? `已从 OpenLibrary 获取《${data.canonicalTitle}》真实目录（共 ${data.chapters.length} 章）`
            : data.tocSource === 'web_gemini_toc'
            ? `已通过互联网检索提取《${data.canonicalTitle}》真实目录（共 ${data.chapters.length} 章）`
            : `已加载《${data.canonicalTitle}》章节目录（共 ${data.chapters.length} 章）`
        );
        if (data.authors && !authors.trim()) setAuthors(data.authors);
        if (data.editionOrYear && !editionOrYear.trim()) setEditionOrYear(data.editionOrYear);
      } else {
        setShowCustomTocEditor(true);
        setMaterialError(
          '公开数据库中暂未收录该书的完整章节列表。您可直接在下方「手动粘贴/自定义本书章节目录」框中粘贴目录（每行一章），或直接点击底部按钮由系统在提交时自动深度检索。'
        );
      }
    } catch (err) {
      setMaterialError(err instanceof Error ? err.message : '获取真实目录异常');
    } finally {
      setIsFetchingToc(false);
    }
  };

  const handleTogglePreviewChapter = (chNum: number, currentStatus: ChapterScopeItem['status']) => {
    const nextStatus: ChapterScopeItem['status'] =
      currentStatus === 'mastered_k1'
        ? 'partial_k2'
        : currentStatus === 'partial_k2'
        ? 'unread_k3'
        : 'mastered_k1';
    setPreviewChapterOverrides((prev) => ({
      ...prev,
      [chNum]: nextStatus,
    }));
  };

  const applyMaterialPreset = (preset: MaterialPreset) => {
    setTitle(preset.title);
    setAuthors(preset.authors);
    setEditionOrYear(preset.editionOrYear);
    setReadScope(preset.readScope);
    setFetchedBookChapters([]);
    setFetchedTocSourceLabel('');
    setCustomTocText('');
    setShowCustomTocEditor(false);
    setPreviewChapterOverrides({});
    setMaterialError('');
  };

  const handleWebSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSearchingWeb) return;
    if (!webQuery.trim()) {
      setWebSearchError('请输入您需要检索的教材名称、作者、arXiv 编号、DOI 或理论物理概念。');
      return;
    }
    setWebSearchError('');
    setIsSearchingWeb(true);
    try {
      const resp = await apiFetch('/api/web-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: webQuery.trim(), searchMode }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || '联网检索请求失败');
      }
      setWebSearchResult(data);
    } catch (err) {
      setWebSearchError(err instanceof Error ? err.message : '联网检索核验异常');
    } finally {
      setIsSearchingWeb(false);
    }
  };

  const handleUseSourceInForm = (src: WebGroundingSource) => {
    const parts = src.title.split('—');
    const cleanTitle = parts[0]?.trim() || src.title;
    const cleanAuthor = parts[1]?.replace(/\(\d{4}\)/, '').trim() || '';
    const yearMatch = src.title.match(/\((\d{4})\)/);
    setTitle(cleanTitle);
    if (cleanAuthor) setAuthors(cleanAuthor);
    if (yearMatch) setEditionOrYear(yearMatch[1]);
    setFetchedBookChapters([]);
    setFetchedTocSourceLabel('');
    setPreviewChapterOverrides({});
  };

  const handleAddMaterialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAnalyzingMaterial) return;
    if (!title.trim() || !readScope.trim()) {
      setMaterialError('请填写「书籍/论文名称」以及「实际阅读章节或范围」（系统严禁仅凭书名默认您掌握全书内容）。');
      return;
    }
    setMaterialError('');
    setIsAnalyzingMaterial(true);

    try {
      const resp = await apiFetch('/api/analyze-material', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          authors: authors.trim(),
          editionOrYear: editionOrYear.trim(),
          readScope: readScope.trim(),
          selfReportedMastered: selfReportedMastered.trim(),
          selfReportedUnfamiliar: selfReportedUnfamiliar.trim(),
          customTocText: customTocText.trim() || undefined,
          prefetchedChapters: fetchedBookChapters.length > 0 ? fetchedBookChapters : undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || '分析阅读材料失败');
      }

      const newMatId = `mat-${Date.now()}`;
      const rawBreakdown: ChapterScopeItem[] = Array.isArray(data.chapterBreakdown)
        ? data.chapterBreakdown
        : liveScopePreview?.chapterBreakdown || [];

      // Apply any manual chapter clicks the user made in the live preview
      const finalBreakdown = rawBreakdown.map((ch) => {
        const override = previewChapterOverrides[ch.chapterNumber];
        return override ? { ...ch, status: override } : ch;
      });

      const masteredChs = finalBreakdown.filter((c) => c.status === 'mastered_k1');
      const partialChs = finalBreakdown.filter((c) => c.status === 'partial_k2');
      const unreadChs = finalBreakdown.filter((c) => c.status === 'unread_k3');

      const hasManualOverrides = Object.keys(previewChapterOverrides).length > 0;

      const explicitMastered = hasManualOverrides
        ? masteredChs.flatMap((ch) =>
            ch.coreConcepts
              .slice(0, 2)
              .map((c) => `第 ${ch.chapterNumber} 章（${ch.chapterTitleZh}）：${c}`)
          )
        : Array.isArray(data.explicitMastered)
        ? data.explicitMastered
        : [];

      const inferredMastered = hasManualOverrides
        ? partialChs.map(
            (ch) => `第 ${ch.chapterNumber} 章（${ch.chapterTitleZh}）：${ch.coreConcepts.join('、')}`
          )
        : Array.isArray(data.inferredMastered)
        ? data.inferredMastered
        : [];

      const unlearnedOrSkipped = hasManualOverrides
        ? unreadChs.map(
            (ch) =>
              `未读第 ${ch.chapterNumber} 章《${ch.chapterTitleZh}》：${ch.coreConcepts
                .slice(0, 2)
                .join('、')}`
          )
        : Array.isArray(data.unlearnedOrSkipped)
        ? data.unlearnedOrSkipped
        : [];

      const newMat: ReadingMaterial = {
        id: newMatId,
        title: title.trim(),
        authors: data.authors || authors.trim() || '学术作者',
        editionOrYear: data.editionOrYear || editionOrYear.trim() || '标准版本',
        domain: data.domain || '理论物理',
        readScope: readScope.trim(),
        parsedScopeSummary:
          data.parsedScopeSummary ||
          `已精确识别：已读掌握 ${masteredChs.length} 章 (K1)，接触过 ${partialChs.length} 章 (K2)，未读 ${unreadChs.length} 章 (K3)`,
        chapterBreakdown: finalBreakdown,
        explicitMastered,
        inferredMastered,
        unlearnedOrSkipped,
        mathTools: Array.isArray(data.mathTools) ? data.mathTools : [],
        keyTheoremsAndFormulas: Array.isArray(data.keyTheoremsAndFormulas)
          ? data.keyTheoremsAndFormulas
          : [],
        depthRating:
          data.depthRating ||
          (finalBreakdown.length > 0
            ? `本书共 ${finalBreakdown.length} 章：已读掌握 ${masteredChs.length} 章 (K1)、半熟 ${partialChs.length} 章 (K2)、未读 ${unreadChs.length} 章 (K3)`
            : `已按阅读范围 (${readScope.trim()}) 精确建模`),
        supportedPhysicsProblems: Array.isArray(data.supportedPhysicsProblems)
          ? data.supportedPhysicsProblems
          : [],
        verifiedSources: Array.isArray(data.verifiedSources) ? data.verifiedSources : [],
      };

      const extractedNodes: KnowledgeNode[] = Array.isArray(data.extractedNodes)
        ? data.extractedNodes.map((n: Record<string, string>, idx: number) => ({
            id: `kn-${newMatId}-${idx}`,
            conceptNameZh: n.conceptNameZh || `${title.trim()} 知识点`,
            conceptNameEn: n.conceptNameEn || title.trim(),
            level: (['K1', 'K2', 'K3', 'K4'].includes(n.level) ? n.level : 'K2') as KnowledgeLevel,
            epistemicStatus: (['已有材料', '已学习知识', '推测掌握知识', '未知知识'].includes(
              n.epistemicStatus
            )
              ? n.epistemicStatus
              : '已学习知识') as KnowledgeNode['epistemicStatus'],
            domain: newMat.domain,
            sourceMaterialIds: [newMatId],
            rationale: n.rationale || `基于《${newMat.title}》(${newMat.readScope}) 拆解生成。`,
            formulaLatex: n.formulaLatex,
          }))
        : [];

      onAddMaterial(newMat, extractedNodes);
      setExpandedMaterialIds((prev) => ({ ...prev, [newMatId]: true }));

      setTitle('');
      setAuthors('');
      setEditionOrYear('');
      setReadScope('');
      setSelfReportedMastered('');
      setSelfReportedUnfamiliar('');
      setFetchedBookChapters([]);
      setFetchedTocSourceLabel('');
      setCustomTocText('');
      setShowCustomTocEditor(false);
      setPreviewChapterOverrides({});
    } catch (err) {
      setMaterialError(err instanceof Error ? err.message : '分析材料时出现错误');
    } finally {
      setIsAnalyzingMaterial(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Stage 1 Header & Compact Single-Line Epistemic Metrics Strip */}
      <section className="bg-white border border-slate-200 rounded-lg px-6 py-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              个人知识背景建模工作台
            </h1>
            <p className="text-xs text-slate-600">
              录入已读教材、专著或前置论文的具体章节范围（支持「第1–7章」「前四章」「跳过第5章」等），系统逐章校准 K1–K3 掌握边界。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(materials.length > 0 || knowledgeNodes.length > 0) &&
              (confirmingClearAll ? (
                <div
                  data-testid="confirm-clear-all-bar"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-rose-50 border border-rose-200 rounded-md text-xs"
                >
                  <span className="text-rose-900 font-medium">确认清空全部材料与节点？</span>
                  <button
                    type="button"
                    data-testid="confirm-clear-all-yes"
                    onClick={() => {
                      setConfirmingClearAll(false);
                      onClearAllWorkspace();
                    }}
                    className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded cursor-pointer whitespace-nowrap"
                  >
                    确认清空
                  </button>
                  <button
                    type="button"
                    data-testid="confirm-clear-all-cancel"
                    onClick={() => setConfirmingClearAll(false)}
                    className="px-2 py-0.5 bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="clear-all-workspace-btn"
                  onClick={() => setConfirmingClearAll(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-rose-700 bg-slate-100 hover:bg-rose-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>清空重置</span>
                </button>
              ))}

            <button
              type="button"
              onClick={onGenerateReport}
              disabled={materials.length === 0 || isGeneratingReport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isGeneratingReport ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>正在生成报告...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {report
                      ? '重新生成《个人知识背景分析报告》'
                      : '生成《个人知识背景分析报告》'}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onProceedToPreAnalysis}
              disabled={materials.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>下一步：导入待译论文</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Single-Line Compact Epistemic Metrics Ribbon */}
        <div
          data-testid="stage1-compact-metrics"
          className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-mono-tabular text-slate-600"
        >
          <span>
            <strong className="text-slate-900">K1 已掌握</strong> {metrics.levelCounts.K1} 项
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>
            <strong className="text-slate-900">K2 半熟</strong> {metrics.levelCounts.K2} 项
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>
            <strong className="text-amber-700">K3 陌生缺口</strong> {metrics.levelCounts.K3} 项
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>
            <strong className="text-blue-700">已录材料</strong> {metrics.epistemicBreakdown.providedMaterialsCount} 部
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>
            报告状态：{report ? <span className="text-emerald-700 font-semibold">● 已生成</span> : '○ 待生成'}
          </span>
        </div>
      </section>

      {/* Main Two-Column Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column (5 cols): Unified Material Entry Form + Integrated Web Search */}
        <div className="lg:col-span-5">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  录入您已阅读过的书籍、教材或论文
                </h2>
                <p className="text-xs text-slate-500">
                  支持「第1-7章和第9章」「前四章」「跳过第3章」等表达，并在下方实时预览逐章映射。
                </p>
              </div>
              <button
                type="button"
                data-testid="toggle-inline-web-search"
                onClick={() => setShowInlineSearch((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showInlineSearch
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <Search className="w-3 h-3" />
                <span>{showInlineSearch ? '收起联网检索' : '联网检索填表'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-500 font-medium">常用经典教材速填：</span>
              {STAGE1_TEXTBOOK_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  data-testid={`preset-${preset.label}`}
                  onClick={() => applyMaterialPreset(preset)}
                  className="px-2 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 border border-slate-200 hover:border-blue-200 text-slate-700 rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {showInlineSearch && (
              <div
                data-testid="inline-web-search-panel"
                className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-3"
              >
                <form onSubmit={handleWebSearch} className="space-y-2.5">
                  <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-md">
                    {(
                      [
                        { id: 'textbook', label: '教材目录' },
                        { id: 'paper', label: 'arXiv / DOI' },
                        { id: 'concept', label: '物理概念' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSearchMode(tab.id)}
                        className={`flex-1 py-1 px-2 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          searchMode === tab.id
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex gap-2">
                    <label htmlFor="live-web-search-input" className="sr-only">
                      输入检索关键词
                    </label>
                    <input
                      id="live-web-search-input"
                      type="text"
                      value={webQuery}
                      onChange={(e) => setWebQuery(e.target.value)}
                      placeholder="书名 / 作者 / arXiv号，如：Peskin QFT"
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={isSearchingWeb}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isSearchingWeb ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Search className="w-3 h-3" />
                      )}
                      <span>{isSearchingWeb ? '检索中...' : '检索'}</span>
                    </button>
                  </div>
                </form>

                {webSearchError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-700">
                    {webSearchError}
                  </div>
                )}

                {webSearchResult && (
                  <div className="space-y-2 pt-1 border-t border-slate-200 text-xs">
                    <div className="text-slate-700 leading-relaxed whitespace-pre-line">
                      <MixedAcademicText text={webSearchResult.synthesis} />
                    </div>
                    {webSearchResult.sources.slice(0, 4).map((src, i) => {
                      const safeHref = sanitizeExternalUrl(src.uri);
                      return (
                        <div
                          key={i}
                          className="p-2 bg-white border border-slate-200 rounded flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-slate-900 truncate">{src.title}</div>
                            <div className="text-[11px] text-slate-500 font-mono-tabular truncate">
                              [{src.sourceType}] {src.snippet || src.uri}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleUseSourceInForm(src)}
                              className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer"
                            >
                              填入表单
                            </button>
                            {safeHref && (
                              <a
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`打开外部链接 ${src.title}`}
                                className="text-slate-400 hover:text-slate-700"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleAddMaterialSubmit} className="space-y-3.5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="mat-title" className="block text-xs font-medium text-slate-700">
                    书籍、教材或论文名称 *
                  </label>
                  {title.trim() && (
                    <button
                      type="button"
                      onClick={handleFetchBookToc}
                      disabled={isFetchingToc}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                    >
                      {isFetchingToc ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Search className="w-3 h-3" />
                      )}
                      <span>{isFetchingToc ? '正在检索真实目录...' : '联网获取真实章节目录'}</span>
                    </button>
                  )}
                </div>
                <input
                  id="mat-title"
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setFetchedBookChapters([]);
                    setFetchedTocSourceLabel('');
                    setPreviewChapterOverrides({});
                  }}
                  placeholder="例如：喀兴林《高等量子力学》、朗道《力学》、Peskin QFT、Sakurai 或任意专著"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mat-authors" className="block text-xs font-medium text-slate-700 mb-1">
                    作者（可选，自动补全）
                  </label>
                  <input
                    id="mat-authors"
                    type="text"
                    value={authors}
                    onChange={(e) => setAuthors(e.target.value)}
                    placeholder="例如：喀兴林 / 朗道 / Peskin"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="mat-edition" className="block text-xs font-medium text-slate-700 mb-1">
                    具体版本或年份（可选）
                  </label>
                  <input
                    id="mat-edition"
                    type="text"
                    value={editionOrYear}
                    onChange={(e) => setEditionOrYear(e.target.value)}
                    placeholder="例如：第二版 / 1995 First Edition"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="mat-scope" className="block text-xs font-medium text-slate-700 mb-1">
                  实际阅读章节或范围 *（支持中文/英文数字、排除章、略读章与主题词）
                </label>
                <input
                  id="mat-scope"
                  type="text"
                  value={readScope}
                  onChange={(e) => {
                    setReadScope(e.target.value);
                    setPreviewChapterOverrides({});
                  }}
                  placeholder="例如：第 1–5 章，第 4 章不太熟，跳过第 3 章"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {/* REAL-TIME SCOPE RECOGNITION PREVIEW & INTERACTIVE CHAPTER SELECTOR */}
              {liveScopePreview && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      实时学习范围识别预览
                      {liveScopePreview.tocSourceDescription
                        ? ` · ${liveScopePreview.tocSourceDescription}`
                        : ' · 已解析阅读章节号'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCustomTocEditor((prev) => !prev)}
                        className="text-[11px] font-medium text-slate-600 hover:text-blue-700 underline cursor-pointer"
                      >
                        {showCustomTocEditor ? '收起自定义目录' : '手动粘贴/修改本书目录'}
                      </button>
                    </div>
                  </div>

                  <div className="text-slate-700 leading-relaxed bg-white p-2.5 border border-slate-200/80 rounded">
                    {liveScopePreview.parsedScopeSummary}
                  </div>

                  {showCustomTocEditor && (
                    <div className="p-2.5 bg-white border border-blue-200 rounded space-y-1.5">
                      <label htmlFor="custom-toc-textarea" className="block text-[11px] font-semibold text-slate-800">
                        粘贴或编辑《{title.trim() || '当前书籍'}》真实章节目录（每行一章，系统将立即按此目录生成逐章 K1–K3 校准列表）：
                      </label>
                      <textarea
                        id="custom-toc-textarea"
                        rows={5}
                        value={customTocText}
                        onChange={(e) => {
                          setCustomTocText(e.target.value);
                          setPreviewChapterOverrides({});
                        }}
                        placeholder={`例如（每行一章）：\n第1章 希尔伯特空间与态矢\n第2章 量子力学基本公设与绘景\n第3章 对称性与守恒律（可用冒号附上核心概念，如：第3章 对称性：空间平移、宇称、时间反演）`}
                        className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-slate-50 border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  )}

                  {liveScopePreview.chapterBreakdown.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-slate-500">
                        《{title.trim() || liveScopePreview.matchedCatalog?.canonicalTitle}》真实章节逐章映射（共{' '}
                        <strong className="font-mono-tabular text-slate-800">
                          {liveScopePreview.chapterBreakdown.length}
                        </strong>{' '}
                        章，点击任意章节可切换：
                        <span className="text-emerald-700 font-semibold"> ● 已读掌握 K1</span> /
                        <span className="text-blue-700 font-semibold"> ▲ 接触半熟 K2</span> /
                        <span className="text-amber-700 font-semibold"> ◆ 未读陌生 K3</span>）：
                      </div>
                      <div className="grid grid-cols-1 gap-1.5 max-h-60 overflow-y-auto pr-1">
                        {liveScopePreview.chapterBreakdown.map((ch) => (
                          <button
                            key={ch.chapterNumber}
                            type="button"
                            onClick={() => handleTogglePreviewChapter(ch.chapterNumber, ch.status)}
                            className={`text-left px-2.5 py-1.5 rounded border transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                              ch.status === 'mastered_k1'
                                ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                                : ch.status === 'partial_k2'
                                ? 'bg-blue-50/70 border-blue-300 text-blue-950'
                                : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-100'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate">
                                <span className="font-mono-tabular font-semibold mr-1.5">
                                  第 {ch.chapterNumber} 章
                                </span>
                                <span className="font-medium">
                                  <MixedAcademicText text={ch.chapterTitleZh} />
                                </span>
                              </div>
                              {ch.coreConcepts.length > 0 && (
                                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                  包含：<MixedAcademicText text={ch.coreConcepts.join(' · ')} />
                                </div>
                              )}
                            </div>
                            <span
                              className={`text-[11px] font-mono-tabular font-semibold shrink-0 whitespace-nowrap ${
                                ch.status === 'mastered_k1'
                                  ? 'text-emerald-700'
                                  : ch.status === 'partial_k2'
                                  ? 'text-blue-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {ch.status === 'mastered_k1'
                                ? '● 已读 K1'
                                : ch.status === 'partial_k2'
                                ? '▲ 半熟 K2'
                                : '◆ 未读 K3'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="p-2.5 bg-white border border-slate-200 rounded flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="text-[11px] text-slate-600 leading-relaxed">
                        《{title.trim() || '当前录入书目'}》不在本地预置目录中（系统绝不套用虚假的通用章节模板）。您可点击右侧按钮实时从互联网获取该书的真实章节目录，或手动粘贴本书目录。
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleFetchBookToc}
                          disabled={isFetchingToc || !title.trim()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {isFetchingToc ? (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          ) : (
                            <Search className="w-3 h-3" />
                          )}
                          <span>{isFetchingToc ? '正在获取目录...' : '联网获取本书真实目录'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="mat-mastered" className="block text-xs font-medium text-slate-700 mb-1">
                  额外补充：您明确表示已掌握的特定理论/公式（将直接归入 K1，可选）
                </label>
                <textarea
                  id="mat-mastered"
                  rows={2}
                  value={selfReportedMastered}
                  onChange={(e) => setSelfReportedMastered(e.target.value)}
                  placeholder="例如：Wick 定理、Dirac 方程旋量解、高斯路径积分（可留空，系统已按上方已读章节自动提取核心概念与公式）"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label htmlFor="mat-unfamiliar" className="block text-xs font-medium text-slate-700 mb-1">
                  额外补充：书中仍感生疏或跳过的特定内容（将直接归入 K3，可选）
                </label>
                <textarea
                  id="mat-unfamiliar"
                  rows={2}
                  value={selfReportedUnfamiliar}
                  onChange={(e) => setSelfReportedUnfamiliar(e.target.value)}
                  placeholder="例如：非阿贝尔规范场 Faddeev-Popov 鬼场与 BRST、手征反常（可留空，系统已将未读章节自动归入 K3）"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {materialError && (
                <DiagnosticAlert
                  variant="error"
                  title="阅读范围解析提示"
                  message={materialError}
                />
              )}

              <button
                type="submit"
                disabled={isAnalyzingMaterial}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-md transition-colors cursor-pointer"
              >
                {isAnalyzingMaterial ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>正在精确解析阅读范围并生成 K1–K3 章节知识节点...</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>确认学习范围并添加此材料</span>
                  </>
                )}
              </button>
            </form>
          </section>
        </div>

        {/* Right Column (7 cols): User's Added Materials, Knowledge Report & K1-K4 Matrix */}
        <div className="lg:col-span-7 space-y-6">
          {materials.length === 0 && knowledgeNodes.length === 0 ? (
            /* Lightweight Blank-Slate Workflow Checklist */
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  四步科研精读工作流
                </h2>
                <p className="text-xs text-slate-500">
                  空白工作台不含预设演示数据，请从左侧录入个人已读教材或前置论文开始。
                </p>
              </div>

              <ol className="divide-y divide-slate-100 border border-slate-200 rounded-md text-xs">
                <li className="p-3.5 flex items-start gap-3">
                  <span className="font-mono-tabular font-bold text-blue-700 shrink-0">01.</span>
                  <div>
                    <div className="font-semibold text-slate-900">录入已读教材与章节范围</div>
                    <p className="text-slate-600 mt-0.5">
                      支持「第1–7章」「前四章」「跳过第3章」等表达，并可点击实时章节列表微调 K1 / K2 / K3。
                    </p>
                  </div>
                </li>
                <li className="p-3.5 flex items-start gap-3">
                  <span className="font-mono-tabular font-bold text-blue-700 shrink-0">02.</span>
                  <div>
                    <div className="font-semibold text-slate-900">生成《个人知识背景分析报告》</div>
                    <p className="text-slate-600 mt-0.5">
                      汇总已确立基础 (K1)、半熟节点 (K2) 与未读边界防线 (K3)，作为后续批注过滤依据。
                    </p>
                  </div>
                </li>
                <li className="p-3.5 flex items-start gap-3">
                  <span className="font-mono-tabular font-bold text-blue-700 shrink-0">03.</span>
                  <div>
                    <div className="font-semibold text-slate-900">导入英文论文并确认缺口预分析</div>
                    <p className="text-slate-600 mt-0.5">
                      支持 arXiv ID / URL 联网拉取全文、PDF / .tex 上传或正文粘贴，逐节评估知识缺口。
                    </p>
                  </div>
                </li>
                <li className="p-3.5 flex items-start gap-3">
                  <span className="font-mono-tabular font-bold text-blue-700 shrink-0">04.</span>
                  <div>
                    <div className="font-semibold text-slate-900">生成纯中文精准批注文稿并导出</div>
                    <p className="text-slate-600 mt-0.5">
                      自动隐藏 K1 基础解释，对 K3/K4 障碍提供公式拆解、思维导图、AI 伴读导师及 Markdown / LaTeX / BibTeX 导出。
                    </p>
                  </div>
                </li>
              </ol>
            </section>
          ) : (
            <>
              <KnowledgeReportCard
                report={report}
                materialsCount={materials.length}
                nodesCount={knowledgeNodes.length}
                isGeneratingReport={isGeneratingReport}
                reportError={reportError}
                onGenerateReport={onGenerateReport}
              />

              <section className="space-y-4">
                <h2 className="text-base font-semibold text-slate-900">
                  2.1 已录入阅读材料与章节级阅读范围精准映射 ({materials.length} 部)
                </h2>

                {materials.map((mat) => (
                  <AddedMaterialCard
                    key={mat.id}
                    material={mat}
                    isChaptersExpanded={expandedMaterialIds[mat.id] ?? true}
                    onToggleExpand={() =>
                      setExpandedMaterialIds((prev) => ({
                        ...prev,
                        [mat.id]: !(prev[mat.id] ?? true),
                      }))
                    }
                    onUpdateBreakdown={onUpdateMaterialBreakdown}
                    onRemoveMaterial={onRemoveMaterial}
                  />
                ))}
              </section>

              <KnowledgeNodeMatrix
                knowledgeNodes={knowledgeNodes}
                levelCounts={metrics.levelCounts}
                onAddCustomNode={onAddCustomNode}
                onRemoveNode={onRemoveNode}
                onUpdateNodeLevel={onUpdateNodeLevel}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
};
