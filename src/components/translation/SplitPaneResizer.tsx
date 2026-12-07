import React from 'react';
import {
  DEFAULT_MANUSCRIPT_WIDTH_PERCENT,
  MIN_MANUSCRIPT_WIDTH_PERCENT,
  MAX_MANUSCRIPT_WIDTH_PERCENT,
} from '../../utils/annotationSettings';
import { GripVertical } from 'lucide-react';

interface SplitPaneResizerProps {
  leftPanePercent: number;
  isDraggingSplit: boolean;
  onStartDragging: () => void;
  onUpdateWidth: (nextRaw: number) => void;
}

/** Sticky vertical drag separator between the manuscript column and the AI companion panel. */
export const SplitPaneResizer: React.FC<SplitPaneResizerProps> = ({
  leftPanePercent,
  isDraggingSplit,
  onStartDragging,
  onUpdateWidth,
}) => {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整论文批注文稿与 AI 导读栏宽度比例"
      aria-valuenow={leftPanePercent}
      aria-valuemin={MIN_MANUSCRIPT_WIDTH_PERCENT}
      aria-valuemax={MAX_MANUSCRIPT_WIDTH_PERCENT}
      tabIndex={0}
      onMouseDown={(e) => {
        e.preventDefault();
        onStartDragging();
      }}
      onTouchStart={() => {
        onStartDragging();
      }}
      onDoubleClick={() => onUpdateWidth(DEFAULT_MANUSCRIPT_WIDTH_PERCENT)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onUpdateWidth(leftPanePercent - 2);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          onUpdateWidth(leftPanePercent + 2);
        } else if (e.key === 'Home') {
          e.preventDefault();
          onUpdateWidth(MIN_MANUSCRIPT_WIDTH_PERCENT);
        } else if (e.key === 'End') {
          e.preventDefault();
          onUpdateWidth(MAX_MANUSCRIPT_WIDTH_PERCENT);
        }
      }}
      title="左右拖动可自由调整论文批注与 AI 导读栏宽度（双击恢复默认 58:42）"
      className="hidden lg:flex lg:sticky lg:top-20 lg:self-start lg:h-[calc(100vh-6.25rem)] lg:max-h-[820px] lg:w-5 lg:shrink-0 flex-col items-center justify-center cursor-col-resize group select-none focus:outline-none"
    >
      <div
        className={`w-0.5 h-full rounded-full transition-colors ${
          isDraggingSplit
            ? 'bg-blue-600'
            : 'bg-slate-200/80 group-hover:bg-blue-400 group-focus:bg-blue-500'
        }`}
      />
      <div
        className={`absolute top-1/2 -translate-y-1/2 flex flex-col items-center gap-1 px-1 py-2.5 rounded-md border shadow-2xs transition-colors ${
          isDraggingSplit
            ? 'bg-blue-600 text-white border-blue-600'
            : 'bg-white text-slate-500 border-slate-300 group-hover:border-blue-400 group-hover:text-blue-600 group-focus:border-blue-500'
        }`}
      >
        <GripVertical className="w-3.5 h-3.5" />
      </div>
      <div
        className={`absolute top-6 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono-tabular whitespace-nowrap shadow-xs pointer-events-none transition-opacity ${
          isDraggingSplit ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus:opacity-100'
        }`}
      >
        {leftPanePercent}% : {100 - leftPanePercent}%
      </div>
    </div>
  );
};
