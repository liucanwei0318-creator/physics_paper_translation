import React from 'react';
import { ActiveWorkspaceTab } from '../../types/physics';
import { ArrowRight, BookOpen, FileText, History } from 'lucide-react';

interface EmptyStageGateCardProps {
  variant: 'translation' | 'verification';
  savedPapersCount: number;
  onSelectTab: (tab: ActiveWorkspaceTab) => void;
  onOpenHistoryModal?: () => void;
}

/** Shared empty-state workflow gate card displayed in Tab 3 (translation) and Tab 4 (verification). */
export const EmptyStageGateCard: React.FC<EmptyStageGateCardProps> = ({
  variant,
  savedPapersCount,
  onSelectTab,
  onOpenHistoryModal,
}) => {
  if (variant === 'verification') {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-10 text-center max-w-2xl mx-auto space-y-5 my-8">
        <div className="space-y-2">
          <div className="text-xs font-mono-tabular text-slate-500">
            术语统一对照表与联网文献真实性核验
          </div>
          <h2 className="text-xl font-bold text-slate-900">
            完成论文翻译后即可查看术语统一表与文献核验清单
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            当您完成论文预分析确认并生成中文深度批注文稿后，此处将自动汇总全文「中文术语（English Term）」首次出现位置、K1–K4 动态反馈审计日志及 arXiv / CrossRef 文献核验状态。
          </p>
        </div>
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={() => onSelectTab('pre_analysis')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md transition-colors cursor-pointer"
          >
            <span>前往导入待译论文</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-10 text-center max-w-2xl mx-auto space-y-5 my-8">
      <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
        <FileText className="w-5 h-5" />
      </div>
      <div className="space-y-2">
        <div className="text-xs font-mono-tabular text-blue-600 font-semibold">
          工作流门控：未经预分析确认，不直接开始全文翻译
        </div>
        <h2 className="text-xl font-bold text-slate-900">
          尚未生成中文深度翻译与精准批注文稿
        </h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          根据您的工作流规范，请先在「1. 知识背景建模」中录入您读过的教材/论文，随后在「2. 论文预分析与缺口」中导入待译英文论文并点击确认预分析方案。
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => onSelectTab('knowledge')}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-md transition-colors cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>前往 1. 知识背景建模</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('pre_analysis')}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md transition-colors cursor-pointer"
        >
          <span>前往 2. 导入论文并执行预分析</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        {savedPapersCount > 0 && onOpenHistoryModal && (
          <button
            type="button"
            onClick={onOpenHistoryModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>从历史论文库加载 ({savedPapersCount})</span>
          </button>
        )}
      </div>
    </section>
  );
};
