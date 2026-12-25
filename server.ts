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
