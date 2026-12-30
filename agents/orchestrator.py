# KHOJ Sequential Multi-Agent Orchestrator (Phase 2)
# Simple, viva-friendly pipeline: Load Context -> Intake -> Evidence (+ Deterministic Match)
# -> Optional Consensus -> Planning -> Validate References -> Atomic DB Save -> Human Review.
from __future__ import annotations

import base64
import json
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from python_backend.auth import write_audit as _redacted_write_audit
from python_backend.db import with_transaction
from python_backend.duplicates import find_duplicate_matches

from .attachment_agent import run_attachment_agent
from .config import CONFIG
from .consensus_agent import run_consensus_agent
from .copilot_agent import run_copilot_agent
from .evidence_agent import run_evidence_agent
from .intake_agent import run_intake_agent
from .planning_agent import run_planning_agent
from .providers import (
    LLMProvider,
    MultimodalAttachmentInput,
    ProviderError,
    create_provider,
    filter_valid_references,
    get_active_providers,
)

EventPublisher = Callable[[str, Dict[str, Any], Optional[str], Optional[List[str]]], Any]


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _emit_event(
    publisher: Optional[EventPublisher],
    event_type: str,
    payload: Dict[str, Any],
    case_id: Optional[str],
) -> None:
    if publisher is None:
        return
    try:
        publisher(event_type, payload, case_id, ["responder", "supervisor", "admin"])
    except Exception:
        # Realtime notification failure must never break workflow persistence
        pass


def _write_audit(
    conn: sqlite3.Connection,
    actor: Dict[str, Any],
    action: str,
    resource_type: str,
    resource_id: str,
    outcome: str,
    request_id: str,
    metadata: Optional[Dict[str, Any]] = None,
) -> None:
    _redacted_write_audit(
        conn,
        actor_id=actor.get("id"),
        actor_label=str(actor.get("fullName", "System")),
        actor_role=str(actor.get("role", "responder")),
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        outcome=outcome,
        request_id=request_id,
        metadata=metadata,
    )


def _add_case_event(
    conn: sqlite3.Connection,
    case_id: str,
    actor_id: Optional[str],
    actor_label: str,
    event_type: str,
    summary: str,
    resource_type: str,
    resource_id: str,
) -> None:
    conn.execute(
        """INSERT INTO case_events
           (id, case_id, actor_id, actor_label, event_type, summary, related_resource_type, related_resource_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (str(uuid.uuid4()), case_id, actor_id, actor_label, event_type, summary, resource_type, resource_id, _utc_now()),
    )


def _load_authorized_case_bundle(conn: sqlite3.Connection, case_id: str) -> Dict[str, Any]:
    """Load minimized case JSON plus allowed record IDs and deterministic duplicate candidates."""
    # Pehle database se sirf authorized aur minimal fields uthatay hain taake sensitive
    # contact numbers ya doosre cases ki maloomat AI model ko kabhi na jayein.
    conn.row_factory = sqlite3.Row
    case_row = conn.execute(
        """SELECT id, case_reference, person_name, approximate_age, description,
                  last_known_location_text, location_label, last_known_at, unknowns_json, status,
                  category, category_details_json, report_type
           FROM cases WHERE id = ?""",
        (case_id,),
    ).fetchone()
    if not case_row:
        raise ValueError("Case not found for agent workflow.")

    evidence_rows = conn.execute(
        """SELECT id, source_type, source_label, title, description, observation_at, verification_status, reliability_note
           FROM evidence WHERE case_id = ? ORDER BY submitted_at DESC LIMIT 25""",
        (case_id,),
    ).fetchall()
    task_rows = conn.execute(
        """SELECT id, title, priority, status, completion_notes
           FROM verification_tasks WHERE case_id = ? ORDER BY updated_at DESC LIMIT 20""",
        (case_id,),
    ).fetchall()
    referral_rows = conn.execute(
        """SELECT r.id, o.name AS organization_name, r.category, r.status, r.approved_status_note
           FROM referrals r JOIN organizations o ON o.id = r.organization_id
           WHERE r.case_id = ? ORDER BY r.updated_at DESC LIMIT 15""",
        (case_id,),
    ).fetchall()

    # Inhi verified IDs ke khilaf hum baad mein AI ke references aur citations check kartay hain
    allowed_ids: Set[str] = {str(case_row["id"]), str(case_row["case_reference"])}
    allowed_ids.update(str(r["id"]) for r in evidence_rows)
    allowed_ids.update(str(r["id"]) for r in task_rows)
    allowed_ids.update(str(r["id"]) for r in referral_rows)

    # Active cases ke khilaf deterministic duplicate matching chalatay hain (current case exclude)
    other_rows = conn.execute(
        """SELECT id, case_reference, person_name, approximate_age, last_known_location_text,
                  description, status, created_at, category, category_details_json, report_type
           FROM cases
           WHERE id != ? AND status IN ('submitted','under_review','active','awaiting_information')
           ORDER BY updated_at DESC LIMIT 50""",
        (case_id,),
    ).fetchall()

    def _safe_json_obj(raw: Any) -> Dict[str, Any]:
        try:
            parsed = json.loads(raw or "{}")
            return parsed if isinstance(parsed, dict) else {}
        except (TypeError, ValueError):
            return {}

    candidates = [
        {
            "id": str(r["id"]),
            "reference": str(r["case_reference"]),
            "personName": r["person_name"],
            "approximateAge": r["approximate_age"],
            "locationText": r["last_known_location_text"],
            "description": str(r["description"] or ""),
            "status": str(r["status"]),
            "createdAt": r["created_at"],
            "category": r["category"] or "missing_person",
            "reportType": r["report_type"] or "missing",
            "categoryDetails": _safe_json_obj(r["category_details_json"]),
        }
        for r in other_rows
    ]
    deterministic_matches = find_duplicate_matches(
        {
            "excludeId": str(case_row["id"]),
            "personName": case_row["person_name"],
            "approximateAge": case_row["approximate_age"],
            "locationText": case_row["last_known_location_text"],
            "description": str(case_row["description"] or ""),
            "reportType": case_row["report_type"] or "missing",
            "categoryDetails": _safe_json_obj(case_row["category_details_json"]),
        },
        candidates,
    )
    # Candidate match IDs bhi duplicate references ke liye allowed set mein add kartay hain
    allowed_duplicate_ids = allowed_ids | {str(m["id"]) for m in deterministic_matches if m.get("id")} | {
        str(m["reference"]) for m in deterministic_matches if m.get("reference")
    }

    payload = {
        "case_id": case_row["id"],
        "case_reference": case_row["case_reference"],
        "status": case_row["status"],
        "person_label": case_row["person_name"] or "Unknown",
        "approximate_age": case_row["approximate_age"] or "Unknown",
        "description": case_row["description"],
        "last_known_area": case_row["last_known_location_text"] or "Unknown",
        "location_label": case_row["location_label"],
        "last_known_at": case_row["last_known_at"] or "Unknown",
        "explicit_unknowns": json.loads(case_row["unknowns_json"] or "[]"),
        "evidence_records": [dict(r) for r in evidence_rows],
        "existing_tasks": [dict(r) for r in task_rows],
        "referrals": [dict(r) for r in referral_rows],
    }
    return {
        "minimized_context": json.dumps(payload, indent=2),
        "allowed_ids": allowed_ids,
        "allowed_duplicate_ids": allowed_duplicate_ids,
        "deterministic_matches": deterministic_matches,
        "evidence_count": len(evidence_rows),
    }


def build_minimized_case_context(conn: sqlite3.Connection, case_id: str) -> str:
    """Backward-compatible helper returning only the minimized case JSON string."""
    return _load_authorized_case_bundle(conn, case_id)["minimized_context"]


def _validate_workflow_references(
    planning_result: Dict[str, Any],
    evidence_result: Optional[Dict[str, Any]],
    allowed_ids: Set[str],
    allowed_duplicate_ids: Set[str],
) -> List[str]:
    """Strip hallucinated/unauthorized record IDs before persisting assessments."""
    # Yeh step yaqeeni banata hai ke AI koi fake evidence ID ya unauthorized case ID save na kare
    warnings: List[str] = []
    for task in planning_result.get("recommended_tasks") or []:
        valid_ids, invalid_ids = filter_valid_references(
            task.get("supporting_evidence_ids") or [],
            allowed_ids,
        )
        task["supporting_evidence_ids"] = valid_ids
        if invalid_ids:
            warnings.append(
                f"Removed unverified supporting_evidence_ids from task '{task.get('title', '')}': {', '.join(invalid_ids[:4])}"
            )
    if evidence_result:
        for bucket, pool in (
            ("potential_duplicates", allowed_duplicate_ids),
            ("potential_contradictions", allowed_ids),
            ("missing_information", allowed_ids),
        ):
            for item in evidence_result.get(bucket) or []:
                valid_ids, invalid_ids = filter_valid_references(
                    item.get("related_record_ids") or [],
                    pool,
                )
                item["related_record_ids"] = valid_ids
                if invalid_ids:
                    warnings.append(
                        f"Removed unverified related_record_ids in {bucket}: {', '.join(invalid_ids[:4])}"
                    )
    return warnings


def _resolve_routed_provider(
    agent_name: str,
    primary: LLMProvider,
    agent_routing: Optional[Dict[str, Any]],
    provider_override: Optional[LLMProvider],
) -> LLMProvider:
    if provider_override is not None:
        return provider_override
    routed = (agent_routing or {}).get(agent_name) or {}
    if routed.get("provider") or routed.get("model"):
        return create_provider(
            routed.get("provider") or primary.provider_name,
            routed.get("model") or primary.model_name,
        )
    return primary


def run_agent_workflow(
    conn: sqlite3.Connection,
    case_id: str,
    trigger_type: str,
    actor: Dict[str, Any],
    request_id: str,
    preferred_provider: Optional[str] = None,
    preferred_model: Optional[str] = None,
    agent_routing: Optional[Dict[str, Any]] = None,
    consensus_mode: bool = False,
    provider_override: Optional[LLMProvider] = None,
    secondary_provider_override: Optional[LLMProvider] = None,
    event_publisher: Optional[EventPublisher] = None,
) -> Dict[str, Any]:
    started_ms = time.monotonic() * 1000
    started_at = _utc_now()
    run_id = str(uuid.uuid4())
    step_trace: List[Dict[str, Any]] = []

    providers = (
        {"primary": provider_override, "fallback": None}
        if provider_override
        else get_active_providers(preferred_provider, preferred_model)
    )
    primary: LLMProvider = providers["primary"]
    fallback: Optional[LLMProvider] = providers["fallback"]
    active_provider = primary
    fallback_used = False
    fallback_reason: Optional[str] = None
    consensus_used = False
    model_summary = (
        f"routed({((agent_routing.get('intake') or {}).get('model') or primary.model_name)}/"
        f"{((agent_routing.get('evidence') or {}).get('model') or primary.model_name)}/"
        f"{((agent_routing.get('planning') or {}).get('model') or primary.model_name)})"
        if agent_routing
        else primary.model_name
    )

    # Pehle running record insert kartay hain taake SSE aur UI ko live progress nazar aaye
    conn.execute(
        """INSERT INTO agent_runs
           (id, case_id, trigger_type, provider, model, fallback_used, workflow_status, started_by, started_at, is_synthetic)
           VALUES (?, ?, ?, ?, ?, 0, 'running', ?, ?, 0)""",
        (run_id, case_id, trigger_type, primary.provider_name, model_summary, actor["id"], started_at),
    )
    if conn.in_transaction:
        conn.commit()
    _emit_event(event_publisher, "agent_run_progress", {"runId": run_id, "step": "started", "status": "running"}, case_id)

    def _invoke_with_fallback(
        agent_provider: LLMProvider,
        fn: Callable[[LLMProvider], Dict[str, Any]],
    ) -> Tuple[Dict[str, Any], LLMProvider]:
        nonlocal active_provider, fallback_used, fallback_reason
        try:
            return fn(agent_provider), agent_provider
        except Exception as err:
            # Known 403 billing failure ko blindly retry nahi kartay; sirf separate fallback provider allowed hai
            if fallback is not None and not fallback_used:
                fallback_used = True
                fallback_reason = (
                    f"{err.code}: {err}" if isinstance(err, ProviderError) else "Primary provider failed."
                )
                active_provider = fallback
                return fn(fallback), fallback
            raise

    try:
        # Step 1: Authorized case context + deterministic duplicate candidates load karo
        t_ctx = time.monotonic() * 1000
        bundle = _load_authorized_case_bundle(conn, case_id)
        minimized_context = bundle["minimized_context"]
        evidence_count = bundle["evidence_count"]
        deterministic_matches = bundle["deterministic_matches"]
        step_trace.append({
            "node": "load_context",
            "status": "succeeded",
            "provider": "sqlite",
            "model": "minimized_authorized_view",
            "durationMs": int(time.monotonic() * 1000 - t_ctx),
            "deterministicMatches": len(deterministic_matches),
        })

        intake_result: Optional[Dict[str, Any]] = None
        evidence_result: Optional[Dict[str, Any]] = None
        consensus_summary: Optional[Dict[str, Any]] = None

        should_intake = trigger_type in {"new_report", "manual_reassessment", "retry"}
        should_evidence = trigger_type != "task_outcome" or evidence_count > 0

        # Step 2: Intake Agent
        if should_intake:
            intake_provider = _resolve_routed_provider("intake", primary, agent_routing, provider_override)
            t0 = time.monotonic() * 1000
            intake_result, used_in = _invoke_with_fallback(
                intake_provider,
                lambda p: run_intake_agent(p, minimized_context),
            )
            step_trace.append({
                "node": "intake_agent",
                "status": "succeeded",
                "provider": used_in.provider_name,
                "model": used_in.model_name,
                "durationMs": int(time.monotonic() * 1000 - t0),
            })
            _emit_event(event_publisher, "agent_run_progress", {"runId": run_id, "step": "intake_agent", "status": "succeeded"}, case_id)
        else:
            step_trace.append({"node": "intake_agent", "status": "skipped", "provider": "none", "model": "trigger_skipped", "durationMs": 0})

        # Step 3: Evidence Intelligence Agent (+ deterministic duplicate engine)
        if should_evidence:
            ev_provider = _resolve_routed_provider("evidence", primary, agent_routing, provider_override)
            t0 = time.monotonic() * 1000
            evidence_result, used_ev = _invoke_with_fallback(
                ev_provider,
                lambda p: run_evidence_agent(p, minimized_context, deterministic_matches),
            )
            step_trace.append({
                "node": "evidence_agent",
                "status": "succeeded",
                "provider": used_ev.provider_name,
                "model": used_ev.model_name,
                "durationMs": int(time.monotonic() * 1000 - t0),
            })
            _emit_event(event_publisher, "agent_run_progress", {"runId": run_id, "step": "evidence_agent", "status": "succeeded"}, case_id)

            # Step 4: Optional Consensus Cross-Check (sirf tab jab consensus_mode=True aur second provider ready ho)
            if consensus_mode:
                secondary: Optional[LLMProvider]
                if secondary_provider_override is not None:
                    secondary = secondary_provider_override
                elif provider_override is not None:
                    secondary = provider_override
                elif used_ev.provider_name == "gemini" and CONFIG.ai.deepseek.api_key:
                    secondary = create_provider("deepseek", "deepseek-chat")
                elif used_ev.provider_name == "deepseek" and CONFIG.ai.gemini.api_key:
                    secondary = create_provider("gemini", "gemini-helium")
                elif CONFIG.ai.gemini.api_key:
                    alt_model = "gemini-4-hydrogen" if used_ev.model_name == "gemini-3.5-flash-lite" else "gemini-3.5-flash-lite"
                    secondary = create_provider("gemini", alt_model)
                else:
                    secondary = None

                if secondary is not None and secondary.is_configured():
                    tc = time.monotonic() * 1000
                    consensus_summary = run_consensus_agent(secondary, minimized_context, evidence_result)
                    consensus_used = True
                    step_trace.append({
                        "node": "consensus_cross_check",
                        "status": "succeeded",
                        "provider": secondary.provider_name,
                        "model": secondary.model_name,
                        "durationMs": int(time.monotonic() * 1000 - tc),
                    })
                    _emit_event(event_publisher, "agent_run_progress", {"runId": run_id, "step": "consensus_cross_check", "status": "succeeded"}, case_id)
                else:
                    step_trace.append({
                        "node": "consensus_cross_check",
                        "status": "skipped",
                        "provider": "none",
                        "model": "secondary_unconfigured",
                        "durationMs": 0,
                    })
        else:
            step_trace.append({"node": "evidence_agent", "status": "skipped", "provider": "none", "model": "no_evidence_records", "durationMs": 0})

        # Step 5: Planning Agent (prioritized human tasks only; no auto-execution)
        plan_provider = _resolve_routed_provider("planning", primary, agent_routing, provider_override)
        tp = time.monotonic() * 1000
        planning_result, used_pl = _invoke_with_fallback(
            plan_provider,
            lambda p: run_planning_agent(p, minimized_context, evidence_result),
        )
        step_trace.append({
            "node": "planning_agent",
            "status": "succeeded",
            "provider": used_pl.provider_name,
            "model": used_pl.model_name,
            "durationMs": int(time.monotonic() * 1000 - tp),
        })

        # Step 6: Validate references & add bounded verification note if consensus disagreed
        reference_warnings = _validate_workflow_references(
            planning_result,
            evidence_result,
            bundle["allowed_ids"],
            bundle["allowed_duplicate_ids"],
        )
        if consensus_summary and consensus_summary.get("divergentIssueTypes"):
            planning_result["unresolved_questions"] = list(planning_result.get("unresolved_questions") or []) + [
                f"Consensus disagreement on: {', '.join(consensus_summary['divergentIssueTypes'])}. Human verification prioritized."
            ]
        if reference_warnings:
            planning_result["limitations"] = (list(planning_result.get("limitations") or []) + reference_warnings)[:15]
        step_trace.append({
            "node": "validate_references",
            "status": "succeeded",
            "provider": "deterministic",
            "model": "reference_guard",
            "durationMs": 0,
            "warningsCount": len(reference_warnings),
        })

        # Step 7: Atomic transaction mein tamaam outputs save karo taake partial records na bachein
        completed_at = _utc_now()
        duration_ms = int(time.monotonic() * 1000 - started_ms)
        assessments_to_save = [
            ("intake_agent", intake_result),
            ("evidence_agent", evidence_result),
            ("consensus_agent", consensus_summary),
            ("planning_agent", planning_result),
        ]
        parts = [
            f"{len(evidence_result['potential_contradictions'])} conflict(s), {len(evidence_result['potential_duplicates'])} duplicate candidate(s)"
            if evidence_result
            else "Planning reassessment completed",
            f"{len(planning_result['recommended_tasks'])} task recommendation(s)",
        ]
        if consensus_summary:
            parts.append(f"Dual-model check ({consensus_summary['secondaryProvider']}/{consensus_summary['secondaryModel']})")
        result_summary = " · ".join(parts)

        with with_transaction(conn):
            for name, data in assessments_to_save:
                if data is not None:
                    conn.execute(
                        """INSERT INTO agent_assessments
                           (id, agent_run_id, case_id, agent_name, schema_version, result_json, human_review_status, created_at)
                           VALUES (?, ?, ?, ?, '2.1', ?, 'pending_review', ?)""",
                        (str(uuid.uuid4()), run_id, case_id, name, json.dumps(data), completed_at),
                    )
            conn.execute(
                """UPDATE agent_runs
                   SET provider = ?, model = ?, fallback_used = ?, fallback_reason = ?, workflow_status = 'succeeded',
                       completed_at = ?, duration_ms = ?, result_summary = ?
                   WHERE id = ?""",
                (
                    active_provider.provider_name,
                    model_summary,
                    1 if fallback_used else 0,
                    fallback_reason,
                    completed_at,
                    duration_ms,
                    result_summary,
                    run_id,
                ),
            )
            _add_case_event(
                conn,
                case_id,
                actor["id"],
                "KHOJ Python Agent Orchestrator",
                "agent_run_succeeded",
                f"Multi-agent assessment succeeded ({active_provider.provider_name}/{model_summary}): {result_summary}.",
                "agent_run",
                run_id,
            )
            _write_audit(
                conn,
                actor,
                f"Executed Python multi-agent workflow ({trigger_type}{'+consensus' if consensus_used else ''})",
                "agent_run",
                run_id,
                "allowed",
                request_id,
                {
                    "provider": active_provider.provider_name,
                    "model": model_summary,
                    "fallbackUsed": fallback_used,
                    "consensusUsed": consensus_used,
                    "referenceWarnings": len(reference_warnings),
                },
            )

        _emit_event(
            event_publisher,
            "agent_run_completed",
            {"runId": run_id, "status": "succeeded", "summary": result_summary},
            case_id,
        )
        return {
            "runId": run_id,
            "status": "succeeded",
            "provider": active_provider.provider_name,
            "model": model_summary,
            "fallbackUsed": fallback_used,
            "durationMs": duration_ms,
            "consensusUsed": consensus_used,
            "stepTrace": step_trace,
            "referenceWarnings": reference_warnings,
            "intakeResult": intake_result,
            "evidenceResult": evidence_result,
            "planningResult": planning_result,
            "consensusSummary": consensus_summary,
            "requiresHumanReview": True,
            "engine": "python",
        }
    except Exception as err:
        # Failure ki soorat mein koi fabricated assessment save nahi hoti; sirf clean failure record hota hai
        completed_at = _utc_now()
        duration_ms = int(time.monotonic() * 1000 - started_ms)
        error_code = err.code if isinstance(err, ProviderError) else "ORCHESTRATOR_ERROR"
        safe_summary = (
            str(err)
            if isinstance(err, ProviderError)
            else "Multi-agent assessment could not be completed. Manual review remains available."
        )
        with with_transaction(conn):
            conn.execute(
                """UPDATE agent_runs
                   SET provider = ?, model = ?, fallback_used = ?, fallback_reason = ?, workflow_status = 'failed',
                       completed_at = ?, duration_ms = ?, error_code = ?, error_summary = ?
                   WHERE id = ?""",
                (
                    active_provider.provider_name,
                    model_summary,
                    1 if fallback_used else 0,
                    fallback_reason,
                    completed_at,
                    duration_ms,
                    error_code,
                    safe_summary,
                    run_id,
                ),
            )
            _write_audit(
                conn,
                actor,
                f"Python multi-agent workflow failed ({error_code})",
                "agent_run",
                run_id,
                "failed",
                request_id,
                {"provider": active_provider.provider_name, "errorCode": error_code},
            )
        _emit_event(
            event_publisher,
            "agent_run_failed",
            {"runId": run_id, "status": "failed", "errorCode": error_code},
            case_id,
        )
        return {
            "runId": run_id,
            "status": "failed",
            "provider": active_provider.provider_name,
            "model": model_summary,
            "fallbackUsed": fallback_used,
            "durationMs": duration_ms,
            "consensusUsed": False,
            "stepTrace": step_trace,
            "errorCode": error_code,
            "errorSummary": safe_summary,
            "engine": "python",
        }


def run_attachment_analysis(
    conn: sqlite3.Connection,
    evidence_id: str,
    attachment_id: str,
    actor: Dict[str, Any],
    request_id: str,
    provider_override: Optional[LLMProvider] = None,
) -> Dict[str, Any]:
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        """SELECT a.id, a.case_id, a.evidence_id, a.storage_path, a.original_filename, a.mime_type, e.title, e.description
           FROM attachments a JOIN evidence e ON e.id = a.evidence_id
           WHERE a.id = ? AND a.evidence_id = ?""",
        (attachment_id, evidence_id),
    ).fetchone()
    if not row:
        raise ValueError("Attachment not found.")

    # Path traversal rokne ke liye resolved file path ko strictly private storage directory ke andar check kartay hain
    base_dir = CONFIG.private_storage_dir.resolve()
    resolved = (base_dir / Path(str(row["storage_path"])).name).resolve()
    if not str(resolved).startswith(str(base_dir) + "/") or not resolved.exists():
        raise ValueError("Attachment file is unavailable on disk.")

    b64_data = base64.b64encode(resolved.read_bytes()).decode("ascii")
    provider = provider_override or create_provider("gemini", CONFIG.ai.gemini.model)
    run_id = str(uuid.uuid4())
    started_at = _utc_now()
    started_ms = time.monotonic() * 1000
    conn.execute(
        """INSERT INTO agent_runs
           (id, case_id, trigger_type, provider, model, fallback_used, workflow_status, started_by, started_at, is_synthetic)
           VALUES (?, ?, 'new_evidence', ?, ?, 0, 'running', ?, ?, 0)""",
        (run_id, row["case_id"], provider.provider_name, provider.model_name, actor["id"], started_at),
    )
    if conn.in_transaction:
        conn.commit()
    try:
        analysis = run_attachment_agent(
            provider,
            MultimodalAttachmentInput(
                mime_type=str(row["mime_type"]),
                base64_data=b64_data,
                filename=str(row["original_filename"]),
            ),
            str(row["evidence_id"]),
            str(row["title"]),
            str(row["description"]),
        )
        completed_at = _utc_now()
        enriched = {
            **analysis,
            "evidence_id": row["evidence_id"],
            "attachment_id": row["id"],
            "filename": row["original_filename"],
        }
        with with_transaction(conn):
            conn.execute(
                """INSERT INTO agent_assessments
                   (id, agent_run_id, case_id, agent_name, schema_version, result_json, human_review_status, created_at)
                   VALUES (?, ?, ?, 'attachment_agent', '2.1', ?, 'pending_review', ?)""",
                (str(uuid.uuid4()), run_id, row["case_id"], json.dumps(enriched), completed_at),
            )
            conn.execute(
                """UPDATE agent_runs SET workflow_status = 'succeeded', completed_at = ?, duration_ms = ?, result_summary = ?
                   WHERE id = ?""",
                (
                    completed_at,
                    int(time.monotonic() * 1000 - started_ms),
                    f"Multimodal attachment inspected ({row['original_filename']})",
                    run_id,
                ),
            )
            _write_audit(
                conn,
                actor,
                f"Analyzed private attachment ({row['original_filename']})",
                "attachment",
                str(row["id"]),
                "allowed",
                request_id,
                {"provider": provider.provider_name, "model": provider.model_name, "runId": run_id},
            )
        return {
            "runId": run_id,
            "status": "succeeded",
            "provider": provider.provider_name,
            "model": provider.model_name,
            "analysis": analysis,
            "engine": "python",
        }
    except Exception as err:
        error_code = err.code if isinstance(err, ProviderError) else "ANALYSIS_FAILED"
        error_summary = str(err) if isinstance(err, ProviderError) else "Attachment analysis failed."
        conn.execute(
            """UPDATE agent_runs SET workflow_status = 'failed', completed_at = ?, duration_ms = ?, error_code = ?, error_summary = ?
               WHERE id = ?""",
            (_utc_now(), int(time.monotonic() * 1000 - started_ms), error_code, error_summary, run_id),
        )
        if conn.in_transaction:
            conn.commit()
        return {
            "runId": run_id,
            "status": "failed",
            "provider": provider.provider_name,
            "model": provider.model_name,
            "errorCode": error_code,
            "errorSummary": error_summary,
            "engine": "python",
        }


def run_case_copilot(
    conn: sqlite3.Connection,
    case_id: str,
    question: str,
    actor: Dict[str, Any],
    request_id: str,
    history: Optional[List[Dict[str, str]]] = None,
    preferred_provider: Optional[str] = None,
    preferred_model: Optional[str] = None,
    provider_override: Optional[LLMProvider] = None,
) -> Dict[str, Any]:
    started_ms = time.monotonic() * 1000
    bundle = _load_authorized_case_bundle(conn, case_id)
    provider = provider_override or create_provider(
        preferred_provider or CONFIG.ai.provider,
        preferred_model,
    )
    response = run_copilot_agent(
        provider,
        bundle["minimized_context"],
        question,
        history,
        allowed_record_ids=bundle["allowed_ids"],
    )
    _write_audit(
        conn,
        actor,
        "Queried Python grounded case copilot",
        "case",
        case_id,
        "allowed",
        request_id,
        {
            "provider": provider.provider_name,
            "model": provider.model_name,
            "citationsCount": len(response.get("cited_record_ids") or []),
        },
    )
    if conn.in_transaction:
        conn.commit()
    return {
        "provider": provider.provider_name,
        "model": provider.model_name,
        "durationMs": int(time.monotonic() * 1000 - started_ms),
        "response": response,
        "engine": "python",
    }
