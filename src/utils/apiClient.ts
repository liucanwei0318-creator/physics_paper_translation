import type {
  GeminiUsageLogEntry,
  GenerationMeta,
  ModelRoutingMode,
  SelectableGeminiModel,
} from '../types/physics.ts';
import {
  isSupportedGeminiModel,
  normalizeModelRoutingMode,
  normalizePreferredGeminiModel,
} from './geminiDiagnostics.ts';

export const QUOTA_LEDGER_STORAGE_KEY = 'physica_annotate_quota_ledger_v1';
export const CUSTOM_GEMINI_API_KEY_STORAGE_KEY = 'physica_annotate_custom_api_key_v1';
export const DEFAULT_PREFERRED_GEMINI_MODEL: SelectableGeminiModel = 'gemini-4-hydrogen';
export const DEFAULT_MODEL_ROUTING_MODE: ModelRoutingMode = 'cascade';
export const MAX_STORED_USAGE_ENTRIES = 250;

export function estimateTokensFromText(text: string | undefined | null): number {
  if (!text) return 0;
  // Physics LaTeX + Chinese/English academic text averages ~3.2 chars per token
  return Math.max(1, Math.ceil(text.length / 3.2));
}

export function inferStageLabelZhFromEndpoint(endpoint: string): string {
  const clean = (endpoint || '').toLowerCase();
  if (clean.includes('translate-chunk')) return '分节深度翻译与批注';
  if (clean.includes('process-custom-paper')) return '论文全局预分析';
  if (clean.includes('paper-chat')) return 'AI 伴读导师问答';
  if (clean.includes('derivation-mindmap')) return '公式推导思维导图';
  if (clean.includes('deep-dive-query')) return '段落深度追问推导';
  if (clean.includes('generate-knowledge-report')) return '个人知识背景报告';
  if (clean.includes('analyze-material')) return '教材章节掌握度建模';
  if (clean.includes('fetch-book-toc')) return '教材目录智能提取';
  if (clean.includes('web-search')) return '联网文献检索与综述';
  return '学术 AI 辅助任务';
}

export function normalizeUsageLogEntries(raw: unknown): GeminiUsageLogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item, idx) => {
      const promptTokens =
        typeof item.promptTokens === 'number' && Number.isFinite(item.promptTokens)
          ? Math.max(0, Math.round(item.promptTokens))
          : 0;
      const completionTokens =
        typeof item.completionTokens === 'number' && Number.isFinite(item.completionTokens)
          ? Math.max(0, Math.round(item.completionTokens))
          : 0;
      const totalTokens =
        typeof item.totalTokens === 'number' && Number.isFinite(item.totalTokens)
          ? Math.max(promptTokens + completionTokens, Math.round(item.totalTokens))
          : promptTokens + completionTokens;
      const endpoint = typeof item.endpoint === 'string' ? item.endpoint : '/api/translate-chunk';

      return {
        id: typeof item.id === 'string' && item.id ? item.id : `usage-${Date.now()}-${idx}`,
        timestamp:
          typeof item.timestamp === 'string' && item.timestamp
            ? item.timestamp
            : new Date().toISOString(),
        endpoint,
        stageLabelZh:
          typeof item.stageLabelZh === 'string' && item.stageLabelZh
            ? item.stageLabelZh
            : inferStageLabelZhFromEndpoint(endpoint),
        requestedModel: normalizePreferredGeminiModel(item.requestedModel),
        actualModel:
          typeof item.actualModel === 'string' && item.actualModel
            ? item.actualModel
            : normalizePreferredGeminiModel(item.requestedModel),
        promptTokens,
        completionTokens,
        totalTokens,
        latencyMs:
          typeof item.latencyMs === 'number' && Number.isFinite(item.latencyMs)
            ? Math.max(0, Math.round(item.latencyMs))
            : 0,
        degraded: Boolean(item.degraded),
      };
    })
    .slice(0, MAX_STORED_USAGE_ENTRIES);
}

export function extractGenerationMetaFromApiPayload(payload: unknown): GenerationMeta | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;

  if (obj.generationMeta && typeof obj.generationMeta === 'object') {
    return obj.generationMeta as GenerationMeta;
  }
  const nestedKeys = ['section', 'mindMap', 'preAnalysis', 'document', 'report', 'reply'];
  for (const key of nestedKeys) {
    const child = obj[key];
    if (child && typeof child === 'object') {
      const childMeta = (child as Record<string, unknown>).generationMeta;
      if (childMeta && typeof childMeta === 'object') {
        return childMeta as GenerationMeta;
      }
    }
  }
  return null;
}

export function shouldRecordGeminiUsage(meta: GenerationMeta | null): meta is GenerationMeta {
  if (!meta) return false;
  if (meta.sourceMode === 'external_api' || meta.errorCode === 'MISSING_KEY') return false;
  if (!meta.degraded && meta.modelUsed && !isSupportedGeminiModel(meta.modelUsed)) {
    return false;
  }
  return true;
}

// Browser-side state and fetch wrapper for automatic header injection & usage telemetry capture
let currentPreferredModel: SelectableGeminiModel = DEFAULT_PREFERRED_GEMINI_MODEL;
let currentRoutingMode: ModelRoutingMode = DEFAULT_MODEL_ROUTING_MODE;
const usageListeners = new Set<(entries: GeminiUsageLogEntry[]) => void>();

export function loadCustomGeminiApiKey(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return (window.localStorage.getItem(CUSTOM_GEMINI_API_KEY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveCustomGeminiApiKey(apiKey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const cleaned = apiKey.trim();
    if (!cleaned) {
      window.localStorage.removeItem(CUSTOM_GEMINI_API_KEY_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_GEMINI_API_KEY_STORAGE_KEY, cleaned);
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearCustomGeminiApiKey(): void {
  saveCustomGeminiApiKey('');
}

export function setActiveGeminiModelConfig(
  model: SelectableGeminiModel,
  routingMode: ModelRoutingMode
): void {
  currentPreferredModel = normalizePreferredGeminiModel(model);
  currentRoutingMode = normalizeModelRoutingMode(routingMode);
}

export function loadStoredUsageLedger(): GeminiUsageLogEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(QUOTA_LEDGER_STORAGE_KEY);
    if (!raw) return [];
    return normalizeUsageLogEntries(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveStoredUsageLedger(entries: GeminiUsageLogEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed = entries.slice(0, MAX_STORED_USAGE_ENTRIES);
    window.localStorage.setItem(QUOTA_LEDGER_STORAGE_KEY, JSON.stringify(trimmed));
    for (const listener of usageListeners) {
      listener(trimmed);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function appendUsageLogEntry(entry: GeminiUsageLogEntry): GeminiUsageLogEntry[] {
  const current = loadStoredUsageLedger();
  const next = [entry, ...current].slice(0, MAX_STORED_USAGE_ENTRIES);
  saveStoredUsageLedger(next);
  return next;
}

export function clearStoredUsageLedger(): void {
  saveStoredUsageLedger([]);
}

export function subscribeToUsageLedger(
  listener: (entries: GeminiUsageLogEntry[]) => void
): () => void {
  usageListeners.add(listener);
  return () => {
    usageListeners.delete(listener);
  };
}

const nativeFetchRef: typeof fetch | null =
  typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
    ? globalThis.fetch.bind(globalThis)
    : null;

export function recordClientUsageFromMeta(
  endpoint: string,
  meta: GenerationMeta | null | undefined,
  requestBodyText: string = '',
  fallbackLatencyMs: number = 1
): void {
  const validMeta = meta ?? null;
  if (!shouldRecordGeminiUsage(validMeta)) return;
  const promptTokens =
    typeof validMeta.promptTokens === 'number' && validMeta.promptTokens > 0
      ? validMeta.promptTokens
      : estimateTokensFromText(requestBodyText) || 180;
  const completionTokens =
    typeof validMeta.completionTokens === 'number' && validMeta.completionTokens > 0
      ? validMeta.completionTokens
      : 320;
  const totalTokens =
    typeof validMeta.totalTokens === 'number' && validMeta.totalTokens > 0
      ? validMeta.totalTokens
      : promptTokens + completionTokens;
  const latencyMs =
    typeof validMeta.latencyMs === 'number' && validMeta.latencyMs > 0
      ? validMeta.latencyMs
      : Math.max(1, fallbackLatencyMs);

  appendUsageLogEntry({
    id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: validMeta.timestamp || new Date().toISOString(),
    endpoint,
    stageLabelZh: inferStageLabelZhFromEndpoint(endpoint),
    requestedModel: validMeta.requestedModel || currentPreferredModel,
    actualModel:
      validMeta.modelUsed ||
      (validMeta.degraded ? 'deterministic_fallback' : currentPreferredModel),
    promptTokens,
    completionTokens,
    totalTokens,
    latencyMs,
    degraded: Boolean(validMeta.degraded),
  });
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const baseFetch =
    nativeFetchRef ||
    (typeof window !== 'undefined' && typeof window.fetch === 'function'
      ? window.fetch.bind(window)
      : fetch);

  const urlStr =
    typeof input === 'string'
      ? input
      : input instanceof URL
      ? input.toString()
      : input.url || '';

  const isApiCall = urlStr.startsWith('/api/') || urlStr.includes('/api/');
  let nextInit = init;

  if (isApiCall) {
    const headers = new Headers(init?.headers || {});
    if (!headers.has('x-preferred-gemini-model')) {
      headers.set('x-preferred-gemini-model', currentPreferredModel);
    }
    if (!headers.has('x-model-routing-mode')) {
      headers.set('x-model-routing-mode', currentRoutingMode);
    }
    const customApiKey = loadCustomGeminiApiKey();
    if (customApiKey && !headers.has('x-custom-gemini-api-key')) {
      headers.set('x-custom-gemini-api-key', customApiKey);
    }
    nextInit = {
      ...init,
      headers,
    };
  }

  const startTime = Date.now();
  const response = await baseFetch(input, nextInit);
  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  if (
    isApiCall &&
    !contentType.includes('text/event-stream') &&
    !urlStr.includes('/api/health') &&
    !urlStr.includes('/api/usage-stats') &&
    !urlStr.includes('/api/probe-models') &&
    !urlStr.includes('/api/fetch-arxiv') &&
    !urlStr.includes('/api/arxiv-asset') &&
    !urlStr.includes('/api/workspace-sync') &&
    !urlStr.includes('/api/auth')
  ) {
    try {
      const cloned = response.clone();
      const data = await cloned.json();
      const meta = extractGenerationMetaFromApiPayload(data);
      if (meta) {
        recordClientUsageFromMeta(
          urlStr,
          {
            ...meta,
            completionTokens:
              typeof meta.completionTokens === 'number' && meta.completionTokens > 0
                ? meta.completionTokens
                : estimateTokensFromText(JSON.stringify(data)) || 320,
          },
          typeof init?.body === 'string' ? init.body : '',
          Date.now() - startTime
        );
      }
    } catch {
      // Non-JSON or aborted response; ignore
    }
  }

  return response;
}

export function installQuotaFetchInterceptor(): void {
  // No-op retained for backwards compatibility: all /api/* requests explicitly invoke apiFetch(),
  // avoiding fragile global window.fetch monkey-patching.
}
