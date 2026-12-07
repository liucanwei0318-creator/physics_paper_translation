import React, { useState } from 'react';
import { ImageIcon, Maximize2, MessageSquare, Minimize2 } from 'lucide-react';
import type { PaperFigureItem } from '../../types/physics';
import { sanitizeInlineFigureImageUrl } from '../../utils/urlSafety';
import { MixedAcademicText } from '../LatexRenderer';

interface ManuscriptFigureCardProps {
  figure: PaperFigureItem;
  sectionNumber: string;
  paragraphIndex: number;
  onAskAboutFigure?: (figure: PaperFigureItem) => void;
}

/** Renders an extracted ar5iv / PDF physics diagram inline inside the translated manuscript. */
export const ManuscriptFigureCard: React.FC<ManuscriptFigureCardProps> = ({
  figure,
  sectionNumber,
  paragraphIndex,
  onAskAboutFigure,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showOriginalCaption, setShowOriginalCaption] = useState(false);
  const [hasLoadError, setHasLoadError] = useState(false);

  const safeImageUrl = sanitizeInlineFigureImageUrl(figure.imageUrl);
  if (!safeImageUrl) return null;

  const hasZhCaption =
    Boolean(figure.captionZh && figure.captionZh.trim()) &&
    figure.captionZh!.trim() !== figure.captionEn.trim();

  return (
    <figure
      data-testid={`manuscript-figure-${figure.figureNumber}`}
      onClick={(e) => e.stopPropagation()}
      className="my-4 border border-slate-200 bg-slate-50/70 rounded-lg overflow-hidden"
    >
      <div className="px-3.5 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-mono-tabular">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 text-white font-semibold">
            <ImageIcon className="w-3 h-3" />
            <span>图 {figure.figureNumber}</span>
          </span>
          <span className="text-slate-500">
            {figure.sourceKind === 'ar5iv' ? 'ar5iv 原版论文插图' : 'PDF 提取原版插图'}
          </span>
          <span className="text-slate-400">· §{sectionNumber}.{paragraphIndex}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onAskAboutFigure && (
            <button
              type="button"
              onClick={() => onAskAboutFigure(figure)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              <MessageSquare className="w-3 h-3" />
              <span>结合此图向伴读导师提问</span>
            </button>
          )}
          {!hasLoadError && (
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              aria-label={isExpanded ? '还原插图尺寸' : '放大查看插图'}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              {isExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
              <span>{isExpanded ? '收起大图' : '放大看图'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-3 sm:p-4 bg-white flex justify-center">
        {hasLoadError ? (
          <div className="py-6 px-4 text-center text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-300 rounded w-full">
            原版插图资源暂无法直接加载（已保留图注核对）。
          </div>
        ) : (
          <img
            src={safeImageUrl}
            alt={`图 ${figure.figureNumber}: ${figure.captionZh || figure.captionEn}`}
            loading="lazy"
            onClick={() => setIsExpanded((prev) => !prev)}
            onError={() => setHasLoadError(true)}
            className={`object-contain rounded border border-slate-100 bg-white cursor-zoom-in transition-all ${
              isExpanded ? 'max-h-[680px] w-full' : 'max-h-[340px] max-w-full'
            }`}
          />
        )}
      </div>

      <figcaption className="px-4 py-2.5 bg-slate-50/90 border-t border-slate-200 text-xs text-slate-700 leading-relaxed space-y-1">
        <div>
          <span className="font-semibold text-slate-900 mr-1.5">图 {figure.figureNumber} 说明：</span>
          <MixedAcademicText text={figure.captionZh || figure.captionEn} />
        </div>
        {hasZhCaption && (
          <div>
            <button
              type="button"
              onClick={() => setShowOriginalCaption((prev) => !prev)}
              className="text-[11px] text-slate-500 hover:text-slate-800 underline cursor-pointer"
            >
              {showOriginalCaption ? '隐藏英文原图注' : '核对英文原图注'}
            </button>
            {showOriginalCaption && (
              <div className="mt-1 p-2 bg-white border border-slate-200 rounded font-mono-tabular text-[11px] text-slate-600">
                <MixedAcademicText text={figure.captionEn} />
              </div>
            )}
          </div>
        )}
      </figcaption>
    </figure>
  );
};
