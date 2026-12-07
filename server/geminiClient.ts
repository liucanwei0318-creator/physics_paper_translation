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
import { sharedStateStore } from './stateStore.ts';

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

const MODEL_COOLDOWN_MS = 600_000;

export async function getServerUsageLedger(limit: number = 100): Promise<GeminiUsageLogEntry[]> {
  return sharedStateStore.getUsageLedger(limit);
}

export async function recordServerUsageEntry(entry: GeminiUsageLogEntry): Promise<void> {
  await sharedStateStore.appendUsageEntry(entry, 250);
}

export async function resetServerUsageLedger(): Promise<void> {
  await sharedStateStore.resetUsageLedger();
}

function isHeavyReasoningModel(model: SelectableGeminiModel): boolean {
  return (
    model === 'gemini-4-neon' ||
    model === 'gemini-4-carbon' ||
    model === 'gemini-4-argon'
  );
}

async function resolveCascadeCandidates(
  requestedModel: SelectableGeminiModel,
  routingMode: ModelRoutingMode,
  isUsingSharedServerKey: boolean
): Promise<{
  orderedModels: SelectableGeminiModel[];
  coolingSet: Set<SelectableGeminiModel>;
}> {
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
      : [requestedModel, ...cascadeFallbackOrder.filter((m) => m !== requestedModel)];

  const coolingSet = new Set<SelectableGeminiModel>();
  if (isUsingSharedServerKey && routingMode !== 'strict') {
    const now = Date.now();
    const checks = await Promise.all(
      candidatePool.map(async (m) => ({
        model: m,
        until: await sharedStateStore.getCooldownUntil(m),
      }))
    );
    for (const c of checks) {
      if (c.until > now) {
        coolingSet.add(c.model);
      }
    }
  }

  const orderedModels =
    routingMode === 'strict'
      ? candidatePool
      : [...candidatePool].sort((a, b) => {
          const aCooling = coolingSet.has(a) ? 1 : 0;
          const bCooling = coolingSet.has(b) ? 1 : 0;
          if (aCooling !== bCooling) return aCooling - bCooling;
          if (a === requestedModel) return -1;
          if (b === requestedModel) return 1;
          return 0;
        });

  return { orderedModels, coolingSet };
}

function computeAttemptTimeoutMs(
  modelName: SelectableGeminiModel,
  routingMode: ModelRoutingMode,
  baseTimeoutMs: number
): number {
  if (routingMode === 'strict') {
    if (isHeavyReasoningModel(modelName)) return Math.max(baseTimeoutMs, 120_000);
    if (modelName === 'gemini-4-hydrogen') return Math.max(baseTimeoutMs, 75_000);
    return Math.max(baseTimeoutMs, 45_000);
  }
  if (isHeavyReasoningModel(modelName)) return Math.min(30_000, baseTimeoutMs);
  if (modelName === 'gemini-4-hydrogen') return Math.min(45_000, Math.max(baseTimeoutMs, 30_000));
  return baseTimeoutMs;
}

function buildGeminiConfig(
  modelName: SelectableGeminiModel,
  routingMode: ModelRoutingMode,
  options: { jsonMode?: boolean; systemInstruction?: string }
): Record<string, unknown> | undefined {
  const config: Record<string, unknown> = {};
  if (options.jsonMode) {
    config.responseMimeType = 'application/json';
  }
  if (options.systemInstruction) {
    config.systemInstruction = options.systemInstruction;
  }
  if (modelName === 'gemini-4-hydrogen') {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  } else if (modelName === 'gemini-4-neon' && routingMode !== 'strict') {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.MEDIUM };
  }
  return Object.keys(config).length > 0 ? config : undefined;
}

function buildGeminiContents(
  promptOrContents:
    | string
    | Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>,
  pdfBase64?: string
) {
  if (pdfBase64) {
    return [
      {
        inlineData: {
          mimeType: 'application/pdf',
          data: pdfBase64,
        },
      },
      { text: typeof promptOrContents === 'string' ? promptOrContents : '' },
    ];
  }
  return promptOrContents;
}

function buildMissingKeyResult(
  requestedModel: SelectableGeminiModel,
  estimatedPromptTokens: number,
  callStartMs: number
): CascadeGenerationResult {
  const latencyMs = Math.max(1, Date.now() - callStartMs);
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

/**
 * Runs supported @google/genai text models in cascade (respecting user's preferred model,
 * routing mode, and optionally streaming incremental deltas) and records shared ledger usage.
 */
async function executeCascadeInternal(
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
    stream?: boolean;
    signal?: AbortSignal;
    onDelta?: (
      deltaText: string,
      accumulatedText: string,
      modelUsed: SelectableGeminiModel
    ) => void;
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

  const recordSharedLedger = async (entry: GeminiUsageLogEntry): Promise<void> => {
    if (isUsingSharedServerKey) {
      await recordServerUsageEntry(entry);
    }
  };

  const ai = getGenAIClient(customApiKey);
  if (!ai) {
    return buildMissingKeyResult(requestedModel, estimatedPromptTokens, callStartMs);
  }

  let lastClassified = classifyGeminiError(new Error('No Gemini response returned'));
  const timeoutMs = options.timeoutMs ?? 45_000;
  const { orderedModels, coolingSet } = await resolveCascadeCandidates(
    requestedModel,
    routingMode,
    isUsingSharedServerKey
  );

  for (let idx = 0; idx < orderedModels.length; idx++) {
    const modelName = orderedModels[idx];
    const hasHealthyAlternative = orderedModels.some(
      (m) => m !== modelName && !coolingSet.has(m)
    );
    if (routingMode !== 'strict' && coolingSet.has(modelName) && hasHealthyAlternative) {
      continue;
    }

    const perModelTimeoutMs = computeAttemptTimeoutMs(modelName, routingMode, timeoutMs);
    const maxAttempts =
      modelName === 'gemini-3.1-flash-lite' ||
      (routingMode === 'strict' && modelName === 'gemini-4-hydrogen')
        ? 2
        : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let attemptTimeoutHandle: ReturnType<typeof setTimeout> | undefined;
      let emittedAnyDelta = false;
      try {
        const contents = buildGeminiContents(promptOrContents, options.pdfBase64);
        const config = buildGeminiConfig(modelName, routingMode, options);

        let cleanText = '';
        let usageMeta:
          | {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            }
          | undefined;

        if (options.stream && !options.pdfBase64) {
          const streamPromise = ai.models.generateContentStream({
            model: modelName,
            contents,
            config,
          });
          const asyncStream = await Promise.race([
            streamPromise,
            new Promise<never>((_, reject) => {
              attemptTimeoutHandle = setTimeout(
                () => reject(new Error(`TimeoutError: ${perModelTimeoutMs}ms exceeded`)),
                perModelTimeoutMs
              );
            }),
          ]);
          if (attemptTimeoutHandle) {
            clearTimeout(attemptTimeoutHandle);
            attemptTimeoutHandle = undefined;
          }

          let accumulated = '';
          const iterator = asyncStream[Symbol.asyncIterator]();
          while (true) {
            if (options.signal?.aborted) {
              throw new Error('Request aborted by client');
            }
            const nextStep = await Promise.race([
              iterator.next(),
              new Promise<never>((_, reject) => {
                attemptTimeoutHandle = setTimeout(
                  () => reject(new Error(`TimeoutError: ${perModelTimeoutMs}ms stream stall`)),
                  perModelTimeoutMs
                );
              }),
            ]);
            if (attemptTimeoutHandle) {
              clearTimeout(attemptTimeoutHandle);
              attemptTimeoutHandle = undefined;
            }
            if (nextStep.done) break;
            const part = nextStep.value;
            if (part.usageMetadata) {
              usageMeta = part.usageMetadata;
            }
            const delta = part.text || '';
            if (delta) {
              emittedAnyDelta = true;
              accumulated += delta;
              options.onDelta?.(delta, accumulated, modelName);
            }
          }
          cleanText = accumulated.trim();
        } else {
          const requestPromise = ai.models.generateContent({
            model: modelName,
            contents,
            config,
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
          cleanText = (response.text || '').trim();
          usageMeta = (
            response as unknown as {
              usageMetadata?: {
                promptTokenCount?: number;
                candidatesTokenCount?: number;
                totalTokenCount?: number;
              };
            }
          ).usageMetadata;
        }

        if (cleanText) {
          if (isUsingSharedServerKey && coolingSet.has(modelName)) {
            await sharedStateStore.clearCooldown(modelName);
          }
          const latencyMs = Math.max(1, Date.now() - callStartMs);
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

          await recordSharedLedger({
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

        if (
          isUsingSharedServerKey &&
          (isHeavyReasoningModel(modelName) || modelName === 'gemini-4-hydrogen')
        ) {
          await sharedStateStore.setCooldownUntil(modelName, Date.now() + 180_000);
        }
      } catch (err) {
        if (options.signal?.aborted) {
          lastClassified = classifyGeminiError(err);
          break;
        }
        lastClassified = classifyGeminiError(err);
        const rawErrLower =
          (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
        const isInvalidApiKey =
          rawErrLower.includes('api_key_invalid') || rawErrLower.includes('api key not valid');

        // If stream already emitted partial tokens, do not seamlessly splice a second model onto the JSON buffer
        if (emittedAnyDelta) {
          break;
        }

        if (!lastClassified.retryable) {
          if (routingMode !== 'strict' && !isInvalidApiKey && idx < orderedModels.length - 1) {
            if (isUsingSharedServerKey) {
              await sharedStateStore.setCooldownUntil(modelName, Date.now() + MODEL_COOLDOWN_MS);
            }
            break;
          }
          const latencyMs = Math.max(1, Date.now() - callStartMs);
          await recordSharedLedger({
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
            meta: buildDegradedMeta(lastClassified.errorCode, lastClassified.reasonZh, false, {
              requestedModel,
              promptTokens: estimatedPromptTokens,
              completionTokens: 0,
              totalTokens: estimatedPromptTokens,
              latencyMs,
            }),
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
          if (isUsingSharedServerKey) {
            await sharedStateStore.setCooldownUntil(modelName, Date.now() + MODEL_COOLDOWN_MS);
          }
          break;
        }
        if (modelName === 'gemini-4-hydrogen') {
          if (isUsingSharedServerKey) {
            await sharedStateStore.setCooldownUntil(
              modelName,
              Date.now() +
                (lastClassified.errorCode === 'RATE_LIMIT_429' ? MODEL_COOLDOWN_MS : 180_000)
            );
          }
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

    if (options.signal?.aborted) break;
  }

  const latencyMs = Math.max(1, Date.now() - callStartMs);
  await recordSharedLedger({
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
  return executeCascadeInternal(promptOrContents, { ...options, stream: false });
}

export async function generateStreamWithCascadeDetailed(
  promptOrContents:
    | string
    | Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>,
  options: {
    jsonMode?: boolean;
    systemInstruction?: string;
    timeoutMs?: number;
    preferredModel?: SelectableGeminiModel;
    routingMode?: ModelRoutingMode;
    customApiKey?: string;
    signal?: AbortSignal;
    onDelta?: (
      deltaText: string,
      accumulatedText: string,
      modelUsed: SelectableGeminiModel
    ) => void;
  } = {}
): Promise<CascadeGenerationResult> {
  return executeCascadeInternal(promptOrContents, { ...options, stream: true });
}
