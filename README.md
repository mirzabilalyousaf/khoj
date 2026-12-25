# khoj
KHOJ is an uncertainty-aware, human-supervised Agentic AI decision-support system that helps authorized responders organize missing-person case information, assess evidence reliability, prioritize verification tasks, and recommend explainable next actions while keeping humans in control.

## Production Scaling & External Keys Checklist

KHOJ currently runs as a self-contained single-node stack (React + Vite + Express + `node:sqlite` at `./data/khoj.sqlite` on port `3000`, with local disk photo storage). When moving from MVP/hackathon evaluation to multi-instance production, configure and plan the following:

1. **AI Features (`GEMINI_API_KEY`)**
   - Optional server-side environment variable (`GEMINI_API_KEY`; optional fallback `DEEPSEEK_API_KEY`).
   - Enables live AI social poster captions, voice chat, audio transcription, and non-biometric visual matching.
   - Never expose keys to the browser or hardcode them in source files. Without keys, KHOJ falls back honestly to deterministic templates/rules rather than fabricating AI responses.

2. **External SMS / WhatsApp Gateway**
   - Required to send live automated SMS/WhatsApp confirmations or city-wise alert broadcasts.
   - When unset, the Supervisor **Volunteers & Alerts** tab displays `"External SMS/WhatsApp gateway not connected"`, and subscriptions remain safely stored as opt-in records without fake delivery.

3. **Meta Developer App / Instagram Business OAuth**
   - Required only if enabling direct server-to-Instagram publishing for approved missing-person posters.
   - Until configured, users download ready-to-share posters (UR+EN) and publish manually after human verification.

4. **Optional Demo / Evaluation Seed Script**
   - Production server startup never auto-seeds fake records into `./data/khoj.sqlite`.
   - For hackathon demos or local evaluation on a fresh database, run the explicit opt-in CLI script:
     ```bash
     npx tsx scripts/seed-demo.ts --confirm-demo
     ```
   - The script refuses to run without `--confirm-demo` and tags every inserted record with `is_synthetic = 1`.

5. **Horizontal Scaling Path (Future Migration)**
   - **Database**: Move from single-file `node:sqlite` (WAL mode, Node ExperimentalWarning) to managed PostgreSQL (e.g., Cloud SQL / RDS) for multi-instance writes and automated backups.
   - **Photo Storage**: Move local disk subject/sighting photos to encrypted object storage (GCS/S3) with signed URLs and lifecycle retention rules.
   - **Sessions & Rate Limiting**: Move in-memory rate limits/session caches to Redis if running multiple Express replicas behind a load balancer.

