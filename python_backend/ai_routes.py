# Phase 2 FastAPI routes: SSE realtime stream, 6 AI agent endpoints, and 5 media AI endpoints.
# Preserves exact /api/v1 paths, auth, roles, envelopes, and frontend expectations.
from __future__ import annotations

import json
import queue
import sqlite3
import uuid
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from agents.orchestrator import run_agent_workflow, run_attachment_analysis, run_case_copilot
from agents.providers import LLMProvider, ProviderError, create_provider, get_model_catalog

from .auth import FixedWindowRateLimiter, write_audit
from .config import CONFIG
from .db import utc_now
from .dependencies import assert_case_access, get_db_dep, get_request_id, require_auth, require_roles
from .envelopes import ApiError, ok_response
from .media_ai import (
    generate_social_alert,
    run_photo_search,
    run_voice_chat,
    synthesize_speech_tts,
    transcribe_audio,
)
from .realtime import BROKER, RealtimeClient

router = APIRouter(prefix="/api/v1")
_public_limiter = FixedWindowRateLimiter(max_requests=25, window_seconds=60.0)


def _check_public_rate_limit(request: Request) -> None:
    ip = request.client.host if request.client else "local"
    key = f"{request.url.path}:{ip}"
    if not _public_limiter.allow(key):
        raise ApiError(
            status_code=429,
            code="RATE_LIMITED",
            message="Too many requests. Please wait a moment and try again.",
        )


def _get_provider_override(request: Request) -> Optional[LLMProvider]:
    return getattr(request.app.state, "agent_provider_override", None)


def _get_media_client_override(request: Request) -> Optional[Any]:
    return getattr(request.app.state, "media_ai_client_override", None)


# ── Pydantic Request Schemas ──────────────────────────────────────────────────

class AgentRunRequest(BaseModel):
    triggerType: Literal[
        "new_report",
        "new_evidence",
        "new_referral",
        "task_outcome",
        "manual_reassessment",
        "retry",
    ] = "manual_reassessment"
    provider: Optional[Literal["gemini", "deepseek"]] = None
    model: Optional[str] = Field(default=None, max_length=80)
    consensusMode: bool = False
    agentRouting: Optional[Dict[str, Dict[str, str]]] = None


class CopilotAskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1200)
    history: Optional[List[Dict[str, str]]] = Field(default=None, max_length=12)
    provider: Optional[Literal["gemini", "deepseek"]] = None
    model: Optional[str] = Field(default=None, max_length=80)


class AssessmentReviewRequest(BaseModel):
    status: Literal["accepted", "edited", "needs_revision", "rejected", "pending_review"]
    note: Optional[str] = Field(default=None, max_length=800)
    notes: Optional[str] = Field(default=None, max_length=800)


class PhotoSearchRequest(BaseModel):
    imageBase64: str = Field(min_length=40, max_length=6_000_000)
    imageMimeType: Literal["image/jpeg", "image/png", "image/webp"] = "image/jpeg"
    areaHint: Optional[str] = Field(default=None, max_length=160)
    extraNotes: Optional[str] = Field(default=None, max_length=500)
    fallbackColors: Optional[List[str]] = Field(default=None, max_length=6)
    lang: Literal["en", "ur"] = "en"


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    lang: Literal["ur", "en"] = "ur"
    fast: bool = False


class TranscribeRequest(BaseModel):
    audioBase64: str = Field(min_length=20, max_length=8_000_000)
    mimeType: str = Field(default="audio/webm", min_length=5, max_length=80)
    lang: Literal["ur", "en"] = "ur"


class VoiceChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=800)
    lang: Literal["ur", "en"] = "en"
    history: Optional[List[Dict[str, str]]] = Field(default=None, max_length=10)


class SocialAlertRequest(BaseModel):
    caseReference: str = Field(min_length=2, max_length=80)
    displayName: Optional[str] = Field(default=None, max_length=120)
    protectMinor: bool = False
    approximateAge: Optional[str] = Field(default=None, max_length=60)
    city: Optional[str] = Field(default=None, max_length=80)
    locationText: Optional[str] = Field(default=None, max_length=240)
    lastSeenDate: Optional[str] = Field(default=None, max_length=80)
    description: Optional[str] = Field(default=None, max_length=1200)
    platform: Literal["instagram_post", "instagram_story", "whatsapp", "facebook"] = "instagram_post"
    lang: Literal["both", "ur", "en"] = "both"


# ── SSE Realtime Stream ───────────────────────────────────────────────────────

@router.get("/events")
async def sse_events(
    user: Dict[str, Any] = Depends(require_auth),
) -> StreamingResponse:
    client = RealtimeClient(
        client_id=str(uuid.uuid4()),
        user_id=str(user["id"]),
        role=str(user["role"]),
        organization_id=user.get("organizationId"),
        event_queue=queue.Queue(maxsize=100),
    )
    return StreamingResponse(
        BROKER.stream_client(client, heartbeat_seconds=25.0),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/health")
async def api_health(
    request: Request,
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    # Frontend AgentStudioPanel is endpoint se modelCatalog aur provider readiness parhta hai;
    # koi API key ya internal file path kabhi response mein shamil nahi hota.
    gemini = create_provider("gemini").health_check()
    deepseek = create_provider("deepseek").health_check()
    row = conn.execute("SELECT COUNT(*) AS c FROM profiles WHERE role = 'admin'").fetchone()
    admin_count = int(row["c"]) if row else 0
    return ok_response(
        {
            "status": "ok",
            "service": "KHOJ",
            "engine": "python",
            "activeProvider": CONFIG.ai.provider,
            "providers": [gemini, deepseek],
            "modelCatalog": get_model_catalog(),
            "fallbackEnabled": bool(CONFIG.ai.fallback_enabled and CONFIG.ai.fallback_provider),
            "demoAccountsEnabled": False,
            "needsBootstrap": admin_count == 0,
        },
        request,
    )


@router.get("/ai/models")
async def ai_models(request: Request) -> JSONResponse:
    return ok_response({"catalog": get_model_catalog()}, request)


# ── Agent Workflow & Grounded Copilot Endpoints ───────────────────────────────

@router.post("/cases/{case_id}/agent-runs")
async def trigger_agent_run(
    case_id: str,
    body: AgentRunRequest,
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("responder", "supervisor", "admin")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    req_id = get_request_id(request)
    assert_case_access(conn, user, case_id, req_id)

    def _publish(event_type: str, payload: Dict[str, Any], cid: Optional[str], roles: Optional[List[str]]) -> None:
        BROKER.publish(event_type, payload, case_id=cid, roles=roles)

    result = run_agent_workflow(
        conn,
        case_id=case_id,
        trigger_type=body.triggerType,
        actor=user,
        request_id=req_id,
        preferred_provider=body.provider,
        preferred_model=body.model,
        agent_routing=body.agentRouting,
        consensus_mode=body.consensusMode,
        provider_override=_get_provider_override(request),
        event_publisher=_publish,
    )
    if result["status"] == "failed":
        code = result.get("errorCode") or "AGENT_RUN_FAILED"
        status_code = 503 if code in {"PROVIDER_NOT_CONFIGURED", "BILLING_OR_PERMISSION_DENIED"} else 502
        # Frontend apiFetch failure ko json.error se parhta hai, is liye ok_response ke bajaye ApiError bhejtay hain
        raise ApiError(
            status_code,
            code,
            result.get("errorSummary") or "Multi-agent reassessment failed.",
            details={
                "runId": result.get("runId"),
                "provider": result.get("provider"),
                "model": result.get("model"),
                "stepTrace": result.get("stepTrace"),
            },
        )
    return ok_response(result, request, status_code=201)


@router.get("/cases/{case_id}/agent-runs")
async def list_case_agent_runs(
    case_id: str,
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("responder", "supervisor", "admin")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    assert_case_access(conn, user, case_id, get_request_id(request))
    runs = conn.execute(
        "SELECT * FROM agent_runs WHERE case_id = ? ORDER BY started_at DESC LIMIT 25",
        (case_id,),
    ).fetchall()
    output: List[Dict[str, Any]] = []
    for run in runs:
        assessments = conn.execute(
            "SELECT * FROM agent_assessments WHERE agent_run_id = ? ORDER BY created_at ASC",
            (run["id"],),
        ).fetchall()
        output.append({
            **dict(run),
            "assessments": [
                {**dict(a), "result": json.loads(a["result_json"] or "{}")}
                for a in assessments
            ],
        })
    return ok_response(output, request)


@router.get("/agent-runs/{run_id}")
async def get_agent_run(
    run_id: str,
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("responder", "supervisor", "admin")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    run = conn.execute("SELECT * FROM agent_runs WHERE id = ?", (run_id,)).fetchone()
    if not run:
        raise ApiError(404, "NOT_FOUND", "Agent run not found.")
    assert_case_access(conn, user, str(run["case_id"]), get_request_id(request))
    assessments = conn.execute(
        "SELECT * FROM agent_assessments WHERE agent_run_id = ? ORDER BY created_at ASC",
        (run_id,),
    ).fetchall()
    return ok_response(
        {
            **dict(run),
            "assessments": [
                {**dict(a), "result": json.loads(a["result_json"] or "{}")}
                for a in assessments
            ],
        },
        request,
    )


@router.post("/agent-runs/{run_id}/retry")
async def retry_agent_run(
    run_id: str,
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("responder", "supervisor", "admin")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    run = conn.execute("SELECT case_id, provider FROM agent_runs WHERE id = ?", (run_id,)).fetchone()
    if not run:
        raise ApiError(404, "NOT_FOUND", "Agent run not found.")
    req_id = get_request_id(request)
    assert_case_access(conn, user, str(run["case_id"]), req_id)

    def _publish(event_type: str, payload: Dict[str, Any], cid: Optional[str], roles: Optional[List[str]]) -> None:
        BROKER.publish(event_type, payload, case_id=cid, roles=roles)

    result = run_agent_workflow(
        conn,
        case_id=str(run["case_id"]),
        trigger_type="retry",
        actor=user,
        request_id=req_id,
        preferred_provider=str(run["provider"]) if run["provider"] in {"gemini", "deepseek"} else None,
        provider_override=_get_provider_override(request),
        event_publisher=_publish,
    )
    if result["status"] == "failed":
        code = result.get("errorCode") or "RETRY_FAILED"
        status_code = 503 if code in {"PROVIDER_NOT_CONFIGURED", "BILLING_OR_PERMISSION_DENIED"} else 502
        raise ApiError(
            status_code,
            code,
            result.get("errorSummary") or "Retry failed.",
            details={
                "runId": result.get("runId"),
                "provider": result.get("provider"),
                "model": result.get("model"),
                "stepTrace": result.get("stepTrace"),
            },
        )
    return ok_response(result, request, status_code=201)


@router.post("/agent-assessments/{assessment_id}/review")
async def review_agent_assessment(
    assessment_id: str,
    body: AssessmentReviewRequest,
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("responder", "supervisor", "admin")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    row = conn.execute(
        "SELECT id, case_id, agent_name FROM agent_assessments WHERE id = ?",
        (assessment_id,),
    ).fetchone()
    if not row:
        raise ApiError(404, "NOT_FOUND", "Assessment not found.")
    req_id = get_request_id(request)
    assert_case_access(conn, user, str(row["case_id"]), req_id)

    ts = utc_now()
    review_note = (body.note or body.notes or "").strip()
    conn.execute(
        "UPDATE agent_assessments SET human_review_status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?",
        (body.status, user["id"], ts, assessment_id),
    )
    summary_text = (
        f'{user.get("fullName", "Staff")} marked {row["agent_name"]} advisory output as "{body.status}"'
        + (f": {review_note}" if review_note else ".")
    )
    conn.execute(
        """INSERT INTO case_events
           (id, case_id, actor_id, actor_label, event_type, summary, related_resource_type, related_resource_id, created_at)
           VALUES (?, ?, ?, ?, 'assessment_reviewed', ?, 'agent_assessment', ?, ?)""",
        (str(uuid.uuid4()), row["case_id"], user["id"], str(user.get("fullName", "")), summary_text, assessment_id, ts),
    )
    if conn.in_transaction:
        conn.commit()
    write_audit(
        conn,
        actor_id=user.get("id"),
        actor_label=str(user.get("fullName", "")),
        actor_role=str(user.get("role", "")),
        action=f"Reviewed AI assessment ({body.status})",
        resource_type="agent_assessment",
        resource_id=assessment_id,
        outcome="updated",
        request_id=req_id,
        metadata={"agentName": row["agent_name"], "status": body.status},
    )
    if conn.in_transaction:
        conn.commit()
    BROKER.publish(
        "agent_run_updated",
        {"assessmentId": assessment_id, "status": body.status},
        case_id=str(row["case_id"]),
        roles=["responder", "supervisor", "admin"],
    )
    return ok_response(
        {"id": assessment_id, "human_review_status": body.status, "status": body.status, "reviewedAt": ts},
        request,
    )


@router.post("/cases/{case_id}/agent-ask")
async def case_copilot_ask(
    case_id: str,
    body: CopilotAskRequest,
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("responder", "supervisor", "admin")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    req_id = get_request_id(request)
    assert_case_access(conn, user, case_id, req_id)
    try:
        result = run_case_copilot(
            conn,
            case_id=case_id,
            question=body.question,
            actor=user,
            request_id=req_id,
            history=body.history,
            preferred_provider=body.provider,
            preferred_model=body.model,
            provider_override=_get_provider_override(request),
        )
        return ok_response(result, request)
    except ProviderError as exc:
        status_code = 503 if exc.code in {"PROVIDER_NOT_CONFIGURED", "BILLING_OR_PERMISSION_DENIED"} else 502
        raise ApiError(status_code, exc.code, str(exc)) from exc


@router.post("/evidence/{evidence_id}/attachments/{attachment_id}/analyze")
async def analyze_attachment_endpoint(
    evidence_id: str,
    attachment_id: str,
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("responder", "supervisor", "admin")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    # Private attachment inspection — path traversal orchestrator mein block hota hai aur human review mandatory hai
    ev = conn.execute("SELECT id, case_id FROM evidence WHERE id = ?", (evidence_id,)).fetchone()
    if not ev:
        raise ApiError(404, "NOT_FOUND", "Evidence record not found.")
    req_id = get_request_id(request)
    assert_case_access(conn, user, str(ev["case_id"]), req_id)
    try:
        result = run_attachment_analysis(
            conn,
            evidence_id=evidence_id,
            attachment_id=attachment_id,
            actor=user,
            request_id=req_id,
            provider_override=_get_provider_override(request),
        )
    except ValueError as exc:
        raise ApiError(404, "ATTACHMENT_UNAVAILABLE", str(exc)) from exc
    if result["status"] == "failed":
        code = result.get("errorCode") or "ANALYSIS_FAILED"
        status_code = 503 if code in {"PROVIDER_NOT_CONFIGURED", "BILLING_OR_PERMISSION_DENIED"} else 502
        raise ApiError(
            status_code,
            code,
            result.get("errorSummary") or "Attachment analysis failed.",
            details={"runId": result.get("runId")},
        )
    return ok_response(result, request, status_code=201)


# ── Media AI Endpoints ────────────────────────────────────────────────────────

@router.post("/public/cases/photo-search")
async def photo_search_endpoint(
    body: PhotoSearchRequest,
    request: Request,
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> JSONResponse:
    _check_public_rate_limit(request)
    result = run_photo_search(
        conn,
        image_base64=body.imageBase64,
        image_mime_type=body.imageMimeType,
        area_hint=body.areaHint,
        extra_notes=body.extraNotes,
        fallback_colors=body.fallbackColors,
        lang=body.lang,
        ai_client=_get_media_client_override(request),
    )
    return ok_response(result, request)


@router.post("/voice/tts")
async def voice_tts_endpoint(
    body: TtsRequest,
    request: Request,
) -> JSONResponse:
    _check_public_rate_limit(request)
    result = synthesize_speech_tts(
        text=body.text,
        lang=body.lang,
        fast=body.fast,
        ai_client=_get_media_client_override(request),
    )
    if not result["ok"]:
        raise ApiError(result["status_code"], result["code"], result["message"])
    return ok_response(result["data"], request)


@router.post("/voice/transcribe")
async def voice_transcribe_endpoint(
    body: TranscribeRequest,
    request: Request,
) -> JSONResponse:
    _check_public_rate_limit(request)
    result = transcribe_audio(
        audio_base64=body.audioBase64,
        mime_type=body.mimeType,
        lang=body.lang,
        ai_client=_get_media_client_override(request),
    )
    if not result["ok"]:
        raise ApiError(result["status_code"], result["code"], result["message"])
    return ok_response(result["data"], request)


@router.post("/voice/chat")
async def voice_chat_endpoint(
    body: VoiceChatRequest,
    request: Request,
) -> JSONResponse:
    _check_public_rate_limit(request)
    result = run_voice_chat(
        message=body.message,
        lang=body.lang,
        history=body.history,
        ai_client=_get_media_client_override(request),
    )
    if not result["ok"]:
        raise ApiError(result["status_code"], result["code"], result["message"])
    return ok_response(result["data"], request)


@router.post("/social/generate-alert")
async def social_generate_alert_endpoint(
    body: SocialAlertRequest,
    request: Request,
) -> JSONResponse:
    _check_public_rate_limit(request)
    result = generate_social_alert(
        case_reference=body.caseReference,
        display_name=body.displayName,
        protect_minor=body.protectMinor,
        approximate_age=body.approximateAge,
        city=body.city,
        location_text=body.locationText,
        last_seen_date=body.lastSeenDate,
        description=body.description,
        platform=body.platform,
        lang=body.lang,
        ai_client=_get_media_client_override(request),
    )
    return ok_response(result, request)
