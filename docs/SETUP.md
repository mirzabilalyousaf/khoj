# Setup Guide (`docs/SETUP.md`)

## Prerequisites
- Node.js 22+ (provides native `node:sqlite` `DatabaseSync`).

## Local Setup
1. Install dependencies: `npm install`.
2. Copy `.env.example` to `.env` and set server-side secrets:
   - `GEMINI_API_KEY` (default AI provider).
   - Optional: `DEEPSEEK_API_KEY` if switching `AI_PROVIDER=deepseek`.
   - Optional: `DEMO_ACCOUNT_PASSWORD` if password login is desired for demo accounts.
3. Seed synthetic demo data (safe to run repeatedly): `npm run db:seed`.
4. Start the development server (`tsx server.ts` on port `3000`).

## Scripts
- `npm run dev` — Starts Express + Vite middleware dev server (`tsx server.ts`).
- `npm run lint` — TypeScript check (`tsc --noEmit`).
- `npm run build` — Builds frontend bundle (`dist/`) and Node server (`dist/server.mjs`).
- `npm start` — Runs production build (`node dist/server.mjs`).
- `npm run db:seed` — Runs idempotent synthetic seed script (`scripts/seed.ts`).
- `npm test` — Runs automated backend/security test suite (`tests/khoj.test.ts`).
