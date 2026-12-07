import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Cpu,
  Activity,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Zap,
  Sparkles,
  SlidersHorizontal,
  Wifi,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import type {
  ActiveWorkspaceTab,
  AnnotationDetailLevel,
  GeminiAccountTier,
  GeminiUsageLogEntry,
  ModelConnectivityProbeResponse,
  ModelConnectivityProbeResult,
  ModelRoutingMode,
  SelectableGeminiModel,
} from '../types/physics';
import {
  GEMINI_MODEL_PROFILES,
  computeQuotaSummary,
  computeOfficialModelQuotas,
  computePacificResetCountdown,
  computeModelRecommendation,
  mapWorkspaceTabToTaskType,
  DEFAULT_DAILY_TOKEN_BUDGET,
  apiFetch,
  loadCustomGeminiApiKey,
  saveCustomGeminiApiKey,
  clearCustomGeminiApiKey,
  type QuotaTaskType,
} from '../utils/quotaTracker';
import {
  ANNOTATION_DETAIL_PROFILES,
  getAnnotationDetailProfile,
} from '../utils/annotationSettings';
import { ModelRecommendationCard } from './ModelRecommendationCard';
import { OfficialQuotaMatrixSection } from './quota/OfficialQuotaMatrixSection';
import { TokenUsageAuditSection } from './quota/TokenUsageAuditSection';
import { useModalEscape } from '../hooks/useModalEscape';

const DETAIL_LEVELS: AnnotationDetailLevel[] = [1, 2, 3, 4, 5];

let cachedModelProbeResponse: ModelConnectivityProbeResponse | null = null;

function formatProbeLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

interface QuotaAndModelModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeWorkspaceTab?: ActiveWorkspaceTab;
  preferredModel: SelectableGeminiModel;
  onChangePreferredModel: (model: SelectableGeminiModel) => void;
  routingMode: ModelRoutingMode;
  onChangeRoutingMode: (mode: ModelRoutingMode) => void;
  accountTier: GeminiAccountTier;
  onChangeAccountTier: (tier: GeminiAccountTier) => void;
  dailyTokenBudget: number;
  onChangeDailyTokenBudget: (budget: number) => void;
  annotationDetailLevel: AnnotationDetailLevel;
  onChangeAnnotationDetailLevel: (level: AnnotationDetailLevel) => void;
  hasActivePaperForRegen?: boolean;
  isTranslatingFull?: boolean;
  onRegenerateWithNewLevel?: () => Promise<void>;
  usageEntries: GeminiUsageLogEntry[];
  onClearUsageEntries: () => void;
  onApiKeyChanged?: () => void;
  hasEffectiveServerOrCustomKey?: boolean;
}

const BUDGET_PRESETS = [
  { label: '100k Tokens / 日（轻量精读）', value: 100_000 },
  { label: '500k Tokens / 日（标准科研，默认）', value: 500_000 },
  { label: '1.5M Tokens / 日（多篇长文连译）', value: 1_500_000 },
  { label: '5M Tokens / 日（课题组高强度）', value: 5_000_000 },
];

function formatCompactTokens(num: number): string {
  if (num >= 1_000_000) {
    const val = num / 1_000_000;
    return `${Number.isInteger(val) ? val : val.toFixed(1)}M`;
  }
  if (num >= 1_000) {
    const val = num / 1_000;
    return `${Number.isInteger(val) ? val : val.toFixed(1)}k`;
  }
  return String(num);
}

function getBarAccentClass(percent: number): string {
  if (percent >= 85) return 'accent-rose-600';
  if (percent >= 65) return 'accent-amber-500';
  return 'accent-blue-600';
}

export const QuotaAndModelModal: React.FC<QuotaAndModelModalProps> = ({
  isOpen,
  onClose,
  activeWorkspaceTab,
  preferredModel,
  onChangePreferredModel,
  routingMode,
  onChangeRoutingMode,
  accountTier,
  onChangeAccountTier,
  dailyTokenBudget,
  onChangeDailyTokenBudget,
  annotationDetailLevel,
  onChangeAnnotationDetailLevel,
  hasActivePaperForRegen = false,
  isTranslatingFull = false,
  onRegenerateWithNewLevel,
  usageEntries,
  onClearUsageEntries,
  onApiKeyChanged,
  hasEffectiveServerOrCustomKey = true,
}) => {
  const [serverEntries, setServerEntries] = useState<GeminiUsageLogEntry[]>([]);
  const [isLoadingServer, setIsLoadingServer] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedTaskType, setSelectedTaskType] = useState<QuotaTaskType>(() =>
    mapWorkspaceTabToTaskType(activeWorkspaceTab)
  );
  const [probeResponse, setProbeResponse] = useState<ModelConnectivityProbeResponse | null>(
    () => cachedModelProbeResponse
  );
  const [isProbingModels, setIsProbingModels] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [customKeyDraft, setCustomKeyDraft] = useState<string>(() => loadCustomGeminiApiKey());
  const [hasSavedCustomKey, setHasSavedCustomKey] = useState<boolean>(() =>
    Boolean(loadCustomGeminiApiKey())
  );
  const [showCustomKeyPlaintext, setShowCustomKeyPlaintext] = useState<boolean>(false);
  const [customKeyNotice, setCustomKeyNotice] = useState<string | null>(null);

  const handleSaveCustomKey = () => {
    const trimmed = customKeyDraft.trim();
    if (!trimmed) {
      clearCustomGeminiApiKey();
      setHasSavedCustomKey(false);
      cachedModelProbeResponse = null;
      setProbeResponse(null);
      setCustomKeyNotice('已清除本地自定义 API Key，恢复使用服务端默认密钥。');
      return;
    }
    if (trimmed.length < 20 || !/^[\x21-\x7E]+$/.test(trimmed)) {
      setCustomKeyNotice('API Key 格式无效（长度需不少于 20 个可见 ASCII 字符）。');
      return;
    }
    saveCustomGeminiApiKey(trimmed);
    setHasSavedCustomKey(true);
    cachedModelProbeResponse = null;
    setProbeResponse(null);
    onApiKeyChanged?.();
    setCustomKeyNotice('● 已在本地浏览器保存自定义 API Key，现在可点击「一键检测连通性」验证。');
  };

  const handleClearCustomKey = () => {
    clearCustomGeminiApiKey();
    setCustomKeyDraft('');
    setHasSavedCustomKey(false);
    cachedModelProbeResponse = null;
    setProbeResponse(null);
    onApiKeyChanged?.();
    setCustomKeyNotice('已移除本地自定义 API Key，恢复使用服务端默认密钥。');
  };

  useModalEscape(isOpen, onClose);

  const handleProbeModelsConnectivity = async () => {
    setIsProbingModels(true);
    setProbeError(null);
    try {
      const resp = await apiFetch('/api/probe-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeoutMs: 20_000 }),
      });
      const data = (await resp.json()) as ModelConnectivityProbeResponse & { error?: string };
      if (!resp.ok || !Array.isArray(data.results)) {
        setProbeError(data.error || `检测请求失败 (HTTP ${resp.status})`);
        return;
      }
      cachedModelProbeResponse = data;
      setProbeResponse(data);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : '连通性检测网络请求失败，请稍后重试。');
    } finally {
      setIsProbingModels(false);
    }
  };

  const probeResultByModel = useMemo(() => {
    const map = new Map<SelectableGeminiModel, ModelConnectivityProbeResult>();
    if (probeResponse?.results) {
      for (const item of probeResponse.results) {
        map.set(item.model, item);
      }
    }
    return map;
  }, [probeResponse]);

  const availableProbedModels = useMemo(
    () =>
      (probeResponse?.results || [])
        .filter((r) => r.ok)
        .sort((a, b) => a.latencyMs - b.latencyMs),
    [probeResponse]
  );

  const fetchServerUsageStats = async () => {
    setIsLoadingServer(true);
    try {
      const resp = await apiFetch('/api/usage-stats');
      if (resp.ok) {
        const data = (await resp.json()) as {
          recentEntries?: GeminiUsageLogEntry[];
        };
        if (Array.isArray(data.recentEntries)) {
          setServerEntries(data.recentEntries);
        }
      }
    } catch {
      // Ignore network error when offline
    } finally {
      setIsLoadingServer(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setNowMs(Date.now());
      setSelectedTaskType(mapWorkspaceTabToTaskType(activeWorkspaceTab));
      fetchServerUsageStats();
    }
  }, [isOpen, usageEntries.length, activeWorkspaceTab]);

  // 1-second live tick while modal is open so 60s rolling RPM/TPM windows and PT midnight countdown stay live
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  // Merge client localStorage entries with server-recorded entries if client ledger is empty
  const effectiveEntries = useMemo(() => {
    if (usageEntries.length > 0) return usageEntries;
    return serverEntries;
  }, [usageEntries, serverEntries]);

  const summary = useMemo(
    () =>
      computeQuotaSummary(
        effectiveEntries,
        dailyTokenBudget || DEFAULT_DAILY_TOKEN_BUDGET
      ),
    [effectiveEntries, dailyTokenBudget]
  );

  const officialModelQuotas = useMemo(
    () => computeOfficialModelQuotas(effectiveEntries, accountTier, nowMs),
    [effectiveEntries, accountTier, nowMs]
  );

  const activeOfficialQuota = useMemo(
    () =>
      officialModelQuotas.find((q) => q.model === preferredModel) || officialModelQuotas[0],
    [officialModelQuotas, preferredModel]
  );

  const recommendation = useMemo(
    () =>
      computeModelRecommendation({
        taskType: selectedTaskType,
        currentPreferredModel: preferredModel,
        summary,
        officialQuotas: officialModelQuotas,
        entries: effectiveEntries,
      }),
    [selectedTaskType, preferredModel, summary, officialModelQuotas, effectiveEntries]
  );

  const resetCountdown = useMemo(() => computePacificResetCountdown(nowMs), [nowMs]);

  if (!isOpen) return null;

  const handleResetAll = async () => {
    onClearUsageEntries();
    try {
      const resp = await apiFetch('/api/usage-stats/reset', { method: 'POST' });
      if (resp.ok) {
        setServerEntries([]);
      }
    } catch {
      // Ignore
    }
  };

  const isNearOfficialLimit =
    activeOfficialQuota.rpdPercent >= 80 ||
    activeOfficialQuota.rpmPercent >= 80 ||
    activeOfficialQuota.tpmPercent >= 80;

  const activeDetailProfile = useMemo(
    () => getAnnotationDetailProfile(annotationDetailLevel),
    [annotationDetailLevel]
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quota-model-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-5"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-3.5 border-b border-slate-200 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <h2 id="quota-model-modal-title" className="text-base font-bold text-slate-900">
                AI 模型、官方配额与批注设置中心
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                统一管理 Gemini 模型切换、批注详略档位 (Lv.1–5)、Google 官方限额与每日 Token 预算
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭额度监控与模型面板"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {/* Unified Annotation Detail Level Control (Merged from SettingsModal) */}
          <section
            data-testid="unified-detail-settings"
            className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 sm:p-4 space-y-2.5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                  <span>全局批注详细程度与公式推导深度（作用于预分析、翻译、思维导图与伴读问答）</span>
                </div>
                <div className="text-[11px] text-slate-600">
                  <span data-testid="settings-detail-badge" className="font-mono-tabular font-semibold text-blue-700 mr-1.5">
                    Lv.{activeDetailProfile.level} {activeDetailProfile.shortLabel}
                  </span>
                  <span aria-hidden="true">·</span>{' '}
                  <span>{activeDetailProfile.academicProfile}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono-tabular text-slate-700">{activeDetailProfile.derivationStepHint}</span>
                </div>
              </div>

              <div
                role="group"
                aria-label="选择批注详细程度档位"
                className="flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-md w-full sm:w-auto max-w-full"
              >
                {DETAIL_LEVELS.map((lvl) => {
                  const prof = ANNOTATION_DETAIL_PROFILES[lvl];
                  const isActive = lvl === annotationDetailLevel;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => onChangeAnnotationDetailLevel(lvl)}
                      aria-pressed={isActive}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-slate-900 text-white font-semibold'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      Lv.{lvl} {prof.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              {activeDetailProfile.annotationDepthSummary}
            </p>
          </section>

          {/* 1. Gemini Model Selector (Gemini 4 Series + Flash-Lite) */}
          <section className="space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>1. 选择 Gemini 模型（Gemini 4 全系列 / Flash-Lite）</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  切换后立即作用于预分析、分节翻译、公式推导导图与伴读问答。
                </p>
              </div>

              {/* Routing Mode Toggle + One-Click Live Connectivity Probe */}
              <div className="flex flex-wrap items-center gap-2 shrink-0 self-start lg:self-center max-w-full">
                <button
                  type="button"
                  data-testid="probe-models-btn"
                  onClick={handleProbeModelsConnectivity}
                  disabled={isProbingModels}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isProbingModels ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wifi className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isProbingModels
                      ? '检测中...'
                      : probeResponse
                      ? '重新检测连通性'
                      : '一键检测连通性'}
                  </span>
                </button>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md max-w-full">
                  <button
                    type="button"
                    onClick={() => onChangeRoutingMode('cascade')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      routingMode === 'cascade'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    智能级联容错
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeRoutingMode('strict')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      routingMode === 'strict'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    严格锁定模型
                  </button>
                </div>
              </div>
            </div>

            {/* Optional BYOK Custom API Key Bar (Browser-Local Only) */}
            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>自定义 Gemini API Key（可选 BYOK · 仅保存在当前浏览器本地存储，不落盘服务端）</span>
                </div>
                <span
                  data-testid="api-key-status-badge"
                  className={`text-[11px] font-mono-tabular font-medium ${
                    hasSavedCustomKey || hasEffectiveServerOrCustomKey
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  }`}
                >
                  {hasSavedCustomKey
                    ? '● 当前已启用本地自定义 Key'
                    : hasEffectiveServerOrCustomKey
                    ? '● 当前使用服务端公共 Key'
                    : '▲ 当前未配置 API Key（本地结构化降级模式）'}
                </span>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    type={showCustomKeyPlaintext ? 'text' : 'password'}
                    value={customKeyDraft}
                    onChange={(e) => {
                      setCustomKeyDraft(e.target.value);
                      setCustomKeyNotice(null);
                    }}
                    placeholder="当公共节点繁忙 (503) 或配额受限 (429) 时，可粘贴您的 Google AI Studio API Key..."
                    aria-label="自定义 Gemini API Key"
                    className="w-full pl-3 pr-8 py-1.5 text-xs font-mono-tabular bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCustomKeyPlaintext((prev) => !prev)}
                    aria-label={showCustomKeyPlaintext ? '隐藏密钥明文' : '显示密钥明文'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showCustomKeyPlaintext ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-end gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleSaveCustomKey}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    保存密钥
                  </button>
                  {hasSavedCustomKey && (
                    <button
                      type="button"
                      onClick={handleClearCustomKey}
                      className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded transition-colors cursor-pointer whitespace-nowrap"
                    >
                      恢复默认
                    </button>
                  )}
                </div>
              </div>
              {customKeyNotice && (
                <div className="text-[11px] text-blue-700 font-medium">{customKeyNotice}</div>
              )}
            </div>

            {/* Live Connectivity Probe Summary Strip */}
            {(isProbingModels || probeError || probeResponse) && (
              <div
                data-testid="probe-models-summary"
                className={`border rounded-md px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                  probeError
                    ? 'bg-rose-50/70 border-rose-200 text-rose-800'
                    : isProbingModels
                    ? 'bg-blue-50/60 border-blue-200 text-blue-900'
                    : availableProbedModels.length > 0
                    ? 'bg-emerald-50/60 border-emerald-200 text-slate-800'
                    : 'bg-amber-50/70 border-amber-200 text-amber-900'
                }`}
              >
                {isProbingModels ? (
                  <div className="flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                    <span>
                      正在绕开级联回退，并行向 Google Gemini API 发送真实探测请求（限时 20s 实测直连延迟，不计入科研 Token 账单）...
                    </span>
                  </div>
                ) : probeError ? (
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span>连通性检测失败：{probeError}</span>
                  </div>
                ) : probeResponse ? (
                  <>
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium">
                        <span
                          className={
                            availableProbedModels.length > 0
                              ? 'text-emerald-700 font-semibold'
                              : 'text-amber-800 font-semibold'
                          }
                        >
                          {availableProbedModels.length > 0
                            ? `● 实测可直连：${availableProbedModels.length}/${probeResponse.results.length} 个模型`
                            : `▲ 当前 Key 暂无可直连模型（0/${probeResponse.results.length}）`}
                        </span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono-tabular text-[11px] text-slate-600">
                          检测时间{' '}
                          {new Date(probeResponse.checkedAt).toLocaleTimeString('zh-CN', {
                            hour12: false,
                          })}
                        </span>
                        {availableProbedModels.length > 0 && (
                          <>
                            <span className="text-slate-400" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-[11px] text-slate-700">
                              可用：
                              {availableProbedModels
                                .map(
                                  (m) =>
                                    `${GEMINI_MODEL_PROFILES[m.model].shortName} (${formatProbeLatency(
                                      m.latencyMs
                                    )})`
                                )
                                .join('、')}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {!probeResponse.hasGeminiKey
                          ? '服务端未配置有效的 GEMINI_API_KEY，请在 Settings > Secrets 中绑定密钥后重新检测。'
                          : probeResponse.results.some((r) => r.status === 'paid_or_quota_429')
                          ? '标示「429 需付费 Key」的模型已确认接入官方接口，绑定开启结算（Billing）的 API Key（Settings > Secrets）即可直连。'
                          : '所有模型已通过当前 API Key 实时探测完成，点击下方卡片可直接切换。'}
                      </p>
                    </div>
                    {availableProbedModels.length > 0 &&
                      !probeResultByModel.get(preferredModel)?.ok && (
                        <button
                          type="button"
                          data-testid="switch-to-fastest-available"
                          onClick={() => onChangePreferredModel(availableProbedModels[0].model)}
                          className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                        >
                          一键切至可用模型 ({GEMINI_MODEL_PROFILES[availableProbedModels[0].model].shortName})
                        </button>
                      )}
                  </>
                ) : null}
              </div>
            )}

            {/* Task & Token Budget Model Recommendation Component */}
            <ModelRecommendationCard
              taskType={selectedTaskType}
              onChangeTaskType={setSelectedTaskType}
              recommendation={recommendation}
              onApplyRecommendedModel={onChangePreferredModel}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {(
                [
                  'gemini-4-hydrogen',
                  'gemini-4-neon',
                  'gemini-4-carbon',
                  'gemini-4-argon',
                  'gemini-3.1-flash-lite',
                ] as SelectableGeminiModel[]
              ).map((modelKey) => {
                const profile = GEMINI_MODEL_PROFILES[modelKey];
                const quotaStat = officialModelQuotas.find((q) => q.model === modelKey)!;
                const probeStat = probeResultByModel.get(modelKey);
                const isSelected = preferredModel === modelKey;
                const isDeepReasoningPro =
                  modelKey === 'gemini-4-neon' ||
                  modelKey === 'gemini-4-carbon' ||
                  modelKey === 'gemini-4-argon';
                return (
                  <button
                    key={modelKey}
                    type="button"
                    data-testid={`select-model-${modelKey}`}
                    onClick={() => onChangePreferredModel(modelKey)}
                    className={`text-left p-4 rounded-lg border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/40 ring-1 ring-blue-600'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                          {isDeepReasoningPro ? (
                            <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                          ) : (
                            <Zap className="w-3.5 h-3.5 text-blue-600" />
                          )}
                          {profile.shortName}
                        </span>
                        <span
                          className={`text-[11px] font-mono-tabular font-semibold ${
                            isSelected ? 'text-blue-700' : 'text-slate-500'
                          }`}
                        >
                          {isSelected ? '● 当前激活' : '点击选用'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-500">
                        {profile.model} · {profile.badgeText}
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed pt-1">
                        {profile.descriptionZh}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 space-y-1">
                      <div>
                        <span className="font-medium text-slate-700">推理深度：</span>
                        {profile.reasoningRating} · <span className="font-medium text-slate-700">速度：</span>
                        {profile.speedRating}
                      </div>
                      <div className="font-mono-tabular text-slate-600">
                        <span className="font-sans font-medium text-slate-700">
                          {accountTier === 'free' ? 'Free 限额：' : 'Tier 1 限额：'}
                        </span>
                        {quotaStat.limits.rpm} RPM · {formatCompactTokens(quotaStat.limits.tpm)} TPM ·{' '}
                        {quotaStat.limits.rpd.toLocaleString()} RPD
                      </div>
                      {probeStat ? (
                        <div
                          data-testid={`probe-status-${modelKey}`}
                          title={probeStat.detailZh}
                          className={`pt-1 border-t border-slate-100 font-mono-tabular text-[11px] leading-snug ${
                            probeStat.ok
                              ? 'text-emerald-700 font-semibold'
                              : probeStat.status === 'paid_or_quota_429' ||
                                probeStat.status === 'timeout'
                              ? 'text-amber-800 font-medium'
                              : 'text-rose-700 font-medium'
                          }`}
                        >
                          {probeStat.ok ? '● ' : probeStat.status === 'paid_or_quota_429' || probeStat.status === 'timeout' ? '▲ ' : '✕ '}
                          {probeStat.statusLabelZh}
                          {probeStat.latencyMs > 0 ? ` · ${formatProbeLatency(probeStat.latencyMs)}` : ''}
                        </div>
                      ) : (
                        accountTier === 'free' &&
                        profile.freeTierWarningZh && (
                          <div
                            data-testid={`model-warning-${modelKey}`}
                            className="text-[11px] font-medium text-amber-800 pt-0.5"
                          >
                            ▲ {profile.freeTierWarningZh}
                          </div>
                        )
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <OfficialQuotaMatrixSection
            accountTier={accountTier}
            onChangeAccountTier={onChangeAccountTier}
            preferredModel={preferredModel}
            onChangePreferredModel={onChangePreferredModel}
            officialModelQuotas={officialModelQuotas}
            resetCountdown={resetCountdown}
            formatCompactTokens={formatCompactTokens}
            getBarAccentClass={getBarAccentClass}
          />

          <TokenUsageAuditSection
            summary={summary}
            dailyTokenBudget={dailyTokenBudget}
            onChangeDailyTokenBudget={onChangeDailyTokenBudget}
            budgetPresets={BUDGET_PRESETS}
            isLoadingServer={isLoadingServer}
            onRefreshServerStats={fetchServerUsageStats}
            effectiveEntries={effectiveEntries}
            onResetAll={handleResetAll}
          />
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            {isNearOfficialLimit || summary.todayBudgetPercent >= 85 ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  {activeOfficialQuota.shortName} 在{' '}
                  {accountTier === 'free' ? 'Free Tier' : 'Tier 1'} 下配额已用较深，建议切换至 Hydrogen / Flash-Lite 或开启智能级联。
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  当前激活：<strong>{GEMINI_MODEL_PROFILES[preferredModel].shortName}</strong> ·{' '}
                  {accountTier === 'free' ? '免费层级 (Free Tier)' : '付费层级 (Tier 1)'} · 批注{' '}
                  <strong>Lv.{annotationDetailLevel}</strong>
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            {hasActivePaperForRegen && onRegenerateWithNewLevel && (
              <button
                type="button"
                disabled={isTranslatingFull}
                onClick={async () => {
                  onClose();
                  await onRegenerateWithNewLevel();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isTranslatingFull ? 'animate-spin' : ''}`} />
                <span>
                  {isTranslatingFull
                    ? '正在重新生成...'
                    : `应用 Lv.${annotationDetailLevel} 重译当前论文`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors cursor-pointer"
            >
              完成并关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
