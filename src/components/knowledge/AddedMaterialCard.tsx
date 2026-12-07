import React from 'react';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import type { ChapterScopeItem, ReadingMaterial } from '../../types/physics';
import { MixedAcademicText } from '../LatexRenderer';

interface AddedMaterialCardProps {
  material: ReadingMaterial;
  isChaptersExpanded: boolean;
  onToggleExpand: () => void;
  onUpdateBreakdown: (materialId: string, newBreakdown: ChapterScopeItem[]) => void;
  onRemoveMaterial: (id: string) => void;
}

/** Renders one recorded reading material card with its interactive K1/K2/K3 chapter table. */
export const AddedMaterialCard: React.FC<AddedMaterialCardProps> = ({
  material: mat,
  isChaptersExpanded,
  onToggleExpand,
  onUpdateBreakdown,
  onRemoveMaterial,
}) => {
  return (
    <article className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-100">
        <div className="space-y-1">
          <div className="text-xs font-mono-tabular text-slate-500">
            <span>{mat.domain}</span>
            <span aria-hidden="true"> · </span>
            <span>{mat.editionOrYear}</span>
          </div>
          <h3 className="text-base font-bold text-slate-900">{mat.title}</h3>
          <div className="text-xs text-slate-600">
            作者：{mat.authors} · {mat.depthRating}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onRemoveMaterial(mat.id)}
          aria-label={`移除阅读材料 ${mat.title}`}
          className="p-1.5 text-slate-400 hover:text-rose-600 rounded transition-colors cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-3 text-xs">
        <div className="p-3 bg-blue-50/50 border border-blue-200 rounded-md space-y-1">
          <div>
            <span className="font-semibold text-slate-900">您录入的原始范围：</span>
            <span className="text-slate-800 ml-1">{mat.readScope}</span>
          </div>
          {mat.parsedScopeSummary && (
            <div className="text-blue-900 font-medium">
              系统精确解析结果：{mat.parsedScopeSummary}
            </div>
          )}
        </div>

        {mat.chapterBreakdown && mat.chapterBreakdown.length > 0 && (
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="bg-slate-50 px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-slate-200">
              <span className="font-semibold text-slate-900">
                章节级阅读范围映射表（点击右侧状态按钮可逐章切换 K1/K2/K3）
              </span>
              <button
                type="button"
                onClick={onToggleExpand}
                className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span>{isChaptersExpanded ? '收起章节表' : '展开全部章节'}</span>
                {isChaptersExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {isChaptersExpanded && (
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {mat.chapterBreakdown.map((ch) => (
                  <div
                    key={ch.chapterNumber}
                    className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      ch.status === 'mastered_k1'
                        ? 'bg-emerald-50/30'
                        : ch.status === 'partial_k2'
                        ? 'bg-blue-50/30'
                        : 'bg-white'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="font-semibold text-slate-900">
                        <span className="font-mono-tabular mr-1.5">
                          第 {ch.chapterNumber} 章
                        </span>
                        <MixedAcademicText text={ch.chapterTitleZh} />
                        {ch.chapterTitleEn && (
                          <span className="font-normal text-slate-500 ml-1.5">
                            ({ch.chapterTitleEn})
                          </span>
                        )}
                      </div>
                      <div className="text-slate-600">
                        核心内容：<MixedAcademicText text={ch.coreConcepts.join(' · ')} />
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 bg-slate-100 p-0.5 rounded">
                      {(
                        [
                          { id: 'mastered_k1', label: '已读 K1' },
                          { id: 'partial_k2', label: '半熟 K2' },
                          { id: 'unread_k3', label: '未读 K3' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            const updated = mat.chapterBreakdown!.map((item) =>
                              item.chapterNumber === ch.chapterNumber
                                ? { ...item, status: opt.id }
                                : item
                            );
                            onUpdateBreakdown(mat.id, updated);
                          }}
                          className={`px-2 py-1 text-[11px] font-mono-tabular rounded transition-colors whitespace-nowrap cursor-pointer ${
                            ch.status === opt.id
                              ? opt.id === 'mastered_k1'
                                ? 'bg-emerald-700 text-white font-semibold'
                                : opt.id === 'partial_k2'
                                ? 'bg-blue-700 text-white font-semibold'
                                : 'bg-amber-700 text-white font-semibold'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div>
          <span className="font-semibold text-emerald-800">
            ● 已学习知识（已读范围明确掌握 → K1 免批注）：
          </span>
          <ul className="mt-1 space-y-1 pl-4 list-disc text-slate-700">
            {mat.explicitMastered.slice(0, 8).map((item, idx) => (
              <li key={idx}>
                <MixedAcademicText text={item} />
              </li>
            ))}
          </ul>
        </div>

        {mat.inferredMastered.length > 0 && (
          <div>
            <span className="font-semibold text-blue-800">
              ▲ 推测掌握 / 半熟知识（仅在复杂障碍处点拨 → K2）：
            </span>
            <ul className="mt-1 space-y-1 pl-4 list-disc text-slate-700">
              {mat.inferredMastered.slice(0, 6).map((item, idx) => (
                <li key={idx}>
                  <MixedAcademicText text={item} />
                </li>
              ))}
            </ul>
          </div>
        )}

        {mat.unlearnedOrSkipped.length > 0 && (
          <div>
            <span className="font-semibold text-amber-800">
              ◆ 未知知识 / 未读章节（严禁默认已掌握 → K3 重点批注）：
            </span>
            <ul className="mt-1 space-y-1 pl-4 list-disc text-slate-700">
              {mat.unlearnedOrSkipped.slice(0, 8).map((item, idx) => (
                <li key={idx}>
                  <MixedAcademicText text={item} />
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 text-slate-600 space-y-1">
          <div>
            <span className="font-medium text-slate-800">涉及数学工具：</span>
            <MixedAcademicText text={mat.mathTools.join('；')} />
          </div>
          {mat.keyTheoremsAndFormulas.length > 0 && (
            <div>
              <span className="font-medium text-slate-800">核心定义/定理/公式：</span>
              <MixedAcademicText text={mat.keyTheoremsAndFormulas.join(' ； ')} />
            </div>
          )}
          <div>
            <span className="font-medium text-slate-800">可支撑理解的物理问题：</span>
            <MixedAcademicText text={mat.supportedPhysicsProblems.join('；')} />
          </div>
        </div>
      </div>
    </article>
  );
};
