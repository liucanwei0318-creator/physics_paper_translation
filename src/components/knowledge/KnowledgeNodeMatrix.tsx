import React, { useState } from 'react';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import type { EpistemicStatus, KnowledgeLevel, KnowledgeNode } from '../../types/physics';
import { LatexBlock, MixedAcademicText } from '../LatexRenderer';

interface KnowledgeNodeMatrixProps {
  knowledgeNodes: KnowledgeNode[];
  levelCounts: Record<KnowledgeLevel, number>;
  onAddCustomNode: (node: KnowledgeNode) => void;
  onRemoveNode: (nodeId: string) => void;
  onUpdateNodeLevel: (nodeId: string, newLevel: KnowledgeLevel, reason: string) => void;
}

/** Interactive K1–K4 knowledge node matrix with level filter tabs and manual node creation. */
export const KnowledgeNodeMatrix: React.FC<KnowledgeNodeMatrixProps> = ({
  knowledgeNodes,
  levelCounts,
  onAddCustomNode,
  onRemoveNode,
  onUpdateNodeLevel,
}) => {
  const [activeLevelFilter, setActiveLevelFilter] = useState<'ALL' | KnowledgeLevel>('ALL');
  const [showCustomNodeForm, setShowCustomNodeForm] = useState(false);
  const [customConceptZh, setCustomConceptZh] = useState('');
  const [customConceptEn, setCustomConceptEn] = useState('');
  const [customLevel, setCustomLevel] = useState<KnowledgeLevel>('K1');

  const filteredNodes =
    activeLevelFilter === 'ALL'
      ? knowledgeNodes
      : knowledgeNodes.filter((n) => n.level === activeLevelFilter);

  const handleAddCustomNodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customConceptZh.trim()) return;
    const epistemicMap: Record<KnowledgeLevel, EpistemicStatus> = {
      K1: '已学习知识',
      K2: '推测掌握知识',
      K3: '未知知识',
      K4: '未知知识',
    };
    const newNode: KnowledgeNode = {
      id: `kn-manual-${Date.now()}`,
      conceptNameZh: customConceptZh.trim(),
      conceptNameEn: customConceptEn.trim() || customConceptZh.trim(),
      level: customLevel,
      epistemicStatus: epistemicMap[customLevel],
      domain: '手动定义节点',
      sourceMaterialIds: [],
      rationale: `用户手动将该概念指定为 ${customLevel}`,
    };
    onAddCustomNode(newNode);
    setCustomConceptZh('');
    setCustomConceptEn('');
    setShowCustomNodeForm(false);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            2.2 个人知识四层分级体系 (K1–K4 节点矩阵)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            您可以点击任意节点的 K1–K4 按钮手动校准掌握程度，或补充单独的知识点。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCustomNodeForm((prev) => !prev)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>手动添加知识节点</span>
          </button>
        </div>
      </div>

      {showCustomNodeForm && (
        <form
          onSubmit={handleAddCustomNodeSubmit}
          className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3 text-xs"
        >
          <div className="font-semibold text-slate-900">手动新增个人知识节点</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="cn-zh" className="block text-slate-700 mb-1">
                概念中文名 *
              </label>
              <input
                id="cn-zh"
                type="text"
                value={customConceptZh}
                onChange={(e) => setCustomConceptZh(e.target.value)}
                placeholder="如：群表示特征标正交定理"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
              />
            </div>
            <div>
              <label htmlFor="cn-en" className="block text-slate-700 mb-1">
                英文术语
              </label>
              <input
                id="cn-en"
                type="text"
                value={customConceptEn}
                onChange={(e) => setCustomConceptEn(e.target.value)}
                placeholder="如：Character Orthogonality"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
              />
            </div>
            <div>
              <label htmlFor="cn-lvl" className="block text-slate-700 mb-1">
                知识层级
              </label>
              <select
                id="cn-lvl"
                value={customLevel}
                onChange={(e) => setCustomLevel(e.target.value as KnowledgeLevel)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
              >
                <option value="K1">K1 基础知识（已熟练掌握）</option>
                <option value="K2">K2 相关知识（接触过但不熟）</option>
                <option value="K3">K3 陌生知识（需重点解释）</option>
                <option value="K4">K4 论文专属知识</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCustomNodeForm(false)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded text-slate-600 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-3 py-1.5 bg-blue-600 text-white font-medium rounded cursor-pointer"
            >
              保存节点
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
        {(
          [
            { id: 'ALL', label: `全部 (${knowledgeNodes.length})` },
            { id: 'K1', label: `K1 基础 (${levelCounts.K1})` },
            { id: 'K2', label: `K2 相关 (${levelCounts.K2})` },
            { id: 'K3', label: `K3 陌生 (${levelCounts.K3})` },
            { id: 'K4', label: `K4 论文专属 (${levelCounts.K4})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveLevelFilter(tab.id)}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeLevelFilter === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
        {filteredNodes.map((node) => (
          <div
            key={node.id}
            className="p-4 space-y-2.5 hover:bg-slate-50/50 transition-colors"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-mono-tabular text-slate-500">
                  <span className="font-semibold text-slate-900">{node.level}</span>
                  <span aria-hidden="true">·</span>
                  <span>{node.epistemicStatus}</span>
                  <span aria-hidden="true">·</span>
                  <span>{node.domain}</span>
                </div>
                <h3 className="text-sm font-bold text-slate-900">
                  {node.conceptNameZh}{' '}
                  <span className="font-normal text-slate-500 text-xs">
                    ({node.conceptNameEn})
                  </span>
                </h3>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded">
                  {(['K1', 'K2', 'K3', 'K4'] as KnowledgeLevel[]).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() =>
                        onUpdateNodeLevel(
                          node.id,
                          lvl,
                          `用户在知识矩阵中手动将「${node.conceptNameZh}」调整为 ${lvl}`
                        )
                      }
                      aria-label={`将 ${node.conceptNameZh} 设为 ${lvl}`}
                      className={`px-2 py-1 text-xs font-mono-tabular rounded transition-colors cursor-pointer ${
                        node.level === lvl
                          ? 'bg-slate-900 text-white font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveNode(node.id)}
                  aria-label={`删除节点 ${node.conceptNameZh}`}
                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {node.formulaLatex && (
              <div className="py-1.5 px-3 bg-slate-50 border border-slate-200/70 rounded text-xs overflow-x-auto">
                <LatexBlock latex={node.formulaLatex} displayMode={false} />
              </div>
            )}

            <p className="text-xs text-slate-600 leading-relaxed">
              <span className="font-medium text-slate-800">判定依据：</span>
              <MixedAcademicText text={node.rationale} />
            </p>

            {node.lastUpdatedReason && (
              <div className="text-xs text-blue-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>动态更新记录：{node.lastUpdatedReason}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
};
