import React from 'react';
import { AnnotationType } from '../../types/physics';
import {
  MIN_MANUSCRIPT_WIDTH_PERCENT,
  MAX_MANUSCRIPT_WIDTH_PERCENT,
  AnnotationDetailProfile,
} from '../../utils/annotationSettings';
import { Eye, EyeOff, Download, SlidersHorizontal, GripVertical } from 'lucide-react';

interface TranslationToolbarProps {
  visibleAnnotations: number;
  suppressedK1Count: number;
  detailProfile: AnnotationDetailProfile;
  showSuppressedK1: boolean;
  onToggleSuppressedK1: () => void;
  selectedAnnotationType: 'ALL' | AnnotationType;
  onSelectAnnotationType: (nextType: 'ALL' | AnnotationType) => void;
  leftPanePercent: number;
  onUpdateManuscriptWidth: (nextRaw: number) => void;
  onOpenSettings?: () => void;
  onExportDocument: () => void;
}

const ANNOTATION_FILTER_TABS = [
  { id: 'ALL', label: '全部五类精准批注' },
  { id: '理论解释', label: '【理论解释】' },
  { id: '数学推导', label: '【数学推导】' },
  { id: '物理机制', label: '【物理机制】' },
  { id: '前置知识', label: '【前置知识】' },
  { id: '关键辨析', label: '【关键辨析】' },
] as const;

const WIDTH_PRESETS = [
  { pct: 50, label: '50:50 对半' },
  { pct: 58, label: '58:42 默认' },
  { pct: 68, label: '68:32 宽文稿' },
] as const;

/** Top control bar for filtering K1–K4 / 5-type annotations, adjusting split width, and exporting. */
export const TranslationToolbar: React.FC<TranslationToolbarProps> = ({
  visibleAnnotations,
  suppressedK1Count,
  detailProfile,
  showSuppressedK1,
  onToggleSuppressedK1,
  selectedAnnotationType,
  onSelectAnnotationType,
  leftPanePercent,
  onUpdateManuscriptWidth,
  onOpenSettings,
  onExportDocument,
}) => {
  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-mono-tabular text-slate-500">
            <span>纯中文沉浸式精读排版 · 支持按段核对英文原文</span>
            <span aria-hidden="true"> · </span>
            <span>已启用 K1–K4 动态批注过滤</span>
            <span aria-hidden="true"> · </span>
            <span>
              当前显示深度批注 {visibleAnnotations} 条（已自动为您过滤 K1 基础批注 {suppressedK1Count} 条）
            </span>
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            精准批注与版面阅读控制台
          </h2>
        </div>

        <div className="flex flex-wrap items-center lg:justify-end gap-2.5">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="点击打开全局设置，滑动调节批注深度与公式推导详略程度"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>
                批注详略：Lv.{detailProfile.level} {detailProfile.shortLabel}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSuppressedK1}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showSuppressedK1 ? (
              <>
                <EyeOff className="w-3.5 h-3.5" />
                <span>隐藏 K1 已掌握基础批注 ({suppressedK1Count})</span>
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" />
                <span>临时查看被过滤的 K1 批注 ({suppressedK1Count})</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onExportDocument}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 Markdown / LaTeX 完整文稿</span>
          </button>
        </div>
      </div>

      {/* 5 Annotation Types Filter Bar */}
      <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {ANNOTATION_FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectAnnotationType(tab.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                selectedAnnotationType === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-mono-tabular text-slate-500">
            推导真实性标识：【原文推导】作者原式 · 【补充推导】AI 补齐中间步骤 · 【独立核验】条件与量纲检验
          </div>

          <div className="hidden lg:flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1 text-xs text-slate-700">
            <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="font-mono-tabular whitespace-nowrap">
              版面宽度：论文批注 <strong>{leftPanePercent}%</strong> · AI 导读{' '}
              <strong>{100 - leftPanePercent}%</strong>
            </span>
            <input
              type="range"
              aria-label="调整论文批注文稿与 AI 导读版面宽度比例"
              min={MIN_MANUSCRIPT_WIDTH_PERCENT}
              max={MAX_MANUSCRIPT_WIDTH_PERCENT}
              step={1}
              value={leftPanePercent}
              onChange={(e) => onUpdateManuscriptWidth(Number(e.target.value))}
              className="w-24 accent-blue-600 cursor-pointer"
            />
            <div className="flex items-center gap-1 pl-1 border-l border-slate-200">
              {WIDTH_PRESETS.map((preset) => (
                <button
                  key={preset.pct}
                  type="button"
                  onClick={() => onUpdateManuscriptWidth(preset.pct)}
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono-tabular transition-colors cursor-pointer ${
                    leftPanePercent === preset.pct
                      ? 'bg-blue-600 text-white font-semibold'
                      : 'text-slate-600 hover:bg-slate-200/80'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
