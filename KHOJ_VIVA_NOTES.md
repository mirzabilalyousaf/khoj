# KHOJ — BS AI (3rd Semester) Viva Notes

Yeh notes KHOJ ke architecture, database persistence, hybrid proxy, security safeguards, aur 6 AI agents ko **simple aur viva-friendly** tareeqe se explain karte hain.

---

## 1. Big Picture (KHOJ Kya Hai?)

- **KHOJ** aik AI-powered, human-supervised **missing-person search & rescue coordination platform** hai.
- **Important Viva Point (Honesty):** KHOJ khud se koi custom ML/deep-learning model **train nahi** karta. Yeh **pre-trained Large Language Models (Gemini / optional DeepSeek)** ko **deterministic Python rules** (fuzzy matching, Roman Urdu–English color synonyms, strict JSON schema checks, privacy redaction, aur human approvals) ke sath combine karta hai.
- **Golden Safety Rule:** AI sirf **mashwara (advisory output)** deta hai. AI kabhi khud se kisi ko recover declare nahi kar sakta, public alert publish nahi kar sakta, ya real-world rescue operation authorize nahi kar sakta — **human approval hamesha mandatory hai**.

---

## 2. System Architecture (Simple Diagram)

```text
React + TypeScript Frontend (Vite, port 3000)
        │  (same-origin /api/v1/* with Bearer token in memory)
        ▼
Node.js / Express Server (port 3000)
   ├── Core Routes (auth, cases, evidence upload, approvals, SSE)
   └── Optional Hybrid Proxy (PYTHON_AI_PROXY_URL=http://127.0.0.1:8010)
              │
              ▼
Python FastAPI Backend (python_backend.main:app, port 8010)
   ├── Sequential Multi-Agent Orchestrator (agents/orchestrator.py)
   ├── 6 AI Agents (agents/*_agent.py)
   ├── Media AI Services (python_backend/media_ai.py)
   └── Shared SQLite DB (data/khoj.sqlite — WAL mode, 27 tables, 12 migrations)
```

- **Kyun dono backends?** AI, media AI, aur DB/auth foundation Python FastAPI mein migrate ki gayi hai jabke existing Node routes intact rakhe gaye hain taake stability break na ho.
- **Port 8010 kyun?** Container mein port `8000` already occupied hai, is liye FastAPI **`127.0.0.1:8010`** par chalta hai.
- **SSE (`GET /api/v1/events`) Express par kyun?** Dono alag OS processes hain aur dono ka in-memory event broker alag hai; is liye live case/evidence/approval updates ke liye browser Node SSE se connect rehta hai.

---

## 3. Hybrid Proxy API Map (13 Forwarded AI/Media Routes)

Jab `PYTHON_AI_PROXY_URL=http://127.0.0.1:8010` set hota hai, Express yeh routes **FastAPI** ko forward karta hai:

- `GET /api/v1/ai/models`
- `POST / GET /api/v1/cases/:id/agent-runs`
- `GET /api/v1/agent-runs/:id`
- `POST /api/v1/agent-runs/:id/retry`
- `POST /api/v1/agent-assessments/:id/review`
- `POST /api/v1/cases/:id/agent-ask`
- `POST /api/v1/evidence/:evId/attachments/:attId/analyze`
- `POST /api/v1/public/cases/photo-search`
- `POST /api/v1/voice/tts`
- `POST /api/v1/voice/transcribe`
- `POST /api/v1/voice/chat`
- `POST /api/v1/social/generate-alert`

Loopback safety: Proxy **sirf** `http://127.0.0.1` ya `http://localhost` allow karta hai. Agar FastAPI band ho to `502 PYTHON_BACKEND_UNREACHABLE` return hota hai.

---

## 4. Database Persistence, WAL Mode & Cross-Restart Parity

- **Single Shared File:** Node (`server/config.ts`) aur Python (`python_backend/config.py`) dono `./data/khoj.sqlite` aur `./storage/private` use karte hain.
- **WAL Mode (`journal_mode = WAL`):**
  - Reads aur writes ek doosre ko block nahi karte (important when Node + Python dono same SQLite file use karen).
  - Isi wajah se folder mein 3 files dikhti hain: `khoj.sqlite`, `khoj.sqlite-wal` (latest committed pages), aur `khoj.sqlite-shm`. Yeh bilkul normal aur healthy hai!
- **Foreign Keys & Transactions:**
  - `PRAGMA foreign_keys = ON` aur `busy_timeout = 5000`.
  - Critical writes `BEGIN IMMEDIATE ... COMMIT` ke andar hotay hain — agar beech mein error aa jaye to `ROLLBACK` poori entry cancel kar deta hai (zero half-saved records).
- **Verified in Phase 4 (`tests/test_phase4_persistence.py`):**
  - Node par write kiya hua admin account (`scrypt` hash), Bearer session token, report, case, evidence, uploaded file, aur audit log **Node kill → FastAPI start → FastAPI kill → Node restart** ke baad bhi 100% safe aur accessible rehta hai.

---

## 5. All Six AI Agents (Inputs, Outputs & Roman Urdu Logic)

### 1. Intake Agent (`agents/intake_agent.py`)
- **Kaam:** Raw aur messy missing-person report text ko structured fields (area, age, clothing) mein badalta hai aur missing details nikalta hai.
- **Roman Urdu Logic:** Validator (`validate_intake_output`) har extracted field par zabardasti `requires_human_review = True` set karta hai — chahe AI model `false` hi kyun na bhej de.

### 2. Evidence Intelligence Agent (`agents/evidence_agent.py`)
- **Kaam:** Evidence notes mein **waqt ke conflicts (timestamp conflicts)**, ghaib maloomat, aur **potential duplicate cases** dhoondta hai.
- **Roman Urdu Logic:** Rule-based Python matcher (plate number, fuzzy name, Missing↔Found, English↔Roman Urdu jaise `blue` = `neela`) ke strong matches prompt mein inject hotay hain. Agar AI koi match bhool jaye to code khud `"potential_duplicate (NOT verified)"` ke sath add kar deta hai.

### 3. Consensus Cross-Check Agent (`agents/consensus_agent.py`)
- **Kaam:** Independent second opinion deta hai aur dono models ke issue types compare karta hai.
- **Roman Urdu Logic:** Do models ka ittefaq sirf overlap signal hai — **factual proof nahi** (`isFactualProof = False`). Disagreements Planning Agent ko verify karne ke liye bhej diye jatay hain.

### 4. Planning Agent (`agents/planning_agent.py`)
- **Kaam:** Explainable, prioritized verification tasks suggest karta hai (maslan "Gate 3 ka CCTV log check karo").
- **Roman Urdu Logic:** Orchestrator AI ke diye hue `supporting_evidence_ids` ko asli DB IDs se verify karta hai; fake ya doosre case ka ID automatically strip ho jata hai.

### 5. Multimodal Attachment Inspector (`agents/attachment_agent.py`)
- **Kaam:** Private uploaded images, PDFs ya text notes inspect karke readable text aur observable cues nikalta hai.
- **Roman Urdu Logic:** Path-traversal guard (`../` attacks block) zaroori hai. Text-only DeepSeek binary images safely reject kar deta hai.

### 6. Grounded Case Copilot (`agents/copilot_agent.py`)
- **Kaam:** Authorized responder ke sawalat ka jawab **sirf ussi case ke records** ke citations ke sath deta hai.
- **Roman Urdu Logic:** Hallucinated ya unauthorized record IDs `filter_valid_references()` ke zariye strip ho jatay hain aur `uncertainty_note` mein warning lagti hai.

---

## 6. Deterministic Fallbacks & AI Transparency

- **Retry & Billing Cooldown (`agents/providers.py`):**
  - Temporary errors (timeout, invalid JSON, 502/503) par **max 2 retries**.
  - **`HTTP 403` billing/permission errors kabhi retry nahi hotay** — 15-minute cooldown lag jata hai.
- **Transparent Fallback Labeling (Phase 4 Fixes):**
  - `AgentStudioPanel.tsx`: Sirf key mojood hone par `'Live provider ready'` nahi kehta; honestly batata hai ke live calls provider quota/billing par depend karti hain.
  - `PosterGeneratorModal.tsx`: Caption par clear badge lagta hai — **`Live AI · <model>`** ya **`Template fallback (no live AI)`**.
  - `SightingFinderPanel.tsx`: Photo fallback ko **`Color & Clue Match (deterministic fallback)`** aur score ko **`% clue overlap`** likhta hai (taake koi usay facial-recognition confidence % na samjhe).
  - `ResponderPortalView.tsx`: Counts grid ka naam `"Evidence verification matrix"` hai (koi fake confidence % nahi).
- **`v1beta` Audio Client:** `google-genai` v3+ default `v1` use karta hai jahan audio models `404` detay hain; is liye `gemini-3.5-transcribe` aur `gemini-3.8-flash-lite-tts` ke liye dedicated `v1beta` client use hota hai.

---

## 7. Security & Privacy Summary

- **No Browser Secrets:** Auth tokens sirf tab memory mein rehte hain (`localStorage` mein nahi). API keys sirf server-side env vars mein.
- **Model Name Sanitization (Phase 4 Fix):** Dono backends `GEMINI_MODEL` / `DEEPSEEK_MODEL` ko regex (`^[a-z0-9][a-z0-9._-]{2,63}$`) se validate karte hain taake agar ghalti se koi secret/token model env var mein paste ho jaye to `/api/v1/health` usay kabhi leak na kare.
- **Password Hashing:** Bidirectional Node ↔ Python `scrypt` salt+hash.
- **Two-Person Approval:** Self-approval aur duplicate approver dono server-side blocked.
- **Partner Isolation:** Partner users sirf apni verified organization ke referrals dekh sakte hain.
- **Minor & Contact Protection:** Phone numbers social captions/posters se strip hotay hain; minors ke public identities protected rehte hain.
- **No `window.alert/confirm/open`:** Poora UI accessible custom modals/toasts use karta hai.

---

## 8. Likely Viva Questions & Crisp Answers

1. **Q: Kya aap ne khud AI model train kiya hai?**  
   *A:* Nahi. Pre-trained LLMs (Gemini API, optional DeepSeek adapter) ko deterministic Python logic (fuzzy matching, schema validation, citation checking, privacy redaction) ke sath combine kiya hai.
2. **Q: Hallucination kaise control hoti hai?**  
   *A:* Teen layers: (1) strict JSON schema validation, (2) deterministic reference/citation stripping against real DB IDs, (3) forced `requires_human_review = True`.
3. **Q: Agar Gemini API HTTP 403 ya outage de to kya hota hai?**  
   *A:* Fake AI answer save nahi hota. Agent run cleanly `failed` mark hota hai, 15-minute cooldown lagta hai, aur TTS/photo-search/social-caption clearly labeled deterministic fallbacks use karte hain.
4. **Q: Data server restart par save kaise rehta hai?**  
   *A:* Dono backends disk par shared SQLite (`data/khoj.sqlite`, WAL mode, foreign keys ON, atomic transactions) use karte hain — Phase 4 ke `test_phase4_persistence.py` ne real Node → kill → FastAPI → kill → Node restarts par verify kiya hai.
5. **Q: Demo data asli records ko kharab to nahi karega?**  
   *A:* Nahi. `scripts/seed-demo.ts --confirm-demo` sirf clearly tagged synthetic rows insert karta hai aur `scripts/reset-demo.ts --confirm-reset` sirf wohi demo rows hatata hai — asli data untouched rehta hai.
6. **Q: Do-person approval kyun zaroori hai?**  
   *A:* Sensitive actions ke liye requester khud approve nahi kar sakta (`SELF_APPROVAL_BLOCKED`), aur do mukhtalif supervisors ki approval chahiye (`DUPLICATE_APPROVER` blocked).
