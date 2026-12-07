import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { AsyncLocalStorage } from 'node:async_hooks';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  SUPPORTED_GEMINI_TEXT_MODELS,
  classifyGeminiError,
  buildDegradedMeta,
  buildSuccessMeta,
  normalizePreferredGeminiModel,
  normalizeModelRoutingMode,
} from '../src/utils/geminiDiagnostics.ts';
import {
  estimateTokensFromText,
  inferStageLabelZhFromEndpoint,
} from '../src/utils/quotaTracker.ts';
import type {
  GenerationMeta,
  SelectableGeminiModel,
  ModelRoutingMode,
  GeminiUsageLogEntry,
} from '../src/types/physics.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ACADEMIC_USER_AGENT =
  'PhysicaAnnotate/1.0 (https://github.com/liucanwei0318-creator/physics_paper_translation; mailto:research@physicaannotate.org)';

export function sanitizeCustomApiKey(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (
    trimmed.length < 20 ||
    trimmed.length > 200 ||
    trimmed === 'MY_GEMINI_API_KEY' ||
    !/^[\x21-\x7E]+$/.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

export function getGenAIClient(customApiKey?: string): GoogleGenAI | null {
  const effectiveKey = sanitizeCustomApiKey(customApiKey) || process.env.GEMINI_API_KEY;
  if (!effectiveKey || effectiveKey === 'MY_GEMINI_API_KEY' || effectiveKey.trim() === '') {
    return null;
  }
  return new GoogleGenAI({
    apiKey: effectiveKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface CascadeGenerationResult {
  text: string | null;
  meta: GenerationMeta;
}

export interface RequestModelContext {
  preferredModel: SelectableGeminiModel;
  routingMode: ModelRoutingMode;
  endpoint: string;
  customApiKey?: string;
}

export const requestContextStorage = new AsyncLocalStorage<RequestModelContext>();

const MAX_SERVER_LEDGER_ENTRIES = 250;
const SERVER_LEDGER_FILE = path.resolve(__dirname, '..', '.data', 'server-usage-ledger.json');

function loadPersistedServerLedger(): GeminiUsageLogEntry[] {
  try {
    if (fs.existsSync(SERVER_LEDGER_FILE)) {
      const raw = fs.readFileSync(SERVER_LEDGER_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.slice(0, MAX_SERVER_LEDGER_ENTRIES);
      }
    }
  } catch {
    // Ignore read errors on cold start or read-only fs
  }
  return [];
}

function flushServerLedgerToDisk(entries: GeminiUsageLogEntry[]): void {
  try {
    const dir = path.dirname(SERVER_LEDGER_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(
      SERVER_LEDGER_FILE,
      JSON.stringify(entries.slice(0, MAX_SERVER_LEDGER_ENTRIES)),
      'utf-8'
    );
  } catch {
    // Ignore disk write errors in ephemeral sandboxes
  }
}

const serverUsageLedger: GeminiUsageLogEntry[] = loadPersistedServerLedger();

export function getServerUsageLedger(limit: number = 100): GeminiUsageLogEntry[] {
  return serverUsageLedger.slice(0, limit);
}

export function recordServerUsageEntry(entry: GeminiUsageLogEntry): void {
  serverUsageLedger.unshift(entry);
  if (serverUsageLedger.length > MAX_SERVER_LEDGER_ENTRIES) {
    serverUsageLedger.length = MAX_SERVER_LEDGER_ENTRIES;
  }
  flushServerLedgerToDisk(serverUsageLedger);
}

export function resetServerUsageLedger(): void {
  serverUsageLedger.length = 0;
  flushServerLedgerToDisk(serverUsageLedger);
}

// Tracks temporary cooldown timestamps (ms) for primary models that timed out or returned unavailable errors
// so multi-chunk translations route directly to the responsive model without cold-wait stalls.
const modelCooldownUntil = new Map<string, number>();
const MODEL_COOLDOWN_MS = 600_000;

/**
 * Runs supported @google/genai text models in cascade (respecting user's preferred model and routing mode)
 * and returns structured diagnostic + token usage metadata.
 */
export async function generateWithCascadeDetailed(
  promptOrContents:
    | string
    | Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>,
  options: {
    jsonMode?: boolean;
    pdfBase64?: string;
    systemInstruction?: string;
    timeoutMs?: number;
    preferredModel?: SelectableGeminiModel;
    routingMode?: ModelRoutingMode;
    customApiKey?: string;
  } = {}
): Promise<CascadeGenerationResult> {
  const reqCtx = requestContextStorage.getStore();
  const requestedModel = normalizePreferredGeminiModel(
    options.preferredModel ?? reqCtx?.preferredModel
  );
  const routingMode = normalizeModelRoutingMode(options.routingMode ?? reqCtx?.routingMode);
  const endpoint = reqCtx?.endpoint || '/api/gemini';
  const customApiKey = sanitizeCustomApiKey(options.customApiKey ?? reqCtx?.customApiKey);
  const isUsingSharedServerKey = !customApiKey;
  const callStartMs = Date.now();

  const promptRawText =
    typeof promptOrContents === 'string'
      ? promptOrContents
      : JSON.stringify(promptOrContents || '');
  const estimatedPromptTokens = estimateTokensFromText(promptRawText);

  const recordSharedLedger = (entry: GeminiUsageLogEntry): void => {
    if (isUsingSharedServerKey) {
      recordServerUsageEntry(entry);
    }
  };

  const ai = getGenAIClient(customApiKey);
  if (!ai) {
    const latencyMs = Math.max(1, Date.now() - callStartMs);
    recordSharedLedger({
      id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      endpoint,
      stageLabelZh: inferStageLabelZhFromEndpoint(endpoint),
      requestedModel,
      actualModel: 'deterministic_fallback',
      promptTokens: estimatedPromptTokens,
      completionTokens: 0,
      totalTokens: estimatedPromptTokens,
      latencyMs,
      degraded: true,
    });
    return {
      text: null,
      meta: buildDegradedMeta(
        'MISSING_KEY',
        '未检测到有效的 Gemini API Key（可在右上角模型设置面板填入自定义 Key，或在服务端配置 `GEMINI_API_KEY`），当前已降级为本地结构化响应。',
        false,
        {
          requestedModel,
          promptTokens: estimatedPromptTokens,
          completionTokens: 0,
          totalTokens: estimatedPromptTokens,
          latencyMs,
        }
      ),
    };
  }

  let lastClassified = classifyGeminiError(new Error('No Gemini response returned'));
  const timeoutMs = options.timeoutMs ?? 45000;
  const now = Date.now();

  const isHeavyReasoningModel = (model: SelectableGeminiModel): boolean =>
    model === 'gemini-4-neon' ||
    model === 'gemini-4-carbon' ||
    model === 'gemini-4-argon';

  const cascadeFallbackOrder: SelectableGeminiModel[] = [
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
    ...SUPPORTED_GEMINI_TEXT_MODELS.filter(
      (m) => m !== 'gemini-4-hydrogen' && m !== 'gemini-3.1-flash-lite'
    ),
  ];

  const candidatePool: SelectableGeminiModel[] =
    routingMode === 'strict'
      ? [requestedModel]
      : [
          requestedModel,
          ...cascadeFallbackOrder.filter((m) => m !== requestedModel),
        ];

  const isModelCooling = (model: SelectableGeminiModel, refNow: number = Date.now()): boolean =>
    isUsingSharedServerKey && (modelCooldownUntil.get(model) ?? 0) > refNow;

  const markModelCooldown = (model: SelectableGeminiModel, durationMs: number): void => {
    if (isUsingSharedServerKey) {
      modelCooldownUntil.set(model, Date.now() + durationMs);
    }
  };

  const orderedModels =
    routingMode === 'strict'
      ? candidatePool
      : [...candidatePool].sort((a, b) => {
          const aCooling = isModelCooling(a, now) ? 1 : 0;
          const bCooling = isModelCooling(b, now) ? 1 : 0;
          if (aCooling !== bCooling) return aCooling - bCooling;
          if (a === requestedModel) return -1;
          if (b === requestedModel) return 1;
          return 0;
        });

  for (let idx = 0; idx < orderedModels.length; idx++) {
    const modelName = orderedModels[idx];
    const hasHealthyAlternative = orderedModels.some(
      (m) => m !== modelName && !isModelCooling(m)
    );
    if (
      routingMode !== 'strict' &&
      isModelCooling(modelName) &&
      hasHealthyAlternative
    ) {
      continue;
    }

    const perModelTimeoutMs: number =
      routingMode === 'strict'
        ? isHeavyReasoningModel(modelName)
          ? Math.max(timeoutMs, 120_000)
          : modelName === 'gemini-4-hydrogen'
          ? Math.max(timeoutMs, 75_000)
          : Math.max(timeoutMs, 45_000)
        : isHeavyReasoningModel(modelName)
        ? Math.min(30_000, timeoutMs)
        : modelName === 'gemini-4-hydrogen'
        ? Math.min(45_000, Math.max(timeoutMs, 30_000))
        : timeoutMs;
    const maxAttempts =
      modelName === 'gemini-3.1-flash-lite' ||
      (routingMode === 'strict' && modelName === 'gemini-4-hydrogen')
        ? 2
        : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let attemptTimeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        const contents = options.pdfBase64
          ? [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: options.pdfBase64,
                },
              },
              { text: typeof promptOrContents === 'string' ? promptOrContents : '' },
            ]
          : promptOrContents;

        const config: Record<string, unknown> = {};
        if (options.jsonMode) {
          config.responseMimeType = 'application/json';
        }
        if (options.systemInstruction) {
          config.systemInstruction = options.systemInstruction;
        }
        if (modelName === 'gemini-4-hydrogen') {
          config.thinkingConfig = {
            thinkingLevel: ThinkingLevel.LOW,
          };
        } else if (modelName === 'gemini-4-neon' && routingMode !== 'strict') {
          config.thinkingConfig = {
            thinkingLevel: ThinkingLevel.MEDIUM,
          };
        }

        const requestPromise = ai.models.generateContent({
          model: modelName,
          contents,
          config: Object.keys(config).length > 0 ? config : undefined,
        });
        const response = await Promise.race([
          requestPromise,
          new Promise<never>((_, reject) => {
            attemptTimeoutHandle = setTimeout(
              () => reject(new Error(`TimeoutError: ${perModelTimeoutMs}ms exceeded`)),
              perModelTimeoutMs
            );
          }),
        ]);

        if (response.text && response.text.trim()) {
          if (isUsingSharedServerKey) {
            modelCooldownUntil.delete(modelName);
          }
          const cleanText = response.text.trim();
          const latencyMs = Math.max(1, Date.now() - callStartMs);
          const usageMeta = (response as unknown as {
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            };
          }).usageMetadata;

          const promptTokens =
            typeof usageMeta?.promptTokenCount === 'number' && usageMeta.promptTokenCount > 0
              ? usageMeta.promptTokenCount
              : estimatedPromptTokens;
          const completionTokens =
            typeof usageMeta?.candidatesTokenCount === 'number' &&
            usageMeta.candidatesTokenCount > 0
              ? usageMeta.candidatesTokenCount
              : estimateTokensFromText(cleanText);
          const totalTokens =
            typeof usageMeta?.totalTokenCount === 'number' && usageMeta.totalTokenCount > 0
              ? usageMeta.totalTokenCount
              : promptTokens + completionTokens;

          recordSharedLedger({
            id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toISOString(),
            endpoint,
            stageLabelZh: inferStageLabelZhFromEndpoint(endpoint),
            requestedModel,
            actualModel: modelName,
            promptTokens,
            completionTokens,
            totalTokens,
            latencyMs,
            degraded: false,
          });

          return {
            text: cleanText,
            meta: buildSuccessMeta(modelName, {
              requestedModel,
              promptTokens,
              completionTokens,
              totalTokens,
              latencyMs,
            }),
          };
        }
        if (isHeavyReasoningModel(modelName) || modelName === 'gemini-4-hydrogen') {
          markModelCooldown(modelName, 180_000);
        }
      } catch (err) {
        lastClassified = classifyGeminiError(err);
        const rawErrLower =
          (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
        const isInvalidApiKey =
          rawErrLower.includes('api_key_invalid') || rawErrLower.includes('api key not valid');
        if (!lastClassified.retryable) {
          if (
            routingMode !== 'strict' &&
            !isInvalidApiKey &&
            idx < orderedModels.length - 1
          ) {
            markModelCooldown(modelName, MODEL_COOLDOWN_MS);
            break;
          }
          const latencyMs = Math.max(1, Date.now() - callStartMs);
          recordSharedLedger({
            id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toISOString(),
            endpoint,
            stageLabelZh: inferStageLabelZhFromEndpoint(endpoint),
            requestedModel,
            actualModel: 'deterministic_fallback',
            promptTokens: estimatedPromptTokens,
            completionTokens: 0,
            totalTokens: estimatedPromptTokens,
            latencyMs,
            degraded: true,
          });
          return {
            text: null,
            meta: buildDegradedMeta(
              lastClassified.errorCode,
              lastClassified.reasonZh,
              false,
              {
                requestedModel,
                promptTokens: estimatedPromptTokens,
                completionTokens: 0,
                totalTokens: estimatedPromptTokens,
                latencyMs,
              }
            ),
          };
        }
        const isTransientOverload =
          rawErrLower.includes('503') ||
          rawErrLower.includes('high demand') ||
          rawErrLower.includes('unavailable');
        if (
          routingMode === 'strict' &&
          attempt < maxAttempts &&
          (lastClassified.errorCode === 'RATE_LIMIT_429' || isTransientOverload)
        ) {
          await new Promise((r) => setTimeout(r, 1800 * attempt));
          continue;
        }
        if (isHeavyReasoningModel(modelName)) {
          markModelCooldown(modelName, MODEL_COOLDOWN_MS);
          break;
        }
        if (modelName === 'gemini-4-hydrogen') {
          markModelCooldown(
            modelName,
            lastClassified.errorCode === 'RATE_LIMIT_429' ? MODEL_COOLDOWN_MS : 180_000
          );
          break;
        }
        if (attempt < maxAttempts && lastClassified.errorCode === 'RATE_LIMIT_429') {
          await new Promise((r) => setTimeout(r, 1600 * attempt));
          continue;
        }
      } finally {
        if (attemptTimeoutHandle) {
          clearTimeout(attemptTimeoutHandle);
        }
      }
    }
  }

  const latencyMs = Math.max(1, Date.now() - callStartMs);
  recordSharedLedger({
    id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    endpoint,
    stageLabelZh: inferStageLabelZhFromEndpoint(endpoint),
    requestedModel,
    actualModel: 'deterministic_fallback',
    promptTokens: estimatedPromptTokens,
    completionTokens: 0,
    totalTokens: estimatedPromptTokens,
    latencyMs,
    degraded: true,
  });

  return {
    text: null,
    meta: buildDegradedMeta(
      lastClassified.errorCode,
      lastClassified.reasonZh,
      lastClassified.retryable,
      {
        requestedModel,
        promptTokens: estimatedPromptTokens,
        completionTokens: 0,
        totalTokens: estimatedPromptTokens,
        latencyMs,
      }
    ),
  };
}
