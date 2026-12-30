# KHOJ — Final Demo & Viva Presentation Guide (`KHOJ_DEMO_GUIDE.md`)

A clean, reliable, step-by-step guide to run and demonstrate **KHOJ** during university evaluation and viva.

---

## 1. Environment Variables (No Secrets Shown)

Copy `.env.example` to `.env` if running locally outside AI Studio, and confirm these values:

```env
# Runtime
ENVIRONMENT=development
PORT=3000
CORS_ORIGINS=http://localhost:3000

# Shared SQLite DB & Private Upload Storage
DATABASE_PATH=./data/khoj.sqlite
PRIVATE_STORAGE_DIR=./storage/private

# Optional: fixed secret in production (auto-generated in dev if blank)
SESSION_SECRET=

# AI Provider (server-side only — never expose in frontend)
AI_PROVIDER=gemini
GEMINI_API_KEY=<your-billing-enabled-gemini-key>
GEMINI_MODEL=gemini-helium

# Optional second provider
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-chat

# Optional Hybrid Mode (forward AI & media routes from Node to FastAPI)
PYTHON_PORT=8010
PYTHON_AI_PROXY_URL=http://127.0.0.1:8010
```

> **Important check:** Make sure `GEMINI_MODEL` holds a model name (like `gemini-helium`), **NOT** your API key. Put the API key strictly in `GEMINI_API_KEY`. Both backends defensively sanitize `GEMINI_MODEL` so a misplaced token will never leak via `/api/v1/health`.

---

## 2. Exact Startup Commands (2 Terminals)

### Terminal 1 — Python FastAPI AI Backend (port `8010`)
```bash
PYTHONPATH=. .venv/bin/uvicorn python_backend.main:app --host 127.0.0.1 --port 8010
```
Expected startup:
- `Uvicorn running on http://127.0.0.1:8010`
- Note: Port `8000` is reserved by the container platform; always use **`8010`**.
- Verify health:
  ```bash
  curl http://127.0.0.1:8010/health
  curl http://127.0.0.1:8010/api/v1/health
  ```

### Terminal 2 — Node.js / Express + React Frontend (port `3000`)
- **Hybrid mode (recommended for viva to show Node + Python working together):**
  ```bash
  PYTHON_AI_PROXY_URL=http://127.0.0.1:8010 npm run dev
  ```
- **Standalone Node mode (without Python proxy):**
  ```bash
  npm run dev
  ```
- **Production build & start:**
  ```bash
  npm run build
  npm start
  ```
- Verify health:
  ```bash
  curl http://127.0.0.1:3000/api/v1/health
  ```

---

## 3. Clean First-Run Admin Login & Optional Synthetic Demo Data

KHOJ starts with a **clean, empty database** (`data/khoj.sqlite` — 27 tables, 12 migrations, WAL mode).

### First-Run Admin Bootstrap
1. Open the app (`http://localhost:3000`).
2. Click **Setup Admin** (top-right button).
3. Register the **first account** (minimum 8-character password). It automatically becomes `admin`.
4. All later public registrations receive standard `public_user` privileges.

### Optional Opt-In Synthetic Demo Records
Only run if you want pre-filled **clearly labeled synthetic** records (`[SYNTHETIC DEMO]`):
```bash
# Seed 2 synthetic reports, 2 synthetic cases, 2 volunteers, 4 city alert opt-ins
npx tsx scripts/seed-demo.ts --confirm-demo

# After the demo, safely remove ONLY those synthetic rows (real records untouched)
npx tsx scripts/reset-demo.ts --confirm-reset
```
> Both scripts refuse to run without their explicit `--confirm-*` flag and are **never** run automatically by `server.ts`.

---

## 4. Recommended 7-Minute Demo Sequence

| Step | Where to Go | What to Show | Expected Output |
|---|---|---|---|
| **1. Public Portal & Bilingual RTL** | `/` (Home) → click `UR` | Toggle English ↔ Urdu (RTL), Easy Mode, and Emergency Directory (`/directory`). | Instant RTL switch, 19-entry Pakistan emergency directory (Rescue 1122, Edhi, Police, hospitals) with Call/Copy/WhatsApp/Map links. |
| **2. File a Synthetic Report** | `/report` | Submit a clearly marked `[DEMO]` missing-person report. | Returns `KHOJ-RPT-XXXXXX` + one-time private tracking token. Phone number is kept private. |
| **3. Private Status Lookup** | `/status` | Look up the report using the reference + token. | Minimized status timeline with zero leakage of other cases or internal notes. |
| **4. Responder Case Workspace** | Sign in as Admin → **Report intake** → **Promote to case** | Open promoted case in **Case intelligence**. | Shows **Evidence verification matrix** (`Verified`, `Unreviewed`, `Contradicted`, `Unknowns`), Leaflet map, evidence upload (with private storage), and Kanban tasks. |
| **5. Multi-Model Agent Studio & AI Honesty** | Inside Case → **Agent Studio** | Explain the 6-agent sequential pipeline (`Load Context → Intake → Evidence → Optional Consensus → Planning → Validate & Persist`). Run reassessment. | With a billing-enabled Gemini key: real structured JSON assessments + Grounded Case Copilot with verified citations. Without billing (HTTP 403): cleanly shows failure without fabricating fake AI records; manual case review stays fully available. |
| **6. Sighting Finder & Social Poster Fallbacks** | `/spotted` & Case → **Poster Generator** | Run a photo/clue search and generate a city-targeted social caption. | Clearly labels **`Color & Clue Match (deterministic fallback)`** with **`% clue overlap`** (not facial recognition), and **`Template fallback (no live AI)`** on social captions (phone numbers stripped + mandatory human review notice). |
| **7. Supervisor Governance & Audit Trail** | **Approval queue**, **Volunteers & Alerts**, **Analytics & SLA**, **Audit history** | Show two-person approval slots, aggregate-only city alert counts (no PII), CSV audit export, and **Database & Runtime** health card. | Demonstrates `SQLite (WAL, FK ON)`, `fallbackEnabled`, immutable redacted audit entries, and separation of duties. |

---

## 5. Expected Fallback Behavior (If Gemini Billing Is Blocked)

If Google returns `HTTP 403 permission_denied`:
- **6-Agent Pipeline & Copilot:** Fail honestly with a clear error envelope (`failed` status, zero fake AI records saved).
- **15-Minute Cooldown:** After one `403`, FastAPI pauses repeated billing-blocked calls for 15 minutes to avoid wasting requests.
- **TTS (`POST /api/v1/voice/tts`):** Falls back cleanly to standard MP3 (`khoj-tts-standard`).
- **Photo Search (`POST /api/v1/public/cases/photo-search`):** Uses deterministic bilingual color/keyword clue overlap (English ↔ Roman Urdu), explicitly badged as deterministic fallback.
- **Social Caption (`POST /api/v1/social/generate-alert`):** Uses deterministic bilingual templates (`usedAi: false`), strips phone numbers, and explicitly badges **`Template fallback (no live AI)`**.

---

## 6. Quick Troubleshooting

| Issue | Likely Cause | Fix |
|---|---|---|
| `502 PYTHON_BACKEND_UNREACHABLE` on AI/media routes | Node has `PYTHON_AI_PROXY_URL=http://127.0.0.1:8010`, but FastAPI is not running | Start Terminal 1 (`python_backend.main:app --port 8010`) or unset `PYTHON_AI_PROXY_URL`. |
| Port `8000` already in use | Container platform uses port `8000` | Always run FastAPI on **`8010`**. |
| `HTTP 403 permission_denied` from Gemini | Project does not have billing enabled on Google AI Studio | Enable billing for the Gemini project, then restart FastAPI to clear the 15-min cooldown. |
| `Setup Admin` button disappeared | An admin account already exists in `data/khoj.sqlite` | Sign in with the existing admin account. |
| `Refusing to remove demo data` | Safety flag omitted | Pass `--confirm-reset` explicitly. |
| Database locked error | Simultaneous heavy writes | Both backends enable `WAL` mode and `busy_timeout = 5000`; simply retry once. |
