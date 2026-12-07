import React, { useRef, useState } from 'react';
import type {
  PaperPreAnalysis,
  ReadingMaterial,
  KnowledgeNode,
  AnnotationDetailLevel,
  TranslationProgressState,
  InProgressTranslationSnapshot,
} from '../types/physics';
import { getAnnotationDetailProfile } from '../utils/annotationSettings';
import { parseArxivAtomXml } from '../utils/arxivParser';
import { DiagnosticAlert } from './DiagnosticAlert';
import { PreAnalysisReportPanel } from './preanalysis/PreAnalysisReportPanel';
import { apiFetch } from '../utils/quotaTracker';
import {
  Search,
  RefreshCw,
  ArrowRight,
  FileText,
  ShieldCheck,
  Upload,
  AlertCircle,
  SlidersHorizontal,
  X,
} from 'lucide-react';

interface PreAnalysisStageViewProps {
  materials: ReadingMaterial[];
  knowledgeNodes: KnowledgeNode[];
  currentPreAnalysis: PaperPreAnalysis | null;
  paperTitleEn: string;
  paperAuthors: string;
  paperArxivId: string;
  paperRawText: string;
  onChangePaperTitle: (val: string) => void;
  onChangePaperAuthors: (val: string) => void;
  onChangePaperArxivId: (val: string) => void;
  onChangePaperRawText: (val: string) => void;
  isPreAnalysisConfirmed: boolean;
  isTranslatingFull: boolean;
  translationProgress?: TranslationProgressState | null;
  translationError?: string | null;
  onPreAnalysisGenerated: (preAnalysis: PaperPreAnalysis) => void;
  onInvalidatePreAnalysis?: () => void;
  onConfirmAndTranslate: () => Promise<void>;
  onBackToKnowledgeStage: () => void;
  annotationDetailLevel?: AnnotationDetailLevel;
  onOpenSettings?: () => void;
  inProgressTranslation?: InProgressTranslationSnapshot | null;
  onResumeIncompleteTranslation?: () => void;
  hasPartialTranslatedDocument?: boolean;
  onSwitchToTranslationTab?: () => void;
}

export const PreAnalysisStageView: React.FC<PreAnalysisStageViewProps> = ({
  materials,
  knowledgeNodes,
  currentPreAnalysis,
  paperTitleEn,
  paperAuthors,
  paperArxivId,
  paperRawText,
  onChangePaperTitle,
  onChangePaperAuthors,
  onChangePaperArxivId,
  onChangePaperRawText,
  isPreAnalysisConfirmed,
  isTranslatingFull,
  translationProgress,
  translationError,
  onPreAnalysisGenerated,
  onInvalidatePreAnalysis,
  onConfirmAndTranslate,
  onBackToKnowledgeStage,
  annotationDetailLevel = 3,
  onOpenSettings,
  inProgressTranslation = null,
  onResumeIncompleteTranslation,
  hasPartialTranslatedDocument = false,
  onSwitchToTranslationTab,
}) => {
  const detailProfile = getAnnotationDetailProfile(annotationDetailLevel);
  const [arxivSearchInput, setArxivSearchInput] = useState('');
  const [isFetchingArxiv, setIsFetchingArxiv] = useState(false);
  const [arxivError, setArxivError] = useState('');
  const [arxivWarning, setArxivWarning] = useState('');
  const [arxivSuccessMsg, setArxivSuccessMsg] = useState('');

  const [isRunningPreAnalysis, setIsRunningPreAnalysis] = useState(false);
  const [preAnalysisError, setPreAnalysisError] = useState('');
  const preAnalysisAbortRef = useRef<AbortController | null>(null);

  // PDF upload & preview state
  const [isParsingPdf, setIsParsingPdf] = useState(false);
  const [pdfWarning, setPdfWarning] = useState('');
  const [uploadedPdfName, setUploadedPdfName] = useState('');
  const [uploadedPdfPageCount, setUploadedPdfPageCount] = useState<number | null>(null);
  const [uploadedPdfObjectUrl, setUploadedPdfObjectUrl] = useState<string | null>(null);
  const [showOriginalPdfPreview, setShowOriginalPdfPreview] = useState(false);

  const runArxivFetch = async () => {
    if (isFetchingArxiv) return;
    const cleanInput = arxivSearchInput.trim();
    if (!cleanInput) {
      setArxivError('请输入 arXiv 编号（如 hep-th/0603001、2301.00001）、arXiv 链接或英文论文标题。');
      return;
    }
    setArxivError('');
    setArxivWarning('');
    setArxivSuccessMsg('');
    setIsFetchingArxiv(true);
    try {
      let resp = await apiFetch('/api/fetch-arxiv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arxivInput: cleanInput }),
      });

      // Fallback 1: If POST /api/fetch-arxiv returned 404/405 in a proxy environment, try GET
      if (resp.status === 404 || resp.status === 405) {
        resp = await apiFetch(`/api/fetch-arxiv?arxivInput=${encodeURIComponent(cleanInput)}`);
      }

      if (resp.ok) {
        const data = await resp.json();
        onInvalidatePreAnalysis?.();
        onChangePaperTitle(data.title || cleanInput);
        onChangePaperAuthors(data.authors || '');
        onChangePaperArxivId(data.uri || cleanInput);
        onChangePaperRawText(data.fullTextSections || data.abstractText || '');
        if (data.extractionWarning) {
          setArxivWarning(data.extractionWarning);
        } else {
          setArxivSuccessMsg(
            `已成功从互联网（arXiv / ar5iv）拉取论文《${data.title}》的章节与公式文本（共 ${(data.fullTextSections || '').length} 字符）！请点击下方「开始论文预分析与逐章缺口诊断」。`
          );
        }
        return;
      }

      // Fallback 2: Direct client-side HTTPS query to official export.arxiv.org API
      const cleanIdMatch = cleanInput.match(
        /(?:arxiv:|abs\/|pdf\/|html\/)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i
      );
      const directUrl = cleanIdMatch
        ? `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(cleanIdMatch[1])}`
        : `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(cleanInput)}&start=0&max_results=1`;
      const directResp = await fetch(directUrl, {
        signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
          ? AbortSignal.timeout(10000)
          : undefined,
      });
      if (directResp.ok) {
        const xmlText = await directResp.text();
        const parsedPapers = parseArxivAtomXml(xmlText, { limit: 1 });
        if (parsedPapers.length > 0) {
          const top = parsedPapers[0];
          onInvalidatePreAnalysis?.();
          onChangePaperTitle(top.title);
          onChangePaperAuthors(top.authors.join(', '));
          onChangePaperArxivId(top.absUrl || `arXiv:${top.arxivId}`);
          onChangePaperRawText(`Abstract\n${top.abstractSummary}`);
          setArxivSuccessMsg(
            `已通过 arXiv 官方接口拉取论文《${top.title}》元数据与摘要（共 ${top.abstractSummary.length} 字符）！`
          );
          return;
        }
      }

      let errorData: { error?: string } = {};
      try {
        errorData = await resp.json();
      } catch {
        // Ignore non-JSON body
      }
      throw new Error(errorData.error || '未能从 arXiv 获取该文献，请检查编号或直接上传 PDF');
    } catch (err) {
      setArxivError(err instanceof Error ? err.message : '拉取 arXiv 论文失败');
    } finally {
      setIsFetchingArxiv(false);
    }
  };

  const handleFetchArxiv = async (e: React.FormEvent) => {
    e.preventDefault();
    await runArxivFetch();
  };

  const processSelectedFile = async (file: File) => {
    setPreAnalysisError('');
    setArxivError('');
    setArxivWarning('');
    setPdfWarning('');
    setArxivSuccessMsg('');

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    if (isPdf) {
      setIsParsingPdf(true);
      try {
        if (uploadedPdfObjectUrl) {
          URL.revokeObjectURL(uploadedPdfObjectUrl);
        }
        const objUrl = URL.createObjectURL(file);
        setUploadedPdfObjectUrl(objUrl);
        setUploadedPdfName(file.name);

        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('读取 PDF 文件失败'));
          reader.readAsDataURL(file);
        });

        const resp = await apiFetch('/api/parse-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            pdfBase64: base64Data,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || 'PDF 论文解析失败');
        }

        onInvalidatePreAnalysis?.();
        if (data.titleEn) onChangePaperTitle(data.titleEn);
        if (data.authors) onChangePaperAuthors(data.authors);
        if (data.arxivIdOrDoi) onChangePaperArxivId(data.arxivIdOrDoi);
        if (data.extractedText) onChangePaperRawText(data.extractedText);
        setUploadedPdfPageCount(data.pageCount || 1);
        if (data.extractionWarning) {
          setPdfWarning(data.extractionWarning);
        }

        setArxivSuccessMsg(
          `已成功导入并解析 PDF 论文「${file.name}」（共 ${data.pageCount || 1} 页，提取标题《${data.titleEn || file.name}》及正文公式共 ${(data.extractedText || '').length} 字符）！请点击下方「开始论文预分析与逐章缺口诊断」。`
        );
      } catch (err) {
        setPreAnalysisError(
          err instanceof Error ? err.message : '解析 PDF 文件失败，请检查文件是否完整。'
        );
      } finally {
        setIsParsingPdf(false);
      }
      return;
    }

    // Standard text / LaTeX (.tex / .txt / .md) file
    try {
      const text = await file.text();
      onInvalidatePreAnalysis?.();
      onChangePaperTitle(file.name.replace(/\.(tex|txt|md)$/i, ''));
      onChangePaperRawText(text);
      setUploadedPdfName('');
      setUploadedPdfPageCount(null);
      setArxivSuccessMsg(`已成功读取本地文件「${file.name}」（共 ${text.length} 字符），请点击下方按钮执行预分析。`);
    } catch {
      setPreAnalysisError('读取本地文件失败，请确认文件为 PDF (.pdf) 或 LaTeX/文本 (.tex/.txt/.md) 格式。');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processSelectedFile(file);
    e.target.value = '';
  };

  const handleCancelPreAnalysis = () => {
    if (preAnalysisAbortRef.current) {
      preAnalysisAbortRef.current.abort('user_cancelled');
      preAnalysisAbortRef.current = null;
    }
    setIsRunningPreAnalysis(false);
    setPreAnalysisError('已取消本次论文预分析请求。您可以切换至轻量级 Flash-Lite 模型或精简文本后重新执行。');
  };

  const executePreAnalysis = async () => {
    if (isRunningPreAnalysis) return;
    if (!paperRawText.trim()) {
      setPreAnalysisError('请先上传本地 PDF / .tex / .txt 论文文件、通过 arXiv 检索拉取论文，或在文本框中粘贴待翻译的英文理论物理论文内容。');
      return;
    }
    if (preAnalysisAbortRef.current) {
      preAnalysisAbortRef.current.abort();
    }
    const controller = new AbortController();
    preAnalysisAbortRef.current = controller;
    let didTimeout = false;
    const timeoutId = window.setTimeout(() => {
      didTimeout = true;
      controller.abort('timeout');
    }, 75_000);

    setPreAnalysisError('');
    setIsRunningPreAnalysis(true);

    try {
      const resp = await apiFetch('/api/process-custom-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode: 'pre_analyze',
          titleEn: paperTitleEn.trim(),
          authors: paperAuthors.trim(),
          arxivIdOrDoi: paperArxivId.trim(),
          rawEnglishText: paperRawText.trim(),
          materials,
          knowledgeNodes,
          annotationDetailLevel,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || '论文预分析请求失败');
      }
      onPreAnalysisGenerated(data.preAnalysis);
    } catch (err) {
      if (controller.signal.aborted) {
        if (didTimeout) {
          setPreAnalysisError(
            '论文预分析等待超过 75 秒已自动中止（上游模型可能拥塞或超限）。建议在顶部模型面板切换至 Flash-Lite 或配置自定义 API Key 后重试。'
          );
        }
        return;
      }
      setPreAnalysisError(err instanceof Error ? err.message : '论文预分析执行失败');
    } finally {
      window.clearTimeout(timeoutId);
      if (preAnalysisAbortRef.current === controller) {
        preAnalysisAbortRef.current = null;
        setIsRunningPreAnalysis(false);
      }
    }
  };

  const isPreAnalysisStale = Boolean(
    currentPreAnalysis &&
      paperTitleEn.trim() &&
      currentPreAnalysis.titleEn.trim() &&
      paperTitleEn.trim().toLowerCase() !== currentPreAnalysis.titleEn.trim().toLowerCase()
  );

  const handleRunPreAnalysis = async (e: React.FormEvent) => {
    e.preventDefault();
    await executePreAnalysis();
  };

  return (
    <div className="space-y-6 sm:space-y-8 min-w-0 overflow-x-hidden">
      {/* Stage 2 Header */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 sm:gap-6">
          <div className="space-y-2 max-w-3xl min-w-0">
            <div className="text-xs font-mono-tabular text-slate-500 break-words">
              工作流程第三、四步 · 导入待译英文理论物理论文（支持 PDF / arXiv / LaTeX）并对照个人知识模型执行预分析
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 break-words">
              待译论文导入（支持 PDF 全文解析）与逐章知识缺口预分析
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              严格遵循工作流原则：<strong className="font-semibold text-slate-900">收到材料后，首先建立个人知识背景模型，再开始论文预分析。未经您的确认，绝不直接开始全文翻译</strong>。
            </p>
          </div>

          {currentPreAnalysis && (
            <div className="w-full lg:w-auto shrink-0">
              <button
                type="button"
                onClick={onConfirmAndTranslate}
                disabled={isTranslatingFull}
                className="w-full lg:w-auto inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-center cursor-pointer"
              >
                {isTranslatingFull ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>正在执行全文深度翻译与精准批注...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {isPreAnalysisConfirmed
                        ? '已确认预分析 · 查看中文深度批注文稿'
                        : '确认预分析方案，开始全文深度翻译'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {materials.length === 0 && (
          <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 bg-amber-50/70 p-3.5 rounded border border-amber-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                提示：您尚未在「1. 知识背景建模」中录入已读教材。建议先录入您的个人阅读材料，以便系统精准过滤 K1 已知知识并定位 K3 缺口。
              </span>
            </div>
            <button
              type="button"
              onClick={onBackToKnowledgeStage}
              className="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 font-medium rounded hover:bg-amber-100/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              返回第一步录入已读教材
            </button>
          </div>
        )}
      </section>

      {/* Paper Import & Input Workbench */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 break-words">
              提供待翻译的英文理论物理论文（支持直接导入 PDF 论文文件）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              支持直接上传本地 <strong className="text-slate-800">.pdf 论文文件</strong>（自动提取正文并还原 LaTeX 公式）、通过 arXiv 编号实时拉取全文，或上传 .tex / .txt 源码文件。
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full sm:w-auto shrink-0">
            {uploadedPdfObjectUrl && (
              <button
                type="button"
                onClick={() => setShowOriginalPdfPreview((prev) => !prev)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-normal sm:whitespace-nowrap text-center"
              >
                <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>
                  {showOriginalPdfPreview
                    ? '收起原版 PDF 预览'
                    : `预览已导入 PDF (${uploadedPdfPageCount || 1}页)`}
                </span>
              </button>
            )}

            <label
              htmlFor="upload-paper-file"
              className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-normal sm:whitespace-nowrap text-center ${
                isParsingPdf ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              {isParsingPdf ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>正在解析 PDF 全文与公式...</span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>导入本地 PDF / .tex / .txt 论文</span>
                </>
              )}
              <input
                id="upload-paper-file"
                type="file"
                accept=".pdf,application/pdf,.tex,.txt,.md"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {/* Uploaded PDF Metadata Banner & Optional Embedded Original PDF Viewer */}
        {uploadedPdfName && (
          <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-md space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-blue-950 font-medium">
                <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                <span>
                  当前已加载 PDF 论文文件：<strong>{uploadedPdfName}</strong>
                  {uploadedPdfPageCount ? `（共 ${uploadedPdfPageCount} 页）` : ''}
                </span>
              </div>
              {uploadedPdfObjectUrl && (
                <button
                  type="button"
                  onClick={() => setShowOriginalPdfPreview((prev) => !prev)}
                  className="text-blue-700 hover:text-blue-900 font-medium underline cursor-pointer self-start sm:self-auto"
                >
                  {showOriginalPdfPreview ? '隐藏原始 PDF 页面视图' : '展开查看原始 PDF 页面视图'}
                </button>
              )}
            </div>

            {showOriginalPdfPreview && uploadedPdfObjectUrl && (
              <div className="border border-slate-300 rounded overflow-hidden bg-slate-800 h-[440px]">
                <iframe
                  src={uploadedPdfObjectUrl}
                  title={`原始 PDF 预览: ${uploadedPdfName}`}
                  className="w-full h-full border-0"
                />
              </div>
            )}
          </div>
        )}

        {/* Method A: Live arXiv Full-Text / Abstract Fetcher */}
        <form
          onSubmit={handleFetchArxiv}
          className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3"
        >
          <div className="text-xs font-semibold text-slate-900">
            方式一：直接点击右上角「导入本地 PDF / .tex / .txt 论文」，或通过下方 arXiv 编号实时从互联网拉取全文
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <label htmlFor="arxiv-live-input" className="sr-only">
              arXiv 编号、URL 或英文论文标题
            </label>
            <input
              id="arxiv-live-input"
              type="text"
              value={arxivSearchInput}
              onChange={(e) => setArxivSearchInput(e.target.value)}
              placeholder="输入 arXiv 编号（如 hep-th/0603001、hep-th/9711200、2301.00001）或英文标题"
              className="flex-1 min-w-0 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={isFetchingArxiv}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-center shrink-0 cursor-pointer"
            >
              {isFetchingArxiv ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>{isFetchingArxiv ? '正在从 arXiv 实时抓取全文...' : '从 arXiv 联网拉取论文'}</span>
            </button>
          </div>
          {arxivError && (
            <DiagnosticAlert
              variant="error"
              title="arXiv 论文拉取失败"
              message={arxivError}
              retryLabel="重试拉取"
              isRetrying={isFetchingArxiv}
              onRetry={runArxivFetch}
            />
          )}
          {arxivWarning && (
            <DiagnosticAlert
              variant="degraded"
              title="全文拉取不完整（已降级导入摘要）"
              message={arxivWarning}
              retryLabel="重试拉取全文"
              isRetrying={isFetchingArxiv}
              onRetry={runArxivFetch}
            />
          )}
          {pdfWarning && (
            <DiagnosticAlert
              variant="degraded"
              title="PDF 公式恢复降级（已保留本地提取文本）"
              message={pdfWarning}
            />
          )}
          {arxivSuccessMsg && (
            <div className="text-xs text-emerald-700 font-medium">{arxivSuccessMsg}</div>
          )}
        </form>

        {/* Method B: Direct Paper Metadata & Body Editor */}
        <form onSubmit={handleRunPreAnalysis} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="paper-title-en" className="block text-xs font-medium text-slate-700 mb-1">
                英文论文标题
              </label>
              <input
                id="paper-title-en"
                type="text"
                value={paperTitleEn}
                onChange={(e) => onChangePaperTitle(e.target.value)}
                placeholder="例如：Holographic Derivation of Entanglement Entropy from AdS/CFT"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label htmlFor="paper-authors" className="block text-xs font-medium text-slate-700 mb-1">
                论文作者
              </label>
              <input
                id="paper-authors"
                type="text"
                value={paperAuthors}
                onChange={(e) => onChangePaperAuthors(e.target.value)}
                placeholder="例如：Shinsei Ryu, Tadashi Takayanagi"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label htmlFor="paper-arxiv-id" className="block text-xs font-medium text-slate-700 mb-1">
                arXiv 编号或 DOI
              </label>
              <input
                id="paper-arxiv-id"
                type="text"
                value={paperArxivId}
                onChange={(e) => onChangePaperArxivId(e.target.value)}
                placeholder="例如：arXiv:hep-th/0603001"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="paper-raw-body" className="block text-xs font-medium text-slate-700">
                待翻译的英文理论物理论文正文（支持含 LaTeX 公式的章节或全文）*
              </label>
              <span className="text-xs font-mono-tabular text-slate-400">
                当前字符数：{paperRawText.length}
              </span>
            </div>
            <textarea
              id="paper-raw-body"
              rows={10}
              value={paperRawText}
              onChange={(e) => onChangePaperRawText(e.target.value)}
              placeholder="在此粘贴您需要翻译和批注的英文理论物理论文正文（支持标准 LaTeX 数学公式如 \mathcal{L}、\int \mathcal{D}\phi 等），或使用上方 arXiv 检索自动拉取..."
              className="w-full px-3.5 py-3 text-xs sm:text-sm font-mono-tabular bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 leading-relaxed"
            />
          </div>

          {preAnalysisError && (
            <DiagnosticAlert
              variant="error"
              title="论文预分析执行失败"
              message={preAnalysisError}
              retryLabel="重试预分析"
              isRetrying={isRunningPreAnalysis}
              onRetry={executePreAnalysis}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
              <span>
                当前全局批注详略：<strong className="text-slate-800">Lv.{detailProfile.level} {detailProfile.shortLabel}</strong>（{detailProfile.derivationStepHint}）
              </span>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium cursor-pointer"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>在设置中调节</span>
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {isRunningPreAnalysis && (
                <button
                  type="button"
                  onClick={handleCancelPreAnalysis}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-sm font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4 shrink-0" />
                  <span>取消预分析</span>
                </button>
              )}
              <button
                type="submit"
                disabled={isRunningPreAnalysis}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-center shrink-0 cursor-pointer"
              >
                {isRunningPreAnalysis ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>正在对照您的个人知识模型执行论文预分析...</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-4 h-4" />
                    <span>开始论文预分析与逐章缺口诊断</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* Pre-Analysis Output & Confirmation Gate */}
      {currentPreAnalysis && (
        <PreAnalysisReportPanel
          currentPreAnalysis={currentPreAnalysis}
          paperTitleEn={paperTitleEn}
          isPreAnalysisStale={isPreAnalysisStale}
          isRunningPreAnalysis={isRunningPreAnalysis}
          onRetryPreAnalysis={executePreAnalysis}
          translationError={translationError ?? null}
          isTranslatingFull={isTranslatingFull}
          onConfirmAndTranslate={onConfirmAndTranslate}
          inProgressTranslation={inProgressTranslation ?? null}
          translationProgress={translationProgress ?? null}
          hasPartialTranslatedDocument={Boolean(hasPartialTranslatedDocument)}
          onSwitchToTranslationTab={onSwitchToTranslationTab}
          onResumeIncompleteTranslation={onResumeIncompleteTranslation}
        />
      )}
    </div>
  );
};
