import React from 'react';
import { ChapterScopeItem } from '../../types/physics';
import { analyzeMaterialScopeDeterministically } from '../../utils/scopeParser';
import { MixedAcademicText } from '../LatexRenderer';
import { RefreshCw, Search } from 'lucide-react';

type LiveScopePreviewResult = ReturnType<typeof analyzeMaterialScopeDeterministically> & {
  tocSourceDescription?: string;
  matchedCatalog?: { canonicalTitle: string } | null;
};

interface LiveScopePreviewBoxProps {
  title: string;
  liveScopePreview: LiveScopePreviewResult;
  showCustomTocEditor: boolean;
  onToggleCustomTocEditor: () => void;
  customTocText: string;
  onChangeCustomTocText: (nextText: string) => void;
  onTogglePreviewChapter: (chapterNumber: number, currentStatus: ChapterScopeItem['status']) => void;
  isFetchingToc: boolean;
  onFetchBookToc: () => void;
}

/** Real-time scope parsing preview, custom TOC editor, and chapter K1–K3 toggle list. */
export const LiveScopePreviewBox: React.FC<LiveScopePreviewBoxProps> = ({
  title,
  liveScopePreview,
  showCustomTocEditor,
  onToggleCustomTocEditor,
  customTocText,
  onChangeCustomTocText,
  onTogglePreviewChapter,
  isFetchingToc,
  onFetchBookToc,
}) => {
  return (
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
            onClick={onToggleCustomTocEditor}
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
          <label
            htmlFor="custom-toc-textarea"
            className="block text-[11px] font-semibold text-slate-800"
          >
            粘贴或编辑《{title.trim() || '当前书籍'}》真实章节目录（每行一章，系统将立即按此目录生成逐章 K1–K3 校准列表）：
          </label>
          <textarea
            id="custom-toc-textarea"
            rows={5}
            value={customTocText}
            onChange={(e) => onChangeCustomTocText(e.target.value)}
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
                onClick={() => onTogglePreviewChapter(ch.chapterNumber, ch.status)}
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
              onClick={onFetchBookToc}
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
  );
};
