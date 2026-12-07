import React from 'react';
import {
  ActiveWorkspaceTab,
  AnnotationDetailLevel,
  AuthUserProfile,
  CloudSyncState,
  SelectableGeminiModel,
} from '../../types/physics';
import { GEMINI_MODEL_PROFILES } from '../../utils/quotaTracker';
import { MixedAcademicText } from '../LatexRenderer';
import { Activity, History, KeyRound, RefreshCw, User, X } from 'lucide-react';

interface WorkspaceHeaderProps {
  activeTab: ActiveWorkspaceTab;
  onSelectTab: (tab: ActiveWorkspaceTab) => void;
  preferredGeminiModel: SelectableGeminiModel;
  todayRequests: number;
  dailyRpdLimit: number;
  annotationDetailLevel: AnnotationDetailLevel;
  savedPapersCount: number;
  authUser: AuthUserProfile | null;
  cloudSyncState: CloudSyncState;
  onOpenAccountModal: () => void;
  onOpenQuotaModal: () => void;
  onOpenHistoryModal: () => void;
  onOpenExportModal: () => void;
  showMissingKeyBanner: boolean;
  onDismissMissingKeyBanner: () => void;
  toastBanner: string | null;
  onDismissToast: () => void;
}

const WORKFLOW_TABS: Array<{
  id: ActiveWorkspaceTab;
  shortLabel: string;
  fullLabel: string;
}> = [
  { id: 'knowledge', shortLabel: '1. 知识建模', fullLabel: '1. 知识背景建模' },
  { id: 'pre_analysis', shortLabel: '2. 预分析', fullLabel: '2. 论文预分析与缺口' },
  { id: 'translation', shortLabel: '3. 批注文稿', fullLabel: '3. 深度翻译与批注文稿' },
  { id: 'verification', shortLabel: '4. 术语核验', fullLabel: '4. 术语与文献核验' },
];

/** Top sticky 3-zone header, missing-API-key onboarding banner, and status toast strip. */
export const WorkspaceHeader: React.FC<WorkspaceHeaderProps> = ({
  activeTab,
  onSelectTab,
  preferredGeminiModel,
  todayRequests,
  dailyRpdLimit,
  annotationDetailLevel,
  savedPapersCount,
  authUser,
  cloudSyncState,
  onOpenAccountModal,
  onOpenQuotaModal,
  onOpenHistoryModal,
  onOpenExportModal,
  showMissingKeyBanner,
  onDismissMissingKeyBanner,
  toastBanner,
  onDismissToast,
}) => {
  const activeModelShortName = GEMINI_MODEL_PROFILES[preferredGeminiModel].shortName;

  return (
    <>
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-3 sm:px-6 py-2 sm:py-3">
        <div className="max-w-[1380px] mx-auto flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 lg:gap-6">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('knowledge');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            PhysicaAnnotate
          </a>

          {/* Zone 2: 4 concise single-line text navigation links */}
          <nav
            aria-label="主工作流导航"
            className="order-3 w-full pt-1.5 border-t border-slate-100 lg:order-none lg:w-auto lg:pt-0 lg:border-t-0 flex items-center justify-between sm:justify-start gap-2 sm:gap-5 text-xs sm:text-sm font-medium text-slate-600 overflow-x-auto"
          >
            {WORKFLOW_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tab.id
                    ? 'text-blue-600 font-semibold underline underline-offset-4 sm:underline-offset-8 decoration-2'
                    : 'hover:text-slate-900'
                }`}
              >
                <span className="xl:hidden">{tab.shortLabel}</span>
                <span className="hidden xl:inline">{tab.fullLabel}</span>
              </button>
            ))}
          </nav>

          {/* Zone 3: Account Sync, AI Model/Quota/Settings Center, History Archive & Primary Export Action */}
          <div className="shrink-0 flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              data-testid="open-account-auth-modal"
              onClick={onOpenAccountModal}
              aria-label={
                authUser
                  ? `已登录账号 ${authUser.displayName}（点击管理跨设备云端同步）`
                  : '登录或注册账号以跨设备云端同步翻译文档'
              }
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {authUser ? (
                <>
                  {cloudSyncState === 'syncing' ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                  ) : (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        cloudSyncState === 'error' ? 'bg-rose-500' : 'bg-emerald-500'
                      }`}
                    />
                  )}
                  <span className="max-w-[60px] sm:max-w-[92px] truncate">
                    {authUser.displayName}
                  </span>
                </>
              ) : (
                <>
                  <User className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="xl:hidden">登录</span>
                  <span className="hidden xl:inline">登录/云同步</span>
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="open-quota-model-modal"
              onClick={onOpenQuotaModal}
              aria-label={`打开 AI 模型、配额与批注设置中心（当前模型 ${activeModelShortName}，今日 RPD ${todayRequests}/${dailyRpdLimit}，批注详略 Lv.${annotationDetailLevel}）`}
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5 text-blue-600" />
              <span>{activeModelShortName}</span>
              <span className="hidden lg:inline font-mono-tabular text-[11px] text-slate-500">
                · {todayRequests}/{dailyRpdLimit.toLocaleString()} RPD · Lv.{annotationDetailLevel}
              </span>
            </button>
            <button
              type="button"
              onClick={onOpenHistoryModal}
              aria-label={`打开历史精读论文库（已归档 ${savedPapersCount} 篇）`}
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden sm:inline">历史论文</span>
              <span className="font-mono-tabular text-[11px] text-slate-600">
                ({savedPapersCount})
              </span>
            </button>
            <button
              type="button"
              onClick={onOpenExportModal}
              className="px-2 sm:px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="sm:hidden">导出</span>
              <span className="hidden sm:inline">导出中文学术文稿</span>
            </button>
          </div>
        </div>
      </header>

      {/* Upfront Missing-API-Key Onboarding Banner */}
      {showMissingKeyBanner && (
        <div
          role="region"
          aria-label="Gemini API Key 配置引导"
          data-testid="missing-key-onboarding-banner"
          className="bg-amber-50/95 border-b border-amber-200 px-3 sm:px-6 py-2.5 text-xs text-amber-950"
        >
          <div className="max-w-[1380px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <KeyRound className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
              <span className="leading-relaxed">
                当前服务端未配置公共{' '}
                <code className="px-1 py-0.5 bg-amber-100 rounded font-mono text-[11px]">
                  GEMINI_API_KEY
                </code>
                （教材目录建模、arXiv 全文抓取与 CrossRef/OpenAlex 文献核验可直接免费使用；如需启用 AI 中文深度翻译、缺口诊断与伴读导师，请填入您个人的 Google AI Studio API Key）。
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
              <button
                type="button"
                onClick={onOpenQuotaModal}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-medium rounded transition-colors whitespace-nowrap cursor-pointer"
              >
                立即配置 Gemini API Key
              </button>
              <button
                type="button"
                onClick={onDismissMissingKeyBanner}
                aria-label="关闭 API Key 引导提示"
                className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Feedback Notification Bar */}
      {toastBanner && (
        <div
          role="status"
          className="bg-slate-900 text-white px-6 py-2.5 text-xs border-b border-slate-800"
        >
          <div className="max-w-[1380px] mx-auto flex items-center justify-between gap-4">
            <span className="min-w-0">
              <MixedAcademicText
                text={toastBanner}
                className="[&_code]:bg-slate-800 [&_code]:text-amber-200 [&_code]:px-1.5 [&_code]:py-0.5"
              />
            </span>
            <button
              type="button"
              onClick={onDismissToast}
              aria-label="关闭通知"
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
