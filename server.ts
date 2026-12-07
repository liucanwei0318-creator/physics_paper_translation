import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  normalizePreferredGeminiModel,
  normalizeModelRoutingMode,
} from './src/utils/geminiDiagnostics.ts';
import {
  requestContextStorage,
  sanitizeCustomApiKey,
} from './server/geminiClient.ts';
import { registerSystemRoutes } from './server/routes/systemRoutes.ts';
import { registerKnowledgeRoutes } from './server/routes/knowledgeRoutes.ts';
import { registerPaperRoutes } from './server/routes/paperRoutes.ts';
import { registerTranslationRoutes } from './server/routes/translationRoutes.ts';
import { registerPdfRoutes } from './server/routes/pdfRoutes.ts';
import { registerCompanionRoutes } from './server/routes/companionRoutes.ts';
import { registerWorkspaceRoutes } from './server/routes/workspaceRoutes.ts';
import { registerAuthRoutes } from './server/routes/authRoutes.ts';
import { sharedStateStore } from './server/stateStore.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Respect single reverse-proxy hop for accurate req.ip without trusting arbitrary spoofed headers
  app.set('trust proxy', 1);

  // Hide framework fingerprint and set iframe-compatible security headers
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Scope large JSON body limits strictly to PDF uploads and workspace cloud sync; keep default bounded
  app.use('/api/parse-pdf', express.json({ limit: '35mb' }));
  app.use('/api/workspace-sync', express.json({ limit: '20mb' }));
  app.use('/api/auth/workspace', express.json({ limit: '20mb' }));
  app.use(express.json({ limit: '4mb' }));

  // Return clean JSON errors for malformed JSON or oversized request payloads
  app.use(
    (
      err: { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err?.type === 'entity.too.large' || err?.status === 413) {
        res.status(413).json({ error: '请求体过大，请精简文本或上传不超过 25 MB 的 PDF 文件。' });
        return;
      }
      if (err?.type === 'entity.parse.failed' || err?.status === 400) {
        res.status(400).json({ error: '请求 JSON 格式无效。' });
        return;
      }
      next(err);
    }
  );

  // Pluggable distributed/disk sliding-window rate limiter across all POST /api/* endpoints
  const RATE_LIMIT_WINDOW_MS = 60_000;
  const RATE_LIMIT_MAX_REQUESTS = 60;

  app.use('/api', async (req, res, next) => {
    try {
      if (req.method === 'POST') {
        const clientIp = req.ip || req.socket.remoteAddress || 'local';
        const rl = await sharedStateStore.checkRateLimit(
          clientIp,
          RATE_LIMIT_MAX_REQUESTS,
          RATE_LIMIT_WINDOW_MS
        );
        if (!rl.allowed) {
          res.status(429).json({
            error: '当前请求过于频繁（超出每分钟 60 次安全保护上限），请稍候片刻再试。',
          });
          return;
        }
      }

      const preferredModel = normalizePreferredGeminiModel(
        req.headers['x-preferred-gemini-model'] || req.body?.preferredModel
      );
      const routingMode = normalizeModelRoutingMode(
        req.headers['x-model-routing-mode'] || req.body?.routingMode
      );
      const customApiKey = sanitizeCustomApiKey(req.headers['x-custom-gemini-api-key']);

      requestContextStorage.run(
        {
          preferredModel,
          routingMode,
          endpoint: `/api${req.path}`,
          customApiKey,
        },
        () => {
          next();
        }
      );
    } catch (err) {
      next(err);
    }
  });

  registerSystemRoutes(app);
  registerKnowledgeRoutes(app);
  registerPaperRoutes(app);
  registerTranslationRoutes(app);
  registerPdfRoutes(app);
  registerCompanionRoutes(app);
  registerWorkspaceRoutes(app);
  registerAuthRoutes(app);

  const distPath = path.join(__dirname, 'dist');
  const distIndexHtml = path.join(distPath, 'index.html');
  const isDevScript = process.env.npm_lifecycle_event === 'dev';
  const useStaticDist =
    !isDevScript &&
    (process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start') &&
    fs.existsSync(distIndexHtml);

  if (!useStaticDist) {
    process.env.DISABLE_HMR = process.env.DISABLE_HMR || 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
  }
  sheetsMap.delete(id);
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res, next) => {
      if (fs.existsSync(distIndexHtml)) {
        res.sendFile(distIndexHtml);
      } else {
        next();
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PhysicaAnnotate server running at http://localhost:${PORT}`);
  });
}

startServer();
