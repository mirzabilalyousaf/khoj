# KHOJ Python Architecture & Separate Agents Guide

Yeh document explain karta hai ke KHOJ project ka **Python AI & Backend version** kaise organized hai, **Roman Urdu comments** kahan hain, aur **separate `/agents/` folder** live web app ke sath kaise integrate hai.

## 1. Mirrored Folder Structure

Original project structure bilkul wahi rakha gaya hai; AI agents ko ek dedicated top-level `/agents/` package mein separate kar diya gaya hai:

```text
/agents/                         # Dedicated Python AI Agents package (separate aur modular)
  __init__.py                    # Saare agents aur providers ke main exports
  config.py                      # Env vars, safe model allowlist, timeouts
  schemas.py                     # Strict output validators + lifecycle transition maps
  providers.py                   # Gemini & DeepSeek REST adapters (pure stdlib urllib)
  intake_agent.py                # Narrative se structured fields nikalne wala agent
  evidence_agent.py              # Conflicts, duplicates aur gaps dhoondne wala agent
  consensus_agent.py             # Dual-model independent second-opinion agent
  planning_agent.py              # Human-supervised verification tasks plan karne wala agent
  attachment_agent.py            # Multimodal image/PDF/text inspector agent
  copilot_agent.py               # Grounded cited Q&A case copilot agent
  orchestrator.py                # Full pipeline: Context -> Agents -> Validate -> SQLite
  bridge_cli.py                  # Secure stdin/stdout JSON bridge Node server ke liye

/python_backend/                 # Mirrors /server/ 1-to-1 in pure Python 3.11+
  config.py                      # Mirrors server/config.ts
  db.py                          # Mirrors server/db.ts (SQLite WAL + transactions)
  auth.py                        # Mirrors server/auth.ts (scrypt, sessions, RBAC, audit)
  duplicates.py                  # Mirrors server/duplicates.ts (fuzzy + EN/Roman-Urdu/Urdu match)
  contact.py                     # Mirrors server/contact.ts (E.164, WhatsApp wa.me, tel:)
  social.py                      # Mirrors server/social.ts (CNIC/phone/email redaction)
  directory.py                   # Mirrors server/directory.ts (Pakistan emergency helplines)
  realtime.py                    # Mirrors server/realtime.ts (thread-safe SSE broker)
  app.py                         # Standalone Python HTTP/REST server (same SQLite DB)
  service_cli.py                 # JSON bridge for live Node API routes

/server/pythonBridge.ts          # Secure execFile bridge connecting Express <-> Python
/tests/test_python_khoj.py       # Automated Python unittest suite (agents + backend)
```

## 2. Live Integration (Real Execution)

- **Duplicate Matching** (`/api/v1/public/reports/check-duplicates`): Pehle live `python3 -m python_backend.service_cli` ko invoke karta hai (fuzzy Levenshtein, plate/doc match, Missing↔Found cross-match).
- **Python Status Endpoint** (`GET /api/v1/python/status`): Live Python version, `/agents/` modules, aur readiness return karta hai (secrets kabhi expose nahi hotay).
- **Multi-Agent Runs & Copilot**: `POST /api/v1/cases/:caseId/agent-runs` aur `POST /api/v1/cases/:caseId/agent-ask` mein `"engine": "python"` pass karne (ya env mein `USE_PYTHON_AGENTS=true` set karne) par seedha `python3 -m agents.bridge_cli` chalta hai aur exact wahi SQLite `data/khoj.sqlite` database mein results persist karta hai.

## 3. Commands

```bash
# Python tests chalane ke liye:
python3 -m unittest tests/test_python_khoj.py -v

# Standalone Python backend server chalane ke liye (default port 8000):
python3 -m python_backend.app

# Existing TypeScript + Node test suite chalane ke liye:
npm test
```

## 4. Zero-Dependency Design

Tamam Python modules pure **Python 3.11+ standard library** (`sqlite3`, `urllib.request`, `hashlib`, `hmac`, `dataclasses`, `http.server`, `unittest`) par likhe gaye hain, isliye kisi `pip install` ke baghair foran chalte hain. Har line par aasan **Roman Urdu comments** diye gaye hain taake team presentation aur viva mein har line asani se explain ki ja sake.
