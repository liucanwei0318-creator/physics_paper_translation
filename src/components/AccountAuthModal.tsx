import React, { useState } from 'react';
import type { AuthUserProfile, CloudSyncState } from '../types/physics';
import {
  loginAccount,
  registerAccount,
  type AuthResponsePayload,
  type PersistenceBackendMode,
} from '../utils/authClient';
import { useModalEscape } from '../hooks/useModalEscape';
import {
  CheckCircle2,
  Cloud,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';

interface AccountAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  authUser: AuthUserProfile | null;
  cloudSyncState: CloudSyncState;
  lastCloudSyncAt: string | null;
  cloudSyncError: string | null;
  persistenceMode: PersistenceBackendMode;
  archivedPapersCount: number;
  materialsCount: number;
  onAuthenticated: (payload: AuthResponsePayload) => Promise<void>;
  onLogout: () => Promise<void>;
  onSyncNow: () => Promise<unknown>;
  onOpenHistoryModal: () => void;
}

/** Account login / registration and cross-device automatic cloud document sync modal. */
export const AccountAuthModal: React.FC<AccountAuthModalProps> = ({
  isOpen,
  onClose,
  authUser,
  cloudSyncState,
  lastCloudSyncAt,
  cloudSyncError,
  persistenceMode,
  archivedPapersCount,
  materialsCount,
  onAuthenticated,
  onLogout,
  onSyncNow,
  onOpenHistoryModal,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [accountId, setAccountId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useModalEscape(isOpen, onClose);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const cleanAccount = accountId.trim();
    if (!cleanAccount) {
      setFormError('请输入账号（邮箱或用户名）。');
      return;
    }
    if (password.length < 6) {
      setFormError('密码长度至少为 6 位。');
      return;
    }
    if (mode === 'register' && password !== confirmPassword) {
      setFormError('两次输入的密码不一致，请重新核对。');
      return;
    }

    setSubmitting(true);
    try {
      const result =
        mode === 'register'
          ? await registerAccount({
              accountId: cleanAccount,
              password,
              displayName: displayName.trim() || undefined,
            })
          : await loginAccount({
              accountId: cleanAccount,
              password,
            });
      await onAuthenticated(result);
      setPassword('');
      setConfirmPassword('');
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full max-h-[88vh] flex flex-col shadow-lg overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-blue-600 shrink-0" />
            <h2 id="account-auth-modal-title" className="text-base font-bold text-slate-900">
              {authUser ? '云端账号与跨设备文档同步' : '登录 / 注册账号（云端同步文稿）'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭账号窗口"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {authUser ? (
            <div data-testid="account-logged-in-panel" className="space-y-4 text-xs">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 truncate">
                      {authUser.displayName}
                    </div>
                    <div className="font-mono-tabular text-slate-500 truncate">
                      {authUser.accountId}
                    </div>
                  </div>
                  <span
                    data-testid="account-sync-badge"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium shrink-0 ${
                      cloudSyncState === 'syncing'
                        ? 'bg-blue-100 text-blue-800'
                        : cloudSyncState === 'error'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {cloudSyncState === 'syncing' ? (
                      <>
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        <span>正在同步...</span>
                      </>
                    ) : cloudSyncState === 'error' ? (
                      <span>同步异常</span>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3 h-3" />
                        <span>云端已自动同步</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-200/80 grid grid-cols-2 gap-2 font-mono-tabular text-slate-700">
                  <div>
                    云端已存论文：<strong>{archivedPapersCount}</strong> 篇
                  </div>
                  <div>
                    知识背景教材：<strong>{materialsCount}</strong> 部
                  </div>
                </div>

                {lastCloudSyncAt && (
                  <div className="text-[11px] text-slate-500 font-mono-tabular">
                    最近云端同步：{new Date(lastCloudSyncAt).toLocaleString('zh-CN')}
                  </div>
                )}

                {cloudSyncError && (
                  <div className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-700">
                    {cloudSyncError}
                  </div>
                )}
              </div>

              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-md text-blue-950 leading-relaxed space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>跨设备自动同步说明</span>
                </div>
                <p className="text-[11px] text-blue-900">
                  在同一账号下，您在电脑、平板或手机端翻译的所有论文、批注、个人知识图谱与伴读对话都会自动汇总留存云端，在另一台设备登录同一账号即可直接查看与继续研读。
                </p>
                <div className="text-[11px] font-mono-tabular text-blue-800 pt-0.5">
                  存储引擎：
                  {persistenceMode === 'upstash-redis-rest'
                    ? 'Upstash Redis 分布式云端存储（跨实例长期持久化）'
                    : '服务端持久化存储（生产环境推荐配置 UPSTASH_REDIS_REST_URL 实现跨容器长期留存）'}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="account-sync-now-btn"
                    disabled={cloudSyncState === 'syncing'}
                    onClick={() => void onSyncNow()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-md cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        cloudSyncState === 'syncing' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>立即双向同步</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenHistoryModal();
                    }}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium rounded-md cursor-pointer"
                  >
                    查看云端论文库 ({archivedPapersCount})
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="account-logout-btn"
                  onClick={() => void onLogout()}
                  className="inline-flex items-center gap-1 px-3 py-2 bg-white hover:bg-rose-50 border border-slate-300 hover:border-rose-300 text-rose-700 font-medium rounded-md cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出登录</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Mode Toggle */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md text-xs font-medium">
                <button
                  type="button"
                  data-testid="auth-tab-login"
                  onClick={() => {
                    setMode('login');
                    setFormError(null);
                  }}
                  className={`py-1.5 rounded flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>登录已有账号</span>
                </button>
                <button
                  type="button"
                  data-testid="auth-tab-register"
                  onClick={() => {
                    setMode('register');
                    setFormError(null);
                  }}
                  className={`py-1.5 rounded flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    mode === 'register'
                      ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>注册新账号</span>
                </button>
              </div>

              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-md text-[11px] text-blue-950 leading-relaxed">
                登录后，当前浏览器中已翻译的论文与教材范围将自动合并保存至您的云端账号；之后在任何新设备登录同一账号，打开即可看到全部历史翻译文稿。
              </div>

              <form onSubmit={handleSubmit} className="space-y-3 text-xs">
                <div>
                  <label
                    htmlFor="auth-account-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    账号（邮箱或用户名，支持 3–64 位字母/数字） *
                  </label>
                  <input
                    id="auth-account-input"
                    data-testid="auth-account-input"
                    type="text"
                    autoComplete="username"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    placeholder="例如：physicist@example.com 或 liucw_physics"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-displayname-input"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      显示昵称（可选）
                    </label>
                    <input
                      id="auth-displayname-input"
                      data-testid="auth-displayname-input"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="例如：理论物理研读号"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-password-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    密码（至少 6 位） *
                  </label>
                  <input
                    id="auth-password-input"
                    data-testid="auth-password-input"
                    type="password"
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入登录密码..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-confirm-password-input"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      确认密码 *
                    </label>
                    <input
                      id="auth-confirm-password-input"
                      data-testid="auth-confirm-password-input"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="再次输入密码以确认..."
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                )}

                {formError && (
                  <div
                    data-testid="auth-error-msg"
                    className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-700 font-medium"
                  >
                    {formError}
                  </div>
                )}

                <button
                  type="submit"
                  data-testid="auth-submit-btn"
                  disabled={submitting}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold rounded-md transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {submitting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : mode === 'register' ? (
                    <UserPlus className="w-3.5 h-3.5" />
                  ) : (
                    <LogIn className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {submitting
                      ? '正在连接云端账号...'
                      : mode === 'register'
                      ? '注册并立即同步云端文档'
                      : '登录并自动拉取云端文档'}
                  </span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
