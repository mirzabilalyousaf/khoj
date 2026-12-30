"""KHOJ FastAPI entry point (Phase 1 foundation — config, DB, auth, envelopes).

Preserves Phase 0 spike endpoints and avoids migrating the 99 REST routes in Phase 1.
"""

from __future__ import annotations

import sqlite3
import uuid
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Dict

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .ai_routes import router as ai_router
from .config import CONFIG, validate_config
from .db import get_table_names, open_connection
from .envelopes import ApiError, ok_response, register_exception_handlers

APP_TITLE = "KHOJ Python Backend (Phase 3 AI & Integration)"
APP_VERSION = "0.4.0-phase3"


def check_sqlite_readonly() -> Dict[str, Any]:
    """Perform a strictly read-only SQLite ping without exposing filesystem paths."""
    conn: sqlite3.Connection | None = None
    try:
        conn = open_connection(CONFIG.database_path, read_only=True)
        row = conn.execute("SELECT 1").fetchone()
        tables = get_table_names(conn)
        journal_row = conn.execute("PRAGMA journal_mode").fetchone()
        fk_row = conn.execute("PRAGMA foreign_keys").fetchone()
        return {
            "reachable": bool(row and row[0] == 1),
            "mode": "read_only",
            "table_count": len(tables),
            "journal_mode": str(journal_row[0]).lower() if journal_row else "unknown",
            "foreign_keys_enabled": bool(fk_row and int(fk_row[0]) == 1),
        }
    except FileNotFoundError:
        return {"reachable": False, "mode": "read_only", "reason": "database_missing"}
    except sqlite3.Error as exc:
        return {
            "reachable": False,
            "mode": "read_only",
            "reason": f"sqlite_error:{exc.__class__.__name__}",
        }
    finally:
        if conn is not None:
            conn.close()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    errors = validate_config(CONFIG)
    if errors:
        raise RuntimeError("Invalid backend configuration: " + "; ".join(errors))
    app.state.started_at_phase = "phase1"
    yield


app = FastAPI(
    title=APP_TITLE,
    version=APP_VERSION,
    docs_url="/docs",
    redoc_url=None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CONFIG.cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-Id"],
    expose_headers=["X-Request-Id"],
)


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    incoming = (request.headers.get("X-Request-Id") or "").strip()
    request_id = incoming[:128] if incoming else str(uuid.uuid4())
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["X-Request-Id"] = request_id
    return response


register_exception_handlers(app)
app.include_router(ai_router)


@app.get("/health")
async def health(request: Request) -> JSONResponse:
    db_status = check_sqlite_readonly()
    status_value = "ok" if db_status.get("reachable") else "degraded"
    payload = {
        "status": status_value,
        "service": "khoj-python-backend",
        "version": APP_VERSION,
        "environment": CONFIG.environment,
        "database": db_status,
        "providers": {
            "gemini_configured": bool(CONFIG.ai.gemini.api_key),
            "deepseek_configured": bool(CONFIG.ai.deepseek.api_key),
        },
    }
    return ok_response(payload, request, status_code=200 if status_value == "ok" else 503)


@app.get("/api/v1/spike/ping")
async def spike_ping(request: Request) -> JSONResponse:
    return ok_response(
        {
            "pong": True,
            "runtime": "fastapi",
            "version": APP_VERSION,
        },
        request,
    )


@app.get("/api/v1/spike/error")
async def spike_error() -> None:
    raise ApiError(
        status_code=400,
        code="SPIKE_TEST_ERROR",
        message="Simulated Phase 0/1 error envelope verification.",
        details={"field": "demo", "reason": "intentional_spike_error"},
    )
