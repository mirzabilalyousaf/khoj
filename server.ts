import 'dotenv/config';
import express from 'express';
import path from 'path';
import { existsSync } from 'fs';
import { CONFIG } from './server/config.ts';
import { getDb } from './server/db.ts';
import { attachRequestId, sendError } from './server/auth.ts';
import { createApiRouter } from './server/api.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(attachRequestId);

// Optional hybrid proxy: jab PYTHON_AI_PROXY_URL set ho (sirf localhost/127.0.0.1),
// to verified AI aur media routes Express se FastAPI (port 8010) ko forward hotay hain.
// /api/v1/events (SSE) jaan bujh kar Express par rehta hai taake case/approval updates browser ko foran milen.
const PYTHON_AI_PROXY_PATTERNS: RegExp[] = [
  /^\/api\/v1\/ai\/models$/,
  /^\/api\/v1\/cases\/[^/]+\/agent-runs$/,
  /^\/api\/v1\/agent-runs\/[^/]+$/,
  /^\/api\/v1\/agent-runs\/[^/]+\/retry$/,
  /^\/api\/v1\/agent-assessments\/[^/]+\/review$/,
  /^\/api\/v1\/cases\/[^/]+\/agent-ask$/,
  /^\/api\/v1\/evidence\/[^/]+\/attachments\/[^/]+\/analyze$/,
  /^\/api\/v1\/public\/cases\/photo-search$/,
  /^\/api\/v1\/voice\/(tts|transcribe|chat)$/,
  /^\/api\/v1\/social\/generate-alert$/,
];

function getSafeLoopbackProxyBase(): string | null {
  const raw = (process.env.PYTHON_AI_PROXY_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

const pythonProxyBase = getSafeLoopbackProxyBase();
if (pythonProxyBase) {
  app.use((req, res, next) => {
    const matches = PYTHON_AI_PROXY_PATTERNS.some((re) => re.test(req.path));
    if (!matches || req.method === 'OPTIONS') {
      next();
      return;
    }
    const headers: Record<string, string> = {};
    const auth = req.headers.authorization;
    const ct = req.headers['content-type'];
    const rid = (req as express.Request & { requestId?: string }).requestId;
    if (typeof auth === 'string') headers.Authorization = auth;
    if (typeof ct === 'string') headers['Content-Type'] = ct;
    if (rid) headers['X-Request-Id'] = rid;

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 10 * 1024 * 1024;
    let aborted = false;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        aborted = true;
        sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds 10 MB limit.');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', async () => {
      if (aborted) return;
      try {
        const hasBody = !['GET', 'HEAD'].includes(req.method) && chunks.length > 0;
        const upstream = await fetch(`${pythonProxyBase}${req.originalUrl}`, {
          method: req.method,
          headers,
          body: hasBody ? Buffer.concat(chunks) : undefined,
          signal: AbortSignal.timeout(60_000),
        });
        const upstreamCt = upstream.headers.get('content-type') || 'application/json';
        const upstreamRid = upstream.headers.get('x-request-id');
        if (upstreamRid) res.setHeader('X-Request-Id', upstreamRid);
        res.setHeader('Content-Type', upstreamCt);
        const bodyBuf = Buffer.from(await upstream.arrayBuffer());
        res.status(upstream.status).send(bodyBuf);
      } catch {
        sendError(
          res,
          502,
          'PYTHON_BACKEND_UNREACHABLE',
          'Python FastAPI AI backend is unreachable at the configured local proxy address.',
        );
      }
    });
  });
}

app.use(express.json({ limit: '1mb' }));

// CORS restriction for explicitly configured origins (same-origin requests pass directly)
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && CONFIG.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  }
  next();
});

// Initialize SQLite database (clean schema, zero dummy/seed records)
getDb();

// Root health check (PRD Section 20)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'KHOJ' });
});

// Mount /api/v1 router
app.use('/api/v1', createApiRouter());

// Return structured JSON 404 for unknown API paths instead of falling through to SPA HTML
app.use('/api', (_req, res) => {
  sendError(res, 404, 'NOT_FOUND', 'API endpoint not found.');
});

// Centralized API error handler (never leaks stack traces or SQL errors)
app.use('/api', (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.');
});

async function start() {
  if (!CONFIG.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: 'khoj-disable-dead-ws-connect',
          transform(code, id) {
            if (id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) {
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* WebSocket disabled in Express middlewareMode */',
              );
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(CONFIG.port, '0.0.0.0', () => {
    console.log(
      `KHOJ server running on http://localhost:${CONFIG.port} (provider=${CONFIG.ai.provider}, geminiReady=${Boolean(CONFIG.ai.gemini.apiKey)}, deepseekReady=${Boolean(CONFIG.ai.deepseek.apiKey)})`,
    );
  });
}

start().catch((err) => {
  console.error('Failed to start KHOJ server:', err);
  process.exit(1);
});
