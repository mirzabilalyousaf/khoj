# Phase 3 End-to-End Integration, Contract Parity & Security Tests (offline mocked)
from __future__ import annotations

import queue
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict

import pytest
from fastapi.testclient import TestClient

from agents import orchestrator as orchestrator_mod
from agents.providers import LLMProvider, ProviderError, StructuredOutputRequest, reset_provider_cooldowns
from python_backend import media_ai
from python_backend.auth import (
    authenticate_user,
    create_session,
    record_approval_decision,
    register_user,
)
from python_backend.db import open_connection, run_migrations, utc_now
from python_backend.main import app
from python_backend.realtime import BROKER, RealtimeClient


class _DemoMockProvider(LLMProvider):
    provider_name = "gemini"
    model_name = "mock-gemini-phase3"

    def __init__(self, fail_with: Exception | None = None) -> None:
        self._fail_with = fail_with

    def is_configured(self) -> bool:
        return True

    def supports_multimodal(self) -> bool:
        return True

    def generate_structured_output(self, req: StructuredOutputRequest) -> Dict[str, Any]:
        if self._fail_with is not None:
            raise self._fail_with
        if req.agent_name == "intake_agent":
            return req.validator({
                "summary": "Synthetic demo intake parsed.",
                "extracted_fields": [{
                    "field_name": "area",
                    "value": "Model Town Park (Synthetic)",
                    "source_text": "Model Town Park",
                    "source_reference": "case-demo-1",
                    "extraction_note": "From synthetic report",
                    "requires_human_review": False,  # Forced True by validator
                }],
                "missing_fields": ["Exact CCTV window"],
                "ambiguities": [],
                "source_references": ["case-demo-1"],
                "limitations": ["Synthetic demonstration data only"],
            })
        if req.agent_name == "evidence_agent":
            return req.validator({
                "summary": "One unverified sighting note checked.",
                "potential_duplicates": [],
                "potential_contradictions": [],
                "missing_information": [{
                    "related_record_ids": ["ev-demo-1"],
                    "issue_type": "missing_information",
                    "explanation": "Independent timestamp confirmation needed.",
                    "supporting_references": ["ev-demo-1"],
                    "requires_human_review": True,
                }],
                "verification_questions": ["Confirm sighting clock time?"],
                "limitations": ["Advisory only"],
            })
        if req.agent_name == "attachment_agent":
            return req.validator({
                "summary": "Synthetic receipt inspected.",
                "observed_details": ["Timestamp 14:20 visible"],
                "extracted_text_snippets": ["Gate 3 Entry Ticket"],
                "uncertainties": ["Paper crease obscures year"],
                "verification_questions": ["Verify ticket with security desk?"],
                "limitations": ["Human confirmation required"],
                "requires_human_review": True,
            })
        if req.agent_name == "case_copilot":
            return req.validator({
                "answer": "Gate 3 note is logged in ev-demo-1.",
                "cited_record_ids": ["ev-demo-1", "fake-cross-case-id"],
                "explicit_unknowns": ["Exact exit gate"],
                "suggested_next_checks": ["Check Gate 3 camera log"],
                "uncertainty_note": "Authorized case only.",
                "requires_human_review": True,
            })
        return req.validator({
            "summary": "Explainable verification plan generated.",
            "recommended_tasks": [{
                "title": "Verify Gate 3 CCTV",
                "description": "Ask park security for 14:00-15:00 synthetic log.",
                "priority": "high",
                "priority_reason": "Supports unverified ev-demo-1 sighting.",
                "supporting_evidence_ids": ["ev-demo-1", "ghost-ev-999"],
                "required_role": "responder",
                "approval_level": "supervisor",
                "completion_criteria": "Security desk confirmation recorded.",
                "requires_human_review": True,
            }],
            "unresolved_questions": ["Confirm direction of exit."],
            "limitations": ["No autonomous action taken."],
        })


@pytest.fixture(autouse=True)
def _reset_app():
    reset_provider_cooldowns()
    media_ai.reset_media_state()
    yield
    reset_provider_cooldowns()
    media_ai.reset_media_state()
    app.state.db_override = None
    app.state.agent_provider_override = None
    app.state.media_ai_client_override = None


def test_phase3_api_health_and_v1beta_audio_client():
    # /api/v1/health exposes exact frontend contract without leaking secrets
    client = TestClient(app)
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["service"] == "KHOJ"
    assert len(data["modelCatalog"]) == 5
    assert "api_key" not in str(data).lower()
    assert "aiza" not in str(data).lower()

    # Audio client must target v1beta so gemini-3.5-transcribe & TTS resolve properly
    audio_client = media_ai._default_audio_genai_client()
    if audio_client is not None:
        assert audio_client._api_client._http_options.api_version == "v1beta"


def test_phase3_voice_chat_billing_cooldown():
    calls = {"n": 0}

    class _Fake403:
        class interactions:
            @staticmethod
            def create(**kwargs):
                calls["n"] += 1
                raise RuntimeError("HTTP 403 permission_denied billing required")

    r1 = media_ai.run_voice_chat(message="Hello", lang="en", ai_client=_Fake403())
    assert r1["ok"] is False
    assert r1["status_code"] == 503
    assert r1["code"] == "CHAT_BILLING_REQUIRED"
    assert calls["n"] == 1

    # Second call skipped immediately due to 15-min cooldown
    r2 = media_ai.run_voice_chat(message="Hello again", lang="en", ai_client=_Fake403())
    assert r2["code"] == "CHAT_BILLING_REQUIRED"
    assert calls["n"] == 1


def test_phase3_complete_end_to_end_demo_workflow(tmp_path: Path, monkeypatch):
    """Simulates the complete 11-step synthetic demonstration workflow end-to-end."""
    db_file = tmp_path / "phase3_e2e.sqlite"
    storage_dir = tmp_path / "private"
    storage_dir.mkdir()
    conn = open_connection(db_file)
    run_migrations(conn)
    monkeypatch.setattr(
        orchestrator_mod,
        "CONFIG",
        replace(orchestrator_mod.CONFIG, private_storage_dir=storage_dir),
    )

    ts = utc_now()
    # Step 1: Bootstrap first admin + create responder & two distinct supervisors
    admin_reg = register_user(conn, email="admin@demo.local", password="StrongAdmin!1", full_name="Demo Admin")
    assert admin_reg["user"]["role"] == "admin"

    sup1_reg = register_user(conn, email="sup1@demo.local", password="StrongSup1!1", full_name="Supervisor Alpha")
    sup2_reg = register_user(conn, email="sup2@demo.local", password="StrongSup2!1", full_name="Supervisor Beta")
    resp_reg = register_user(conn, email="resp@demo.local", password="StrongResp!1", full_name="Responder Demo")
    pub_reg = register_user(conn, email="pub@demo.local", password="StrongPub!1", full_name="Public Demo")

    conn.execute("UPDATE profiles SET role = 'supervisor' WHERE id IN (?, ?)", (sup1_reg["user"]["id"], sup2_reg["user"]["id"]))
    conn.execute("UPDATE profiles SET role = 'responder' WHERE id = ?", (resp_reg["user"]["id"],))
    conn.commit()

    auth_resp = authenticate_user(conn, email="resp@demo.local", password="StrongResp!1")
    assert auth_resp is not None
    tok_resp = auth_resp["token"]
    tok_pub = create_session(conn, pub_reg["user"]["id"])["token"]

    # Step 2-4: Synthetic case + evidence + private attachment on disk
    conn.execute(
        """INSERT INTO cases (id, case_reference, person_name, approximate_age, description, last_known_location_text, location_label, status, category, report_type, assigned_responder_id, is_synthetic, created_at, updated_at)
           VALUES ('case-demo-1', 'KHOJ-DEMO-001', 'Synthetic Subject A', '19', 'Synthetic demo record: last seen near Model Town Park Gate 3.', 'Model Town Park Lahore', 'reported', 'active', 'missing_person', 'missing', ?, 1, ?, ?)""",
        (resp_reg["user"]["id"], ts, ts),
    )
    conn.execute(
        """INSERT INTO evidence (id, case_id, source_type, source_label, title, description, submitted_at, reliability_note, verification_status, location_label, created_at, updated_at)
           VALUES ('ev-demo-1', 'case-demo-1', 'witness_statement', 'Synthetic Witness', 'Gate 3 ticket', 'Entry ticket reported at 14:20.', ?, 'Unverified', 'unverified', 'reported', ?, ?)""",
        (ts, ts, ts),
    )
    (storage_dir / "ticket.txt").write_text("Gate 3 Entry Ticket 14:20", encoding="utf-8")
    conn.execute(
        """INSERT INTO attachments (id, case_id, evidence_id, storage_path, original_filename, mime_type, size_bytes, uploaded_by, created_at)
           VALUES ('att-demo-1', 'case-demo-1', 'ev-demo-1', 'ticket.txt', 'ticket.txt', 'text/plain', 25, ?, ?)""",
        (resp_reg["user"]["id"], ts),
    )
    # Traversal attempt row
    (tmp_path / "outside.txt").write_text("NOPE", encoding="utf-8")
    conn.execute(
        """INSERT INTO attachments (id, case_id, evidence_id, storage_path, original_filename, mime_type, size_bytes, uploaded_by, created_at)
           VALUES ('att-trav-1', 'case-demo-1', 'ev-demo-1', '../outside.txt', 'outside.txt', 'text/plain', 4, ?, ?)""",
        (resp_reg["user"]["id"], ts),
    )
    conn.commit()

    # Subscribe authorized responder + unauthorized public SSE clients
    q_resp: "queue.Queue[str]" = queue.Queue()
    q_pub: "queue.Queue[str]" = queue.Queue()
    c_resp = RealtimeClient("sse-r", resp_reg["user"]["id"], "responder", None, q_resp)
    c_pub = RealtimeClient("sse-p", pub_reg["user"]["id"], "public_user", None, q_pub)
    BROKER.add_client(c_resp)
    BROKER.add_client(c_pub)

    app.state.db_override = conn
    app.state.agent_provider_override = _DemoMockProvider()
    client = TestClient(app)

    try:
        # Step 4b: Attachment analysis succeeds for valid file, blocks traversal & public user
        r_att_ok = client.post(
            "/api/v1/evidence/ev-demo-1/attachments/att-demo-1/analyze",
            headers={"Authorization": f"Bearer {tok_resp}"},
        )
        assert r_att_ok.status_code == 201
        assert r_att_ok.json()["data"]["analysis"]["requires_human_review"] is True

        r_att_trav = client.post(
            "/api/v1/evidence/ev-demo-1/attachments/att-trav-1/analyze",
            headers={"Authorization": f"Bearer {tok_resp}"},
        )
        assert r_att_trav.status_code == 404

        r_att_pub = client.post(
            "/api/v1/evidence/ev-demo-1/attachments/att-demo-1/analyze",
            headers={"Authorization": f"Bearer {tok_pub}"},
        )
        assert r_att_pub.status_code == 403

        # Step 5-7: Sequential multi-agent workflow (Intake -> Evidence -> Planning -> Reference Guard)
        r_wf = client.post(
            "/api/v1/cases/case-demo-1/agent-runs",
            json={"triggerType": "manual_reassessment", "consensusMode": False},
            headers={"Authorization": f"Bearer {tok_resp}"},
        )
        assert r_wf.status_code == 201
        wf_data = r_wf.json()["data"]
        assert wf_data["intakeResult"]["extracted_fields"][0]["requires_human_review"] is True
        assert wf_data["planningResult"]["recommended_tasks"][0]["supporting_evidence_ids"] == ["ev-demo-1"]
        assert wf_data["requiresHumanReview"] is True

        # Grounded Copilot strips cross-case/hallucinated citation
        r_ask = client.post(
            "/api/v1/cases/case-demo-1/agent-ask",
            json={"question": "Which ticket was reported?"},
            headers={"Authorization": f"Bearer {tok_resp}"},
        )
        assert r_ask.status_code == 200
        assert r_ask.json()["data"]["response"]["cited_record_ids"] == ["ev-demo-1"]

        # Step 8-9: Human reviews assessment (uses Node-compatible 'note' field & returns human_review_status)
        r_runs = client.get("/api/v1/cases/case-demo-1/agent-runs", headers={"Authorization": f"Bearer {tok_resp}"})
        assessment_id = r_runs.json()["data"][0]["assessments"][0]["id"]
        r_rev = client.post(
            f"/api/v1/agent-assessments/{assessment_id}/review",
            json={"status": "accepted", "note": "Verified synthetic demo finding"},
            headers={"Authorization": f"Bearer {tok_resp}"},
        )
        assert r_rev.status_code == 200
        assert r_rev.json()["data"]["human_review_status"] == "accepted"

        # Case event & audit log persisted
        ev_count = conn.execute("SELECT COUNT(*) FROM case_events WHERE event_type = 'assessment_reviewed'").fetchone()[0]
        audit_count = conn.execute("SELECT COUNT(*) FROM audit_logs WHERE resource_id = ?", (assessment_id,)).fetchone()[0]
        assert ev_count == 1
        assert audit_count >= 1

        # Step 10: Two-person approval separation of duties
        conn.execute(
            """INSERT INTO approval_requests
               (id, case_id, resource_type, resource_id, requested_action, reason, sensitivity_level, required_approvals, status, requested_by, is_synthetic, created_at, updated_at)
               VALUES ('apr-demo-1', 'case-demo-1', 'public_advisory', 'adv-demo-1', 'publish_alert', 'Synthetic alert approval', 'high', 2, 'pending', ?, 1, ?, ?)""",
            (resp_reg["user"]["id"], ts, ts),
        )
        conn.commit()
        # Self-approval (supervisor requester) must be blocked; responder role is also blocked
        r_self = record_approval_decision(
            conn,
            approval_id="apr-demo-1",
            user=auth_resp["user"],
            decision="approved",
            reason="self approval attempt",
            request_id="req-self",
        )
        assert r_self["ok"] is False

        d1 = record_approval_decision(
            conn,
            approval_id="apr-demo-1",
            user={"id": sup1_reg["user"]["id"], "fullName": "Supervisor Alpha", "role": "supervisor"},
            decision="approved",
            reason="Reviewed synthetic alert draft",
            request_id="req-d1",
        )
        assert d1["ok"] is True and d1["data"]["status"] == "pending"

        d_dup = record_approval_decision(
            conn,
            approval_id="apr-demo-1",
            user={"id": sup1_reg["user"]["id"], "fullName": "Supervisor Alpha", "role": "supervisor"},
            decision="approved",
            reason="Duplicate approval attempt",
            request_id="req-dup",
        )
        assert d_dup["ok"] is False and d_dup["code"] == "DUPLICATE_APPROVER"

        d2 = record_approval_decision(
            conn,
            approval_id="apr-demo-1",
            user={"id": sup2_reg["user"]["id"], "fullName": "Supervisor Beta", "role": "supervisor"},
            decision="approved",
            reason="Independent second supervisor approval",
            request_id="req-d2",
        )
        assert d2["ok"] is True and d2["data"]["status"] == "approved"

        # Step 11: SSE delivered to responder, blocked from public_user
        assert not q_resp.empty()
        assert q_pub.empty()

        # Verify failed agent run returns proper ApiError envelope (not ok_response!)
        app.state.agent_provider_override = _DemoMockProvider(
            fail_with=ProviderError("gemini", "BILLING_OR_PERMISSION_DENIED", "Billing required.")
        )
        r_fail = client.post(
            "/api/v1/cases/case-demo-1/agent-runs",
            json={"triggerType": "manual_reassessment"},
            headers={"Authorization": f"Bearer {tok_resp}"},
        )
        assert r_fail.status_code == 503
        err_json = r_fail.json()["error"]
        assert err_json["code"] == "BILLING_OR_PERMISSION_DENIED"
        assert "stepTrace" in err_json["details"]
    finally:
        BROKER.remove_client(c_resp.client_id)
        BROKER.remove_client(c_pub.client_id)
        conn.close()
