import type {
  GeminiAccountTier,
  GeminiUsageLogEntry,
  SelectableGeminiModel,
} from '../types/physics.ts';
import {
  isSupportedGeminiModel,
  normalizePreferredGeminiModel,
} from './geminiDiagnostics.ts';

import {
  GEMINI_OFFICIAL_LIMITS,
  GEMINI_MODEL_PROFILES,
  QUOTA_TASK_PROFILES,
  type OfficialModelRateLimit,
  type GeminiModelProfile,
  type QuotaTaskType,
  type QuotaTaskProfile,
} from '../data/geminiModelProfiles.ts';

import {
  QUOTA_LEDGER_STORAGE_KEY,
  CUSTOM_GEMINI_API_KEY_STORAGE_KEY,
  DEFAULT_PREFERRED_GEMINI_MODEL,
  DEFAULT_MODEL_ROUTING_MODE,
  MAX_STORED_USAGE_ENTRIES,
  estimateTokensFromText,
  inferStageLabelZhFromEndpoint,
  normalizeUsageLogEntries,
  extractGenerationMetaFromApiPayload,
  shouldRecordGeminiUsage,
  loadCustomGeminiApiKey,
  saveCustomGeminiApiKey,
  clearCustomGeminiApiKey,
  setActiveGeminiModelConfig,
  loadStoredUsageLedger,
  saveStoredUsageLedger,
  appendUsageLogEntry,
  clearStoredUsageLedger,
  subscribeToUsageLedger,
  recordClientUsageFromMeta,
  apiFetch,
  installQuotaFetchInterceptor,
} from './apiClient.ts';

export {
  GEMINI_OFFICIAL_LIMITS,
  GEMINI_MODEL_PROFILES,
  QUOTA_TASK_PROFILES,
  type OfficialModelRateLimit,
  type GeminiModelProfile,
  type QuotaTaskType,
  type QuotaTaskProfile,
  QUOTA_LEDGER_STORAGE_KEY,
  CUSTOM_GEMINI_API_KEY_STORAGE_KEY,
  DEFAULT_PREFERRED_GEMINI_MODEL,
  DEFAULT_MODEL_ROUTING_MODE,
  MAX_STORED_USAGE_ENTRIES,
  estimateTokensFromText,
  inferStageLabelZhFromEndpoint,
  normalizeUsageLogEntries,
  extractGenerationMetaFromApiPayload,
  shouldRecordGeminiUsage,
  loadCustomGeminiApiKey,
  saveCustomGeminiApiKey,
  clearCustomGeminiApiKey,
  setActiveGeminiModelConfig,
  loadStoredUsageLedger,
  saveStoredUsageLedger,
  appendUsageLogEntry,
  clearStoredUsageLedger,
  subscribeToUsageLedger,
  recordClientUsageFromMeta,
  apiFetch,
  installQuotaFetchInterceptor,
};

export const DEFAULT_GEMINI_ACCOUNT_TIER: GeminiAccountTier = 'free';
export const DEFAULT_DAILY_TOKEN_BUDGET = 500_000;

export interface PacificResetCountdown {
  pacificDate: string;
  formattedCountdown: string;
  nextResetBeijingLabel: string;
  msRemaining: number;
}

export interface OfficialModelQuotaStatus {
  model: SelectableGeminiModel;
  shortName: string;
  tier: GeminiAccountTier;
  limits: OfficialModelRateLimit;
  todayRequests: number;
  todayTokens: number;
  lastMinuteRequests: number;
  lastMinuteTokens: number;
  rpdPercent: number;
  rpmPercent: number;
  tpmPercent: number;
}

export interface ModelUsageBreakdownItem {
  model: string;
  shortName: string;
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  percentOfTotalTokens: number;
}

export interface StageUsageBreakdownItem {
  stageLabelZh: string;
  calls: number;
  totalTokens: number;
  percentOfTotalTokens: number;
}

export interface QuotaUsageSummary {
  todayDateUtc: string;
  dailyTokenBudget: number;
  todayCalls: number;
  todayDegradedCalls: number;
  todayPromptTokens: number;
  todayCompletionTokens: number;
  todayTotalTokens: number;
  todayBudgetPercent: number;
  avgLatencyMs: number;
  allTimeCalls: number;
  allTimeTotalTokens: number;
  byModel: ModelUsageBreakdownItem[];
  byStage: StageUsageBreakdownItem[];
}

export function computeQuotaSummary(
  entries: GeminiUsageLogEntry[],
  dailyTokenBudgetInput: number = DEFAULT_DAILY_TOKEN_BUDGET,
  nowIso: string = new Date().toISOString()
): QuotaUsageSummary {
  const safeEntries = Array.isArray(entries) ? entries : [];
  const dailyTokenBudget =
    Number.isFinite(dailyTokenBudgetInput) && dailyTokenBudgetInput >= 10_000
      ? Math.round(dailyTokenBudgetInput)
      : DEFAULT_DAILY_TOKEN_BUDGET;
  const todayDateUtc = nowIso.slice(0, 10);

  let todayCalls = 0;
  let todayDegradedCalls = 0;
  let todayPromptTokens = 0;
  let todayCompletionTokens = 0;
  let todayTotalTokens = 0;
  let latencySum = 0;
  let latencyCount = 0;

  let allTimeCalls = 0;
  let allTimeTotalTokens = 0;

  const modelStatsMap = new Map<
    string,
    { calls: number; promptTokens: number; completionTokens: number; totalTokens: number }
  >([
    ['gemini-4-hydrogen', { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }],
    ['gemini-4-neon', { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }],
    ['gemini-4-carbon', { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }],
    ['gemini-4-argon', { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }],
    ['gemini-3.1-flash-lite', { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }],
  ]);

  const stageStatsMap = new Map<string, { calls: number; totalTokens: number }>();

  for (const e of safeEntries) {
    allTimeCalls += 1;
    allTimeTotalTokens += e.totalTokens;

    const isToday = (e.timestamp || '').slice(0, 10) === todayDateUtc;
    if (isToday) {
      todayCalls += 1;
      if (e.degraded) todayDegradedCalls += 1;
      todayPromptTokens += e.promptTokens;
      todayCompletionTokens += e.completionTokens;
      todayTotalTokens += e.totalTokens;
      if (e.latencyMs > 0) {
        latencySum += e.latencyMs;
        latencyCount += 1;
      }
    }

    const modelKey = e.actualModel || e.requestedModel || 'gemini-4-hydrogen';
    const mStat = modelStatsMap.get(modelKey) || {
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    };
    mStat.calls += 1;
    mStat.promptTokens += e.promptTokens;
    mStat.completionTokens += e.completionTokens;
    mStat.totalTokens += e.totalTokens;
    modelStatsMap.set(modelKey, mStat);

    const stageKey = e.stageLabelZh || inferStageLabelZhFromEndpoint(e.endpoint);
    const sStat = stageStatsMap.get(stageKey) || { calls: 0, totalTokens: 0 };
    sStat.calls += 1;
    sStat.totalTokens += e.totalTokens;
    stageStatsMap.set(stageKey, sStat);
  }

  const denomTokens = Math.max(1, allTimeTotalTokens);
  const byModel: ModelUsageBreakdownItem[] = [...modelStatsMap.entries()].map(([model, stat]) => {
    const profile = GEMINI_MODEL_PROFILES[model as SelectableGeminiModel];
    return {
      model,
      shortName: profile ? profile.shortName : model,
      calls: stat.calls,
      promptTokens: stat.promptTokens,
      completionTokens: stat.completionTokens,
      totalTokens: stat.totalTokens,
      percentOfTotalTokens:
        allTimeTotalTokens > 0 ? Math.round((stat.totalTokens / denomTokens) * 100) : 0,
    };
  });

  const byStage: StageUsageBreakdownItem[] = [...stageStatsMap.entries()]
    .map(([stageLabelZh, stat]) => ({
      stageLabelZh,
      calls: stat.calls,
      totalTokens: stat.totalTokens,
      percentOfTotalTokens:
        allTimeTotalTokens > 0 ? Math.round((stat.totalTokens / denomTokens) * 100) : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const todayBudgetPercent = Math.min(
    100,
    Math.round((todayTotalTokens / Math.max(1, dailyTokenBudget)) * 100)
  );

  return {
    todayDateUtc,
    dailyTokenBudget,
    todayCalls,
    todayDegradedCalls,
    todayPromptTokens,
    todayCompletionTokens,
    todayTotalTokens,
    todayBudgetPercent,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
    allTimeCalls,
    allTimeTotalTokens,
    byModel,
    byStage,
  };
}

export function normalizeGeminiAccountTier(raw: unknown): GeminiAccountTier {
  return raw === 'tier1' ? 'tier1' : 'free';
}

/**
 * Formats a Date or timestamp into YYYY-MM-DD in America/Los_Angeles (Pacific Time),
 * matching Google AI Studio's official RPD daily reset boundary.
 */
export function getPacificDateKey(input: Date | number | string): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const day = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${day}`;
  } catch {
    // Fallback to UTC-8 approximation if ICU timezone unavailable
    return new Date(d.getTime() - 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

function getPacificTimeParts(d: Date): {
  dateKey: string;
  hour: number;
  minute: number;
  second: number;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(d);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const day = parts.find((p) => p.type === 'day')?.value || '01';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value || '0') % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');
    const second = Number(parts.find((p) => p.type === 'second')?.value || '0');
    return { dateKey: `${y}-${m}-${day}`, hour, minute, second };
  } catch {
    const approx = new Date(d.getTime() - 8 * 3600 * 1000);
    return {
      dateKey: approx.toISOString().slice(0, 10),
      hour: approx.getUTCHours(),
      minute: approx.getUTCMinutes(),
      second: approx.getUTCSeconds(),
    };
  }
}

/**
 * Computes exact time remaining until the next 00:00 Pacific Time (PT),
 * accurately handling both PST (-08:00) and PDT (-07:00) transitions.
 */
export function computePacificResetCountdown(nowMs: number = Date.now()): PacificResetCountdown {
  const nowDate = new Date(nowMs);
  const ptNow = getPacificTimeParts(nowDate);
  const secondsIntoDay = ptNow.hour * 3600 + ptNow.minute * 60 + ptNow.second;
  // Approximate next midnight PT first, then refine to exact PT 00:00:00 boundary
  let candidateMs = nowMs + (86400 - secondsIntoDay) * 1000;
  // Step minute-level drift if DST transition crosses 23h or 25h day
  for (let i = 0; i < 3; i++) {
    const check = getPacificTimeParts(new Date(candidateMs));
    if (check.dateKey === ptNow.dateKey) {
      candidateMs += 3600 * 1000;
    } else if (check.hour > 0 || check.minute > 0 || check.second > 0) {
      const overshootSec = check.hour * 3600 + check.minute * 60 + check.second;
      candidateMs -= (overshootSec >= 43200 ? overshootSec - 86400 : overshootSec) * 1000;
    } else {
      break;
    }
  }

  const msRemaining = Math.max(0, candidateMs - nowMs);
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');

  let nextResetBeijingLabel = '北京时间 16:00 / 17:00';
  try {
    const bjParts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(candidateMs));
    nextResetBeijingLabel = `北京时间 ${bjParts}`;
  } catch {
    // Keep default fallback
  }

  return {
    pacificDate: ptNow.dateKey,
    formattedCountdown: `${pad(hrs)}:${pad(mins)}:${pad(secs)}`,
    nextResetBeijingLabel,
    msRemaining,
  };
}

/**
 * Computes per-model real-time official quota usage:
 * - RPD against the current Pacific Time calendar day
 * - RPM & TPM against the rolling 60-second window
 */
export function computeOfficialModelQuotas(
  entries: GeminiUsageLogEntry[],
  tierInput: GeminiAccountTier = DEFAULT_GEMINI_ACCOUNT_TIER,
  nowMs: number = Date.now()
): OfficialModelQuotaStatus[] {
  const tier = normalizeGeminiAccountTier(tierInput);
  const safeEntries = Array.isArray(entries) ? entries : [];
  const todayPt = getPacificDateKey(nowMs);
  const oneMinuteAgoMs = nowMs - 60_000;

  const models: SelectableGeminiModel[] = [
    'gemini-4-hydrogen',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-4-argon',
    'gemini-3.1-flash-lite',
  ];

  const statsMap = new Map<
    SelectableGeminiModel,
    {
      todayRequests: number;
      todayTokens: number;
      lastMinuteRequests: number;
      lastMinuteTokens: number;
    }
  >();

  for (const m of models) {
    statsMap.set(m, {
      todayRequests: 0,
      todayTokens: 0,
      lastMinuteRequests: 0,
      lastMinuteTokens: 0,
    });
  }

  for (const entry of safeEntries) {
    if (entry.actualModel === 'deterministic_fallback') {
      continue;
    }
    if (entry.actualModel && !isSupportedGeminiModel(entry.actualModel)) {
      continue;
    }
    const modelKey = normalizePreferredGeminiModel(
      entry.actualModel || entry.requestedModel
    );
    const bucket = statsMap.get(modelKey);
    if (!bucket) continue;

    const entryMs = Date.parse(entry.timestamp || '');
    if (Number.isNaN(entryMs)) continue;

    if (getPacificDateKey(entryMs) === todayPt) {
      bucket.todayRequests += 1;
      bucket.todayTokens += entry.totalTokens;
    }

    if (entryMs >= oneMinuteAgoMs && entryMs <= nowMs + 1000) {
      bucket.lastMinuteRequests += 1;
      bucket.lastMinuteTokens += entry.promptTokens || entry.totalTokens;
    }
  }

  return models.map((model) => {
    const limits = GEMINI_OFFICIAL_LIMITS[tier][model];
    const stat = statsMap.get(model)!;
    return {
      model,
      shortName: GEMINI_MODEL_PROFILES[model].shortName,
      tier,
      limits,
      todayRequests: stat.todayRequests,
      todayTokens: stat.todayTokens,
      lastMinuteRequests: stat.lastMinuteRequests,
      lastMinuteTokens: stat.lastMinuteTokens,
      rpdPercent: Math.min(100, Math.round((stat.todayRequests / Math.max(1, limits.rpd)) * 100)),
      rpmPercent: Math.min(
        100,
        Math.round((stat.lastMinuteRequests / Math.max(1, limits.rpm)) * 100)
      ),
      tpmPercent: Math.min(100, Math.round((stat.lastMinuteTokens / Math.max(1, limits.tpm)) * 100)),
    };
  });
}

export function mapWorkspaceTabToTaskType(tab: string | undefined): QuotaTaskType {
  switch (tab) {
    case 'pre_analysis':
      return 'paper_preanalysis';
    case 'translation':
      return 'full_translation';
    case 'knowledge':
    case 'verification':
    default:
      return 'knowledge_retrieval';
  }
}

export type BudgetPressureLevel = 'ample' | 'tight' | 'critical';

export interface ModelRecommendationResult {
  taskType: QuotaTaskType;
  taskProfile: QuotaTaskProfile;
  recommendedModel: SelectableGeminiModel;
  recommendedShortName: string;
  budgetStatus: BudgetPressureLevel;
  budgetStatusLabelZh: string;
  peakUtilizationPercent: number;
  dailyTokenPercent: number;
  remainingDailyTokens: number;
  pressureSourceZh: string;
  headlineZh: string;
  rationaleZh: string;
  efficiencyHintZh: string;
  shouldPromptSwitch: boolean;
  isFlashLiteSuggestion: boolean;
}

export function computeModelRecommendation(params: {
  taskType: QuotaTaskType;
  currentPreferredModel: SelectableGeminiModel;
  summary: QuotaUsageSummary;
  officialQuotas: OfficialModelQuotaStatus[];
  entries?: GeminiUsageLogEntry[];
}): ModelRecommendationResult {
  const { taskType, currentPreferredModel, summary, officialQuotas, entries = [] } = params;
  const taskProfile = QUOTA_TASK_PROFILES[taskType] || QUOTA_TASK_PROFILES.full_translation;
  const activeQuota =
    officialQuotas.find((q) => q.model === currentPreferredModel) || officialQuotas[0];
  const flashLiteQuota =
    officialQuotas.find((q) => q.model === 'gemini-3.1-flash-lite') || officialQuotas[0];

  const dailyTokenPercent = summary.todayBudgetPercent;
  const remainingDailyTokens = Math.max(0, summary.dailyTokenBudget - summary.todayTotalTokens);
  const rpdPercent = activeQuota ? activeQuota.rpdPercent : 0;
  const rpmPercent = activeQuota ? activeQuota.rpmPercent : 0;
  const tpmPercent = activeQuota ? activeQuota.tpmPercent : 0;

  const peakUtilizationPercent = Math.max(dailyTokenPercent, rpdPercent, rpmPercent, tpmPercent);

  // Check if recent requests for currentPreferredModel experienced fallback or degradation
  const recentForPreferred = Array.isArray(entries)
    ? entries
        .filter((e) => e && e.requestedModel === currentPreferredModel)
        .slice(0, 5)
    : [];
  const recentFallbackCount = recentForPreferred.filter(
    (e) =>
      e.actualModel !== 'deterministic_fallback' &&
      (e.degraded || (e.actualModel && e.actualModel !== currentPreferredModel))
  ).length;
  const hasObservedFallback =
    currentPreferredModel !== 'gemini-3.1-flash-lite' && recentFallbackCount > 0;

  let budgetStatus: BudgetPressureLevel = 'ample';
  let budgetStatusLabelZh = '● 预算充裕';
  if (peakUtilizationPercent >= 85) {
    budgetStatus = 'critical';
    budgetStatusLabelZh = '▲ 预算告急';
  } else if (peakUtilizationPercent >= 60 || hasObservedFallback) {
    budgetStatus = 'tight';
    budgetStatusLabelZh = hasObservedFallback ? '▲ 模型回退/受限' : '▲ 预算紧张';
  }

  let pressureSourceZh = `日 Token 预算已用 ${dailyTokenPercent}%`;
  if (hasObservedFallback) {
    pressureSourceZh = `${GEMINI_MODEL_PROFILES[currentPreferredModel].shortName} 最近 ${recentFallbackCount} 次请求触发限流或超时回退`;
  } else if (
    rpdPercent >= dailyTokenPercent &&
    rpdPercent >= rpmPercent &&
    rpdPercent >= tpmPercent &&
    rpdPercent > 0
  ) {
    pressureSourceZh = `${activeQuota.shortName} 今日 RPD 已用 ${rpdPercent}%`;
  } else if (rpmPercent >= dailyTokenPercent && rpmPercent >= tpmPercent && rpmPercent > 0) {
    pressureSourceZh = `${activeQuota.shortName} 60 秒 RPM 已用 ${rpmPercent}%`;
  } else if (tpmPercent >= dailyTokenPercent && tpmPercent > 0) {
    pressureSourceZh = `${activeQuota.shortName} 60 秒 TPM 已用 ${tpmPercent}%`;
  }

  let recommendedModel: SelectableGeminiModel = taskProfile.defaultModel;
  if (
    taskType === 'deep_derivation' &&
    budgetStatus === 'ample' &&
    (currentPreferredModel === 'gemini-4-neon' ||
      currentPreferredModel === 'gemini-4-carbon' ||
      currentPreferredModel === 'gemini-4-argon')
  ) {
    recommendedModel = currentPreferredModel;
  }
  if (budgetStatus === 'critical' || hasObservedFallback) {
    recommendedModel = 'gemini-3.1-flash-lite';
  } else if (budgetStatus === 'tight') {
    if (taskType === 'deep_derivation') {
      recommendedModel =
        peakUtilizationPercent >= 75 || rpdPercent >= 60
          ? 'gemini-3.1-flash-lite'
          : 'gemini-4-hydrogen';
    } else {
      recommendedModel = 'gemini-3.1-flash-lite';
    }
  }

  const recommendedProfile = GEMINI_MODEL_PROFILES[recommendedModel];
  const recommendedShortName = recommendedProfile.shortName;
  const shouldPromptSwitch = recommendedModel !== currentPreferredModel;
  const isFlashLiteSuggestion = recommendedModel === 'gemini-3.1-flash-lite';

  let headlineZh = '';
  let rationaleZh = '';

  if (hasObservedFallback && budgetStatus !== 'critical') {
    headlineZh = `检测到 ${GEMINI_MODEL_PROFILES[currentPreferredModel].shortName} 触发限流/超时回退：建议直连轻量级 Flash-Lite`;
    rationaleZh =
      `${pressureSourceZh}。切换至 ${recommendedProfile.titleZh} 可省去前置探测等待时间，直接以最高可用性与并发配额完成「${taskProfile.labelZh}」。`;
  } else if (budgetStatus === 'critical') {
    headlineZh = shouldPromptSwitch
      ? `预算告急（峰值 ${peakUtilizationPercent}%）：建议立即切换至轻量级 Flash-Lite`
      : `预算告急（峰值 ${peakUtilizationPercent}%）：当前已启用 Flash-Lite 保底省流模式`;
    rationaleZh =
      `${pressureSourceZh}（今日剩余 ${remainingDailyTokens.toLocaleString()} Tokens）。` +
      `针对「${taskProfile.labelZh}」，建议采用更轻量级的 ${recommendedProfile.titleZh} 降低单次 Token 开销并避免触发 429 配额耗尽。`;
  } else if (budgetStatus === 'tight') {
    if (recommendedModel === 'gemini-3.1-flash-lite') {
      headlineZh = shouldPromptSwitch
        ? `预算紧张（峰值 ${peakUtilizationPercent}%）：建议切换至轻量级 Flash-Lite`
        : `预算紧张（峰值 ${peakUtilizationPercent}%）：当前已使用轻量级 Flash-Lite`;
      rationaleZh =
        `${pressureSourceZh}（今日剩余 ${remainingDailyTokens.toLocaleString()} Tokens）。` +
        `在「${taskProfile.labelZh}」场景下切换至 Flash-Lite 可显著节省 Token 消耗，并享有更高的官方 RPM/RPD 并发余量。`;
    } else {
      headlineZh = shouldPromptSwitch
        ? `预算紧张（峰值 ${peakUtilizationPercent}%）：建议由 ${GEMINI_MODEL_PROFILES[currentPreferredModel].shortName} 降档为 Hydrogen`
        : `预算紧张（峰值 ${peakUtilizationPercent}%）：Hydrogen 可平衡推导精度与配额`;
      rationaleZh =
        `${pressureSourceZh}（今日剩余 ${remainingDailyTokens.toLocaleString()} Tokens）。` +
        `当前为「${taskProfile.labelZh}」任务，Hydrogen 在保持数学推导准确度的同时消耗低于深度推理旗舰；若配额继续逼近 75%，建议直接切换至 Flash-Lite。`;
    }
  } else {
    headlineZh = shouldPromptSwitch
      ? `预算充裕：针对「${taskProfile.labelZh}」推荐使用 ${recommendedShortName}`
      : `预算充裕：当前模型 ${recommendedShortName} 最契合「${taskProfile.labelZh}」`;
    if (recommendedModel === 'gemini-3.1-flash-lite') {
      rationaleZh =
        `当前额度余量充足（今日剩余 ${remainingDailyTokens.toLocaleString()} Tokens）。` +
        `「${taskProfile.labelZh}」以高速结构化检索与目录提取为主，轻量级 Flash-Lite 响应最快且几乎不占主力推理配额。`;
    } else if (
      recommendedModel === 'gemini-4-argon' ||
      recommendedModel === 'gemini-4-neon' ||
      recommendedModel === 'gemini-4-carbon'
    ) {
      rationaleZh =
        `当前额度余量充足（今日剩余 ${remainingDailyTokens.toLocaleString()} Tokens）。` +
        `「${taskProfile.labelZh}」涉及高阶物理公式与严密数学推导，旗舰 ${recommendedShortName} 可提供最高推理深度。`;
    } else {
      rationaleZh =
        `当前额度余量充足（今日剩余 ${remainingDailyTokens.toLocaleString()} Tokens）。` +
        `「${taskProfile.labelZh}」需要长上下文分节译注与高吞吐稳定性，主力 Hydrogen 综合性价比最优。`;
    }
  }

  const flashRemainingRpd = flashLiteQuota
    ? Math.max(0, flashLiteQuota.limits.rpd - flashLiteQuota.todayRequests)
    : 1500;
  const efficiencyHintZh = flashLiteQuota
    ? `Flash-Lite 当前层级限额 ${flashLiteQuota.limits.rpm.toLocaleString()} RPM · 今日 RPD 剩余 ${flashRemainingRpd.toLocaleString()} 次`
    : 'Flash-Lite 提供更高轻量级并发与日配额余量';

  return {
    taskType,
    taskProfile,
    recommendedModel,
    recommendedShortName,
    budgetStatus,
    budgetStatusLabelZh,
    peakUtilizationPercent,
    dailyTokenPercent,
    remainingDailyTokens,
    pressureSourceZh,
    headlineZh,
    rationaleZh,
    efficiencyHintZh,
    shouldPromptSwitch,
    isFlashLiteSuggestion,
  };
}

