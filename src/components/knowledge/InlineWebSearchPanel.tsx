import React from 'react';
import { WebGroundingSource } from '../../types/physics';
import { sanitizeExternalUrl } from '../../utils/urlSafety';
import { MixedAcademicText } from '../LatexRenderer';
import { ExternalLink, RefreshCw, Search } from 'lucide-react';

interface InlineWebSearchPanelProps {
  searchMode: 'textbook' | 'paper' | 'concept';
  onChangeSearchMode: (mode: 'textbook' | 'paper' | 'concept') => void;
  webQuery: string;
  onChangeWebQuery: (query: string) => void;
  isSearchingWeb: boolean;
  webSearchError: string | null;
  webSearchResult: {
    synthesis: string;
    sources: WebGroundingSource[];
  } | null;
  onSubmitSearch: (e: React.FormEvent) => void;
  onUseSourceInForm: (source: WebGroundingSource) => void;
}

const SEARCH_MODE_TABS = [
  { id: 'textbook', label: '教材目录' },
  { id: 'paper', label: 'arXiv / DOI' },
  { id: 'concept', label: '物理概念' },
] as const;

/** Inline OpenLibrary / CrossRef / arXiv search widget embedded in Stage 1 material entry form. */
export const InlineWebSearchPanel: React.FC<InlineWebSearchPanelProps> = ({
  searchMode,
  onChangeSearchMode,
  webQuery,
  onChangeWebQuery,
  isSearchingWeb,
  webSearchError,
  webSearchResult,
  onSubmitSearch,
  onUseSourceInForm,
}) => {
  return (
    <div
      data-testid="inline-web-search-panel"
      className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-3"
    >
      <form onSubmit={onSubmitSearch} className="space-y-2.5">
        <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-md">
          {SEARCH_MODE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSearchMode(tab.id)}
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
            onChange={(e) => onChangeWebQuery(e.target.value)}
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
                    onClick={() => onUseSourceInForm(src)}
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
  );
};
