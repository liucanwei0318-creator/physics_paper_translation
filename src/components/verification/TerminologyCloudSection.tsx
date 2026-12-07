import React from 'react';
import type { KnowledgeLevel } from '../../types/physics';
import type { ArxivRelatedPaper } from '../../utils/arxivParser';
import type { TerminologyCloudItem } from '../../utils/terminologyCloud';
import { sanitizeExternalUrl } from '../../utils/urlSafety';
import { DiagnosticAlert } from '../DiagnosticAlert';
import { MixedAcademicText } from '../LatexRenderer';
import { BookOpen, ExternalLink, FileText, RefreshCw } from 'lucide-react';

export interface ArxivTermSearchResult {
  termZh: string;
  termEn: string;
  searchQueryUsed: string;
  backgroundGuideZh: string;
  papers: ArxivRelatedPaper[];
}

interface TerminologyCloudSectionProps {
  paperTitleZh: string;
  sectionRef: React.RefObject<HTMLElement | null>;
  allCloudItems: TerminologyCloudItem[];
  visibleCloudItems: TerminologyCloudItem[];
  topFrequencyItems: TerminologyCloudItem[];
  cloudLevelFilter: 'ALL' | KnowledgeLevel;
  onChangeLevelFilter: (filter: 'ALL' | KnowledgeLevel) => void;
  selectedCloudItem: TerminologyCloudItem | null;
  onSelectCloudTerm: (item: TerminologyCloudItem, scrollIntoView?: boolean) => void;
  isSearchingArxivTerm: boolean;
  arxivTermError: string | null;
  arxivTermResult: ArxivTermSearchResult | null;
}

function getCloudTermColorClass(level: KnowledgeLevel, isSelected: boolean): string {
  if (isSelected) {
    return 'bg-blue-600 text-white shadow-xs';
  }
  switch (level) {
    case 'K4':
      return 'text-blue-700 hover:bg-blue-50 hover:text-blue-900';
    case 'K3':
      return 'text-amber-700 hover:bg-amber-50 hover:text-amber-900';
    case 'K2':
      return 'text-indigo-700 hover:bg-indigo-50 hover:text-indigo-900';
    case 'K1':
    default:
      return 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900';
  }
}

function getCloudTermTypographyClass(fontSizePx: number, fontWeight: number): string {
  const sizeClass =
    fontSizePx >= 24
      ? 'text-2xl'
      : fontSizePx >= 20
      ? 'text-xl'
      : fontSizePx >= 17
      ? 'text-lg'
      : fontSizePx >= 15
      ? 'text-base'
      : fontSizePx >= 13
      ? 'text-sm'
      : 'text-xs';
  const weightClass =
    fontWeight >= 700
      ? 'font-bold'
      : fontWeight >= 600
      ? 'font-semibold'
      : fontWeight >= 500
      ? 'font-medium'
      : 'font-normal';
  return `${sizeClass} ${weightClass} leading-snug`;
}

/** High-frequency physics terminology word cloud and linked arXiv background literature panel. */
export const TerminologyCloudSection: React.FC<TerminologyCloudSectionProps> = ({
  paperTitleZh,
  sectionRef,
  allCloudItems,
  visibleCloudItems,
  topFrequencyItems,
  cloudLevelFilter,
  onChangeLevelFilter,
  selectedCloudItem,
  onSelectCloudTerm,
  isSearchingArxivTerm,
  arxivTermError,
  arxivTermResult,
}) => {
  return (
    <section
      ref={sectionRef}
      aria-label="高频物理术语词云与 arXiv 关联论文补充"
      className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">
            高频物理术语词云与 arXiv 背景文献联动检索
          </h2>
          <p className="text-xs text-slate-500">
            字号与粗细根据术语在《{paperTitleZh}》正文及批注中的出现频次与核心权重计算；点击任意术语即可联动检索 arXiv 数据库中的其他相关论文。
          </p>
        </div>

        <div
          role="group"
          aria-label="按知识层级筛选术语词云"
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md shrink-0"
        >
          {(
            [
              { id: 'ALL', label: `全部术语 (${allCloudItems.length})` },
              { id: 'K4', label: 'K4 原创' },
              { id: 'K3', label: 'K3 缺口' },
              { id: 'K2', label: 'K2 相关' },
              { id: 'K1', label: 'K1 基础' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeLevelFilter(tab.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cloudLevelFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 5 Cols: Typographic High-Frequency Physics Word Cloud */}
        <div className="lg:col-span-5 flex flex-col justify-between space-y-3">
          <div
            data-testid="terminology-word-cloud"
            className="flex-1 bg-slate-50/80 border border-slate-200 rounded-md p-6 min-h-[260px] flex flex-wrap items-baseline justify-center content-center gap-x-4 gap-y-3"
          >
            {visibleCloudItems.length === 0 ? (
              <div className="text-xs text-slate-500 text-center py-8">
                {allCloudItems.length === 0
                  ? '当前文稿尚未提取到足够的高频物理术语。'
                  : `当前筛选层级（${cloudLevelFilter}）下暂无术语，请切换至「全部术语」。`}
              </div>
            ) : (
              visibleCloudItems.map((item) => {
                const isSelected = selectedCloudItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectCloudTerm(item)}
                    aria-pressed={isSelected}
                    aria-label={`检索术语「${item.termZh} (${item.termEn})」的 arXiv 相关论文，全文出现 ${item.frequency} 次`}
                    className={`inline-flex items-baseline gap-1 px-2 py-0.5 rounded transition-colors cursor-pointer ${getCloudTermTypographyClass(
                      item.fontSizePx,
                      item.fontWeight
                    )} ${getCloudTermColorClass(item.knowledgeLevel, isSelected)}`}
                    title={`${item.termZh}（${item.termEn}）· 全文 ${item.frequency} 次 · ${item.knowledgeLevel}`}
                  >
                    <span>{item.termZh}</span>
                    <span
                      className={`text-[11px] font-mono-tabular ${
                        isSelected ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      {item.frequency}×
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono-tabular px-1">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-blue-700 font-medium">K4 论文原创</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 font-medium">K3 知识缺口</span>
              <span aria-hidden="true">·</span>
              <span className="text-indigo-700 font-medium">K2 相关接触</span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-700 font-medium">K1 已知基础</span>
            </div>
            <span>角标 N× 为全文出现频次</span>
          </div>
        </div>

        {/* Right 7 Cols: Linked arXiv Related Papers Panel */}
        <div
          data-testid="arxiv-term-results"
          className="lg:col-span-7 bg-slate-50/50 border border-slate-200 rounded-md p-5 flex flex-col justify-between space-y-4"
        >
          {!selectedCloudItem ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-4">
              <div className="w-10 h-10 rounded-full bg-white border border-slate-200 text-slate-700 flex items-center justify-center">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="space-y-1.5 max-w-md">
                <h3 className="text-sm font-semibold text-slate-900">
                  点击左侧词云中的任意物理术语，检索 arXiv 关联文献
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  系统将自动以规范英文术语向 arXiv 官方数据库发起检索（并自动排除当前精读论文自身），为您筛选综述与相关前沿论文作为背景补充。
                </p>
              </div>
              {topFrequencyItems.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <span className="text-xs text-slate-500">高频术语快速检索：</span>
                  {topFrequencyItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectCloudTerm(item)}
                      className="px-3 py-1.5 text-xs font-medium bg-white hover:bg-blue-50 text-slate-800 hover:text-blue-700 border border-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {item.termZh} ({item.frequency}×)
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="pb-3 border-b border-slate-200 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-slate-900">
                    {selectedCloudItem.termZh}
                    {selectedCloudItem.termEn && (
                      <span className="font-mono-tabular font-normal text-slate-600 ml-1">
                        （{selectedCloudItem.termEn}）
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono-tabular text-slate-500">
                    <span>频次：{selectedCloudItem.frequency} 次</span>
                    <span aria-hidden="true"> · </span>
                    <span>首次出现：{selectedCloudItem.firstAppearanceSection}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-semibold text-slate-900">
                      {selectedCloudItem.knowledgeLevel}
                    </span>
                  </div>
                </div>
                {selectedCloudItem.definitionSummary && (
                  <p className="text-xs text-slate-600 leading-relaxed">
                    <MixedAcademicText text={selectedCloudItem.definitionSummary} />
                  </p>
                )}
              </div>

              {isSearchingArxivTerm && (
                <div className="py-10 flex items-center justify-center gap-2.5 text-xs text-slate-600">
                  <RefreshCw className="w-4 h-4 animate-spin text-blue-600" />
                  <span>
                    正在实时检索 arXiv 数据库中与「
                    {selectedCloudItem.termEn || selectedCloudItem.termZh}」相关的其他论文...
                  </span>
                </div>
              )}

              {!isSearchingArxivTerm && arxivTermError && (
                <DiagnosticAlert
                  variant="error"
                  title="arXiv 术语关联检索失败"
                  message={arxivTermError}
                  retryLabel="重试检索"
                  isRetrying={isSearchingArxivTerm}
                  onRetry={() => onSelectCloudTerm(selectedCloudItem)}
                />
              )}

              {!isSearchingArxivTerm && arxivTermResult && (
                <div className="space-y-3.5">
                  <div className="p-3.5 bg-white border border-slate-200 rounded text-xs text-slate-700 leading-relaxed">
                    <span className="font-semibold text-slate-900 mr-1">背景补充导读：</span>
                    <MixedAcademicText text={arxivTermResult.backgroundGuideZh} />
                  </div>

                  {arxivTermResult.papers.length === 0 ? (
                    <div className="p-4 bg-white border border-slate-200 rounded text-xs text-slate-600 flex flex-wrap items-center justify-between gap-3">
                      <span>未直接返回其他独立条目，您可以前往 arXiv 官网检索更多文献。</span>
                      <a
                        href={`https://arxiv.org/search/?query=${encodeURIComponent(
                          arxivTermResult.searchQueryUsed
                        )}&searchtype=all`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                      >
                        <span>在 arXiv 官网检索「{arxivTermResult.searchQueryUsed}」</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-white max-h-[380px] overflow-y-auto">
                      {arxivTermResult.papers.map((paper) => {
                        const safeAbsUrl = sanitizeExternalUrl(paper.absUrl);
                        const safePdfUrl = sanitizeExternalUrl(paper.pdfUrl);
                        return (
                          <article key={paper.arxivId} className="p-3.5 space-y-1.5">
                            <div className="flex items-start justify-between gap-3">
                              <h4 className="text-xs sm:text-sm font-semibold text-slate-900 leading-snug">
                                {paper.title}
                              </h4>
                              <div className="flex items-center gap-2.5 shrink-0 text-xs">
                                {safeAbsUrl && (
                                  <a
                                    href={safeAbsUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-blue-600 hover:underline whitespace-nowrap"
                                  >
                                    <span>摘要页</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                {safePdfUrl && (
                                  <a
                                    href={safePdfUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 hover:underline whitespace-nowrap"
                                  >
                                    <FileText className="w-3 h-3" />
                                    <span>PDF</span>
                                  </a>
                                )}
                              </div>
                            </div>

                            <div className="text-[11px] font-mono-tabular text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span>arXiv:{paper.arxivId}</span>
                              <span aria-hidden="true">·</span>
                              <span>分类：{paper.primaryCategory}</span>
                              {paper.publishedDate && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{paper.publishedDate}</span>
                                </>
                              )}
                              {paper.authors.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate max-w-[260px]">
                                    {paper.authors.slice(0, 3).join(', ')}
                                    {paper.authors.length > 3 ? ' et al.' : ''}
                                  </span>
                                </>
                              )}
                            </div>

                            {paper.abstractSummary && (
                              <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                                {paper.abstractSummary}
                              </p>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
