import express from 'express';
import { ThinkingLevel } from '@google/genai';
import {
  SUPPORTED_GEMINI_TEXT_MODELS,
  classifyModelProbeError,
} from '../../src/utils/geminiDiagnostics.ts';
import type {
  ModelConnectivityProbeResult,
  SelectableGeminiModel,
} from '../../src/types/physics.ts';
import {
  getGenAIClient,
  getServerUsageLedger,
  resetServerUsageLedger,
  sanitizeCustomApiKey,
} from '../geminiClient.ts';
import { sharedStateStore } from '../stateStore.ts';

export function registerSystemRoutes(app: express.Express): void {
  app.get('/api/health', (req, res) => {
    const customKey = sanitizeCustomApiKey(req.headers['x-custom-gemini-api-key']);
    res.json({
      ok: true,
      hasGeminiKey: Boolean(getGenAIClient(customKey)),
      supportedModels: SUPPORTED_GEMINI_TEXT_MODELS,
    });
  });

  app.get('/api/usage-stats', async (_req, res) => {
    res.json({
      ok: true,
      supportedModels: SUPPORTED_GEMINI_TEXT_MODELS,
      persistenceMode: sharedStateStore.backendName,
      recentEntries: await getServerUsageLedger(100),
    });
  });

  app.post('/api/usage-stats/reset', async (req, res) => {
    const adminToken = (process.env.ADMIN_API_TOKEN || '').trim();
    if (adminToken) {
      const provided = typeof req.headers['x-admin-token'] === 'string'
        ? req.headers['x-admin-token'].trim()
        : '';
      if (provided !== adminToken) {
        res.status(403).json({
          ok: false,
          clientOnly: true,
          error: '服务端共享统计仅限管理员重置，已仅清空您本地浏览器的统计记录。',
        });
        return;
      }
    } else {
      const remoteIp = (req.ip || req.socket.remoteAddress || '').trim();
      const isLoopback =
        remoteIp === '127.0.0.1' ||
        remoteIp === '::1' ||
        remoteIp === '::ffff:127.0.0.1';
      if (!isLoopback) {
        res.status(403).json({
          ok: false,
          clientOnly: true,
          error: '服务端共享统计仅限管理员重置，已仅清空您本地浏览器的统计记录。',
        });
        return;
      }
    }

    await resetServerUsageLedger();
    res.json({ ok: true });
  });

  // Live one-click connectivity probe for all supported Gemini models under active API key
  app.post('/api/probe-models', async (req, res) => {
    const body = (req.body || {}) as {
      models?: unknown;
      timeoutMs?: unknown;
    };
    const requestedList = Array.isArray(body.models)
      ? body.models
          .map((m) => (typeof m === 'string' ? m.trim() : ''))
          .filter((m): m is SelectableGeminiModel =>
            (SUPPORTED_GEMINI_TEXT_MODELS as readonly string[]).includes(m)
          )
      : [];
    const targetModels: SelectableGeminiModel[] =
      requestedList.length > 0 ? Array.from(new Set(requestedList)) : [...SUPPORTED_GEMINI_TEXT_MODELS];

    const rawTimeout = typeof body.timeoutMs === 'number' ? body.timeoutMs : Number(body.timeoutMs);
    const probeTimeoutMs =
      Number.isFinite(rawTimeout) && rawTimeout >= 3_000 && rawTimeout <= 35_000
        ? Math.round(rawTimeout)
        : 20_000;

    const checkedAt = new Date().toISOString();
    const customKey = sanitizeCustomApiKey(req.headers['x-custom-gemini-api-key']);
    const ai = getGenAIClient(customKey);

    if (!ai) {
      const missingResults: ModelConnectivityProbeResult[] = targetModels.map((model) => ({
        model,
        ok: false,
        status: 'missing_key',
        statusLabelZh: '未配置 API Key',
        detailZh:
          '未检测到有效的 Gemini API Key，请在面板上方填入自定义 API Key 或在服务端配置 `GEMINI_API_KEY`。',
        latencyMs: 0,
      }));
      res.json({
        ok: true,
        hasGeminiKey: false,
        checkedAt,
        timeoutMs: probeTimeoutMs,
        results: missingResults,
      });
      return;
    }

    const results = await Promise.all(
      targetModels.map(async (model): Promise<ModelConnectivityProbeResult> => {
        const start = Date.now();
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        try {
          const config: Record<string, unknown> = {};
          if (model !== 'gemini-3.1-flash-lite') {
            config.thinkingConfig = {
              thinkingLevel: ThinkingLevel.LOW,
            };
          }

          const probeRequest = ai.models.generateContent({
            model,
            contents: 'Reply with only: OK',
            config: Object.keys(config).length > 0 ? config : undefined,
          });
          const response = await Promise.race([
            probeRequest,
            new Promise<never>((_, reject) => {
              timeoutHandle = setTimeout(
                () => reject(new Error(`TimeoutError: ${probeTimeoutMs}ms exceeded`)),
                probeTimeoutMs
              );
            }),
          ]);

          const latencyMs = Math.max(1, Date.now() - start);
          const replyText = (response.text || '').trim();
          const modelVersion = (response as unknown as { modelVersion?: string }).modelVersion;

          if (!replyText) {
            return {
              model,
              ok: false,
              status: 'error',
              statusLabelZh: '返回空响应',
              detailZh: '模型已连接但未返回有效文本内容。',
              latencyMs,
              modelVersion,
            };
          }

          return {
            model,
            ok: true,
            status: 'available',
            statusLabelZh: '实测可直连',
            detailZh: `真实返回响应（${(latencyMs / 1000).toFixed(1)}s${modelVersion ? ` · ${modelVersion}` : ''}），当前 Key 可直接调用。`,
            latencyMs,
            httpStatus: 200,
            modelVersion,
          };
        } catch (err) {
          return classifyModelProbeError(model, err, Date.now() - start);
        } finally {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
          }
        }
      })
    );

    res.json({
      ok: true,
      hasGeminiKey: true,
      checkedAt,
      timeoutMs: probeTimeoutMs,
      results,
    });
  });
}
