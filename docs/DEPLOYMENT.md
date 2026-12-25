# Deployment Notes (`docs/DEPLOYMENT.md`)

## Single-Container Build
```bash
npm run build
NODE_ENV=production npm start
```
The production build compiles the Vite frontend into `dist/` and bundles `server.ts` into `dist/server.mjs` (Node.js 22 ESM, external npm dependencies). Express serves `GET /health`, `/api/v1/*`, and static frontend assets on `PORT` (default `3000`).

## Production Hardening Checklist
- Set `ENABLE_DEMO_ACCOUNTS=false` to disable synthetic demo session switching.
- Provide a strong persistent `SESSION_SECRET`.
- Mount persistent storage for `DATABASE_PATH` (`./data/khoj.sqlite`) and `PRIVATE_STORAGE_DIR` (`./storage/private`), or migrate the repository layer to managed PostgreSQL with private object storage for multi-instance deployments.
- Supply `GEMINI_API_KEY` (and optionally `DEEPSEEK_API_KEY`) strictly via server environment secrets.
- Configure TLS termination and appropriate reverse-proxy headers upstream.
- Keep `AI_FALLBACK_ENABLED=false` unless cross-provider fallback is explicitly approved by governance policy.
