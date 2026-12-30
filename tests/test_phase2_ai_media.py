# Phase 2 offline mocked test suite: all 6 AI agents, sequential orchestrator,
# provider retries/cooldowns, 5 media AI services, SSE isolation, and FastAPI routes.
from __future__ import annotations

import base64
import json
import queue
import sqlite3
import tempfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

import pytest
from fastapi.testclient import TestClient

from agents import orchestrator as orchestrator_mod
from agents.attachment_agent import run_attachment_agent
from agents.consensus_agent import compare_evidence_passes, run_consensus_agent
from agents.copilot_agent import run_copilot_agent
from agents.evidence_agent import run_evidence_agent
from agents.intake_agent import run_intake_agent
from agents.orchestrator import run_agent_workflow, run_attachment_analysis, run_case_copilot
from agents.planning_agent import run_planning_agent
from dataclasses import replace
from agents.providers import (
    DeepSeekProvider,
    GeminiProvider,
    LLMProvider,
    MultimodalAttachmentInput,
    ProviderError,
    StructuredOutputRequest,
    reset_provider_cooldowns,
)
from agents.schemas import COPILOT_JSON_SCHEMA, validate_copilot_output, validate_intake_output
from python_backend import config as config_mod
from python_backend import media_ai
from python_backend.auth import create_session, hash_password
from python_backend.db import open_connection, run_migrations, utc_now
from python_backend.main import app
from python_backend.realtime import RealtimeBroker, RealtimeClient


# ── Helpers & Offline Mocks ──────────────────────────────────────────────────

def _make_interaction(text: str = "", audio_b64: Optional[str] = None) -> Any:
    return SimpleNamespace(
        output_text=text,
        outputs=[SimpleNamespace(text=text)] if text else [],
        output_audio=SimpleNamespace(data=audio_b64) if audio_b64 else None,
    )


class _FakeInteractions:
    def __init__(self, handler) -> None:
        self._handler = handler
        self.calls: List[Dict[str, Any]] = []

    def create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        return self._handler(**kwargs)


class _FakeGenAiClient:
    def __init__(self, handler) -> None:
        self.interactions = _FakeInteractions(handler)


class _MockProvider(LLMProvider):
    provider_name = "gemini"

    def __init__(
        self,
        *,
        provider_name: str = "gemini",
        model_name: str = "mock-gemini",
        configured: bool = True,
        multimodal: bool = True,
        fail_with: Optional[Exception] = None,
        handler=None,
    ) -> None:
        self.provider_name = provider_name
        self.model_name = model_name
        self._configured = configured
        self._multimodal = multimodal
        self._fail_with = fail_with
        self._handler = handler
        self.calls: List[str] = []

    def is_configured(self) -> bool:
        return self._configured

    def supports_multimodal(self) -> bool:
        return self._multimodal

    def generate_structured_output(self, req: StructuredOutputRequest) -> Dict[str, Any]:
        self.calls.append(req.agent_name)
        if self._fail_with is not None:
            raise self._fail_with
        if self._handler is not None:
            return self._handler(req)
        if req.agent_name == "intake_agent":
            return req.validator({
                "summary": "Structured intake complete.",
                "extracted_fields": [{
                    "field_name": "location",
                    "value": "Liberty Market",
                    "source_text": "Liberty Market",
                    "source_reference": "case-1",
                    "extraction_note": "Explicitly reported",
                    "requires_human_review": False,  # Must be forced True by schema validator
                }],
                "missing_fields": ["Exact time"],
                "ambiguities": [],
                "source_references": ["case-1"],
                "limitations": ["Unverified family report"],
            })
        if req.agent_name in {"evidence_agent", "evidence_consensus_agent"}:
            return req.validator({
                "summary": "Evidence checked.",
                "potential_duplicates": [],
                "potential_contradictions": [],
                "missing_information": [],
                "verification_questions": ["Confirm clothing color?"],
                "limitations": ["Advisory only"],
            })
        if req.agent_name == "attachment_agent":
            return req.validator({
                "summary": "Attachment inspected.",
                "observed_details": ["Blue kurta visible"],
                "extracted_text_snippets": ["Receipt dated 2026-12-20"],
                "uncertainties": ["Low resolution"],
                "verification_questions": ["Check original receipt?"],
                "limitations": ["Advisory only"],
                "requires_human_review": True,
            })
        if req.agent_name == "case_copilot":
            return req.validator({
                "answer": "Check ev-1 and confirm CCTV.",
                "cited_record_ids": ["ev-1", "hallucinated-999"],
                "explicit_unknowns": ["Jacket brand"],
                "suggested_next_checks": ["Review CCTV"],
                "uncertainty_note": "Based on authorized case only.",
                "requires_human_review": True,
            })
        return req.validator({
            "summary": "Plan prepared.",
            "recommended_tasks": [{
                "title": "Verify CCTV",
                "description": "Check camera log near Liberty Market.",
                "priority": "high",
                "priority_reason": "Time window gap",
                "supporting_evidence_ids": ["ev-1", "fake-ev-777"],
                "required_role": "responder",
                "approval_level": "none",
                "completion_criteria": "Log verified.",
                "requires_human_review": True,
            }],
            "unresolved_questions": [],
            "limitations": ["Human review required"],
        })


def _seed_temp_db(tmp_path: Path) -> sqlite3.Connection:
    db_file = tmp_path / "phase2_test.sqlite"
    conn = open_connection(db_file)
    run_migrations(conn)
    ts = utc_now()
    pw = hash_password("TestPass!2026")
    conn.execute(
        """INSERT INTO organizations (id, name, organization_type, city, contact_email, verification_status, created_at, updated_at)
           VALUES ('org-1', 'Edhi Lahore', 'ngo', 'Lahore', 'edhi@test.local', 'verified', ?, ?)""",
        (ts, ts),
    )
    conn.execute(
        """INSERT INTO organizations (id, name, organization_type, city, contact_email, verification_status, created_at, updated_at)
           VALUES ('org-2', 'Other NGO', 'ngo', 'Karachi', 'other@test.local', 'verified', ?, ?)""",
        (ts, ts),
    )
    users = [
        ("u-resp", "resp@khoj.local", "Responder One", "responder", None),
        ("u-other-resp", "resp2@khoj.local", "Responder Two", "responder", None),
        ("u-sup", "sup@khoj.local", "Supervisor One", "supervisor", None),
        ("u-pub", "pub@khoj.local", "Public One", "public_user", None),
        ("u-partner", "partner@khoj.local", "Partner One", "partner_user", "org-2"),
    ]
    for uid, email, name, role, org in users:
        conn.execute(
            """INSERT INTO profiles (id, email, password_hash, full_name, role, account_status, is_demo, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?)""",
            (uid, email, pw, name, role, ts, ts),
        )
        if org:
            conn.execute(
                """INSERT INTO organization_members (id, organization_id, user_id, membership_role, status, created_at)
                   VALUES (?, ?, ?, 'member', 'active', ?)""",
                (f"mem-{uid}", org, uid, ts),
            )
    # Report with consent (for photo-search privacy checks)
    conn.execute(
        """INSERT INTO reports (id, public_reference, public_token_hash, reporter_name, reporter_contact, relationship, original_content, contact_phone, contact_methods_json, direct_contact_consent, last_known_location_text, status, created_at, updated_at)
           VALUES ('rep-1', 'TRK-1', 'hash-trk-1', 'Reporter One', '+923001234567', 'parent', 'Last seen wearing neela kurta', '+923001234567', '["whatsapp"]', 1, 'Liberty Market Lahore', 'received', ?, ?)""",
        (ts, ts),
    )
    # Primary minor case (assigned to u-resp)
    conn.execute(
        """INSERT INTO cases (id, case_reference, report_id, person_name, approximate_age, description, last_known_location_text, location_label, status, category, report_type, assigned_responder_id, photo_public_consent, created_at, updated_at)
           VALUES ('case-1', 'KHOJ-2026-001', 'rep-1', 'Secret Minor Name', '12', 'Last seen wearing neela kurta near Liberty Market.', 'Liberty Market Lahore', 'reported', 'active', 'missing_child', 'missing', 'u-resp', 0, ?, ?)""",
        (ts, ts),
    )
    # Duplicate/cross-match candidate (found case with overlapping plate + neela kurta)
    conn.execute(
        """INSERT INTO cases (id, case_reference, person_name, approximate_age, description, last_known_location_text, location_label, status, category, report_type, category_details_json, created_at, updated_at)
           VALUES ('case-2', 'KHOJ-2026-002', 'Found Child Blue Kurta', '12', 'Spotted wearing blue kurta near Liberty Market Lahore.', 'Liberty Market Lahore', 'reported', 'active', 'missing_child', 'found', '{}', ?, ?)""",
        (ts, ts),
    )
    conn.execute(
        """INSERT INTO evidence (id, case_id, source_type, source_label, title, description, submitted_at, reliability_note, verification_status, location_label, created_at, updated_at)
           VALUES ('ev-1', 'case-1', 'family_report', 'Family', 'Clothing note', 'Wearing blue kurta.', ?, 'Unverified', 'unverified', 'reported', ?, ?)""",
        (ts, ts, ts),
    )
    conn.commit()
    return conn


@pytest.fixture(autouse=True)
def _clean_state():
    reset_provider_cooldowns()
    media_ai.reset_media_state()
    yield
    reset_provider_cooldowns()
    media_ai.reset_media_state()
    app.state.db_override = None
    app.state.agent_provider_override = None
    app.state.media_ai_client_override = None


# ── 1. All Six Agents Independently ──────────────────────────────────────────

def test_intake_agent_forces_human_review():
    out = run_intake_agent(_MockProvider(), '{"case_id":"case-1"}')
    assert out["extracted_fields"][0]["requires_human_review"] is True
    raw_checked = validate_intake_output({
        "summary": "s",
        "extracted_fields": [{
            "field_name": "name",
            "value": "A",
            "source_text": "A",
            "source_reference": "case-1",
            "extraction_note": "n",
            "requires_human_review": False,
        }],
        "missing_fields": [],
        "ambiguities": [],
        "source_references": ["case-1"],
        "limitations": [],
    })
    assert raw_checked["extracted_fields"][0]["requires_human_review"] is True


def test_evidence_agent_appends_deterministic_matches():
    det = [{
        "id": "case-2",
        "reference": "KHOJ-2026-002",
        "score": 78,
        "reasons": ["Missing ↔ Found match", "Area overlap"],
    }]
    out = run_evidence_agent(_MockProvider(), '{"case_id":"case-1"}', det)
    assert len(out["potential_duplicates"]) == 1
    dup = out["potential_duplicates"][0]
    assert dup["issue_type"] == "potential_duplicate"
    assert "NOT verified" in dup["explanation"]
    assert dup["requires_human_review"] is True


def test_consensus_agent_disagreement_and_not_factual_proof():
    primary = {
        "potential_contradictions": [{"issue_type": "timeline_conflict"}],
        "potential_duplicates": [],
        "missing_information": [],
    }
    secondary = {
        "potential_contradictions": [],
        "potential_duplicates": [{"issue_type": "potential_duplicate"}],
        "missing_information": [],
    }
    diff = compare_evidence_passes(primary, secondary, "deepseek", "deepseek-chat")
    assert diff["isFactualProof"] is False
    assert diff["requiresHumanReview"] is True
    assert sorted(diff["divergentIssueTypes"]) == ["potential_duplicate", "timeline_conflict"]
    assert "Prioritize human verification" in diff["agreementNote"]

    same = compare_evidence_passes(primary, primary, "gemini", "gemini-3.5-flash-lite")
    assert same["isFactualProof"] is False
    assert "NOT factual proof" in same["agreementNote"]

    # Also exercise run_consensus_agent end-to-end
    res = run_consensus_agent(_MockProvider(provider_name="deepseek", model_name="deepseek-chat"), '{"case_id":"case-1"}', primary)
    assert res["secondaryProvider"] == "deepseek"
    assert res["isFactualProof"] is False


def test_planning_agent_runs():
    out = run_planning_agent(_MockProvider(), '{"case_id":"case-1"}', None)
    assert out["recommended_tasks"][0]["requires_human_review"] is True


def test_attachment_agent_runs():
    att = MultimodalAttachmentInput(
        mime_type="image/png",
        base64_data=base64.b64encode(b"fake-png").decode("ascii"),
        filename="receipt.png",
    )
    out = run_attachment_agent(_MockProvider(), att, "ev-1", "Receipt", "Store receipt")
    assert out["requires_human_review"] is True
    assert "Blue kurta visible" in out["observed_details"]


def test_copilot_agent_strips_unverified_citations():
    out = run_copilot_agent(
        _MockProvider(),
        '{"case_id":"case-1","evidence_records":[{"id":"ev-1"}]}',
        "What is documented?",
        history=[{"role": "user", "text": "Hello"}],
        allowed_record_ids={"case-1", "ev-1"},
    )
    assert out["cited_record_ids"] == ["ev-1"]
    assert out["unverifiedCitationsRemoved"] == ["hallucinated-999"]
    assert "Removed unverified citation ID(s): hallucinated-999" in out["uncertainty_note"]
    assert out["requires_human_review"] is True


# ── 2. Provider Retry, Billing Cooldown & DeepSeek Behavior ──────────────────

def test_gemini_retries_invalid_json_max_two_and_succeeds():
    attempts = {"n": 0}

    def handler(**kwargs):
        attempts["n"] += 1
        if attempts["n"] == 1:
            return _make_interaction("not-valid-json{{{")
        return _make_interaction(json.dumps({
            "answer": "Grounded ok",
            "cited_record_ids": ["ev-1"],
            "explicit_unknowns": [],
            "suggested_next_checks": [],
            "uncertainty_note": "ok",
            "requires_human_review": True,
        }))

    provider = GeminiProvider(client_override=_FakeGenAiClient(handler))
    res = provider.generate_structured_output(StructuredOutputRequest(
        agent_name="case_copilot",
        system_instruction="sys",
        prompt="q",
        validator=validate_copilot_output,
        json_schema=COPILOT_JSON_SCHEMA,
    ))
    assert attempts["n"] == 2
    assert res["answer"] == "Grounded ok"


def test_gemini_timeout_retries_then_fails():
    attempts = {"n": 0}

    def handler(**kwargs):
        attempts["n"] += 1
        raise TimeoutError("request timed out")

    provider = GeminiProvider(client_override=_FakeGenAiClient(handler))
    with pytest.raises(ProviderError) as exc_info:
        provider.generate_structured_output(StructuredOutputRequest(
            agent_name="case_copilot",
            system_instruction="sys",
            prompt="q",
            validator=validate_copilot_output,
            json_schema=COPILOT_JSON_SCHEMA,
        ))
    assert exc_info.value.code == "TIMEOUT"
    assert attempts["n"] == 1 + min(config_mod.CONFIG.ai.max_retries, 2)


def test_gemini_403_billing_not_retried_and_sets_cooldown():
    attempts = {"n": 0}

    def handler(**kwargs):
        attempts["n"] += 1
        raise RuntimeError("HTTP 403 permission_denied: free tier unavailable without billing")

    provider = GeminiProvider(client_override=_FakeGenAiClient(handler))
    req = StructuredOutputRequest(
        agent_name="case_copilot",
        system_instruction="sys",
        prompt="q",
        validator=validate_copilot_output,
        json_schema=COPILOT_JSON_SCHEMA,
    )
    with pytest.raises(ProviderError) as exc1:
        provider.generate_structured_output(req)
    assert exc1.value.code == "BILLING_OR_PERMISSION_DENIED"
    assert attempts["n"] == 1  # Never retried!
    assert provider.health_check()["status"] == "billing_blocked"

    # Second call skipped immediately due to cooldown
    with pytest.raises(ProviderError) as exc2:
        provider.generate_structured_output(req)
    assert exc2.value.code == "BILLING_OR_PERMISSION_DENIED"
    assert attempts["n"] == 1


def test_deepseek_unconfigured_and_rejects_binary_attachments():
    unconf = DeepSeekProvider(api_key_override="")
    assert unconf.is_configured() is False
    req = StructuredOutputRequest(
        agent_name="case_copilot",
        system_instruction="sys",
        prompt="q",
        validator=validate_copilot_output,
        json_schema=COPILOT_JSON_SCHEMA,
    )
    with pytest.raises(ProviderError) as exc1:
        unconf.generate_structured_output(req)
    assert exc1.value.code == "PROVIDER_NOT_CONFIGURED"

    conf = DeepSeekProvider(api_key_override="sk-test-fake")
    req_bin = StructuredOutputRequest(
        agent_name="attachment_agent",
        system_instruction="sys",
        prompt="q",
        validator=validate_copilot_output,
        json_schema=COPILOT_JSON_SCHEMA,
        attachments=[MultimodalAttachmentInput("image/jpeg", "AAAA", "x.jpg")],
    )
    with pytest.raises(ProviderError) as exc2:
        conf.generate_structured_output(req_bin)
    assert exc2.value.code == "MULTIMODAL_UNSUPPORTED"


# ── 3. Orchestrator Sequential Pipeline, Consensus & Attachment Traversal ────

def test_orchestrator_sequential_reference_validation_and_consensus(tmp_path: Path):
    conn = _seed_temp_db(tmp_path)
    actor = {"id": "u-resp", "fullName": "Responder One", "role": "responder"}
    events: List[str] = []

    def disagree_handler(req: StructuredOutputRequest) -> Dict[str, Any]:
        return req.validator({
            "summary": "Secondary disagrees.",
            "potential_duplicates": [],
            "potential_contradictions": [{"related_record_ids": ["ev-1"], "issue_type": "timestamp_conflict", "explanation": "Time mismatch", "supporting_references": ["ev-1"], "requires_human_review": True}],
            "missing_information": [],
            "verification_questions": ["Verify time?"],
            "limitations": ["Independent pass"],
        })

    res = run_agent_workflow(
        conn,
        case_id="case-1",
        trigger_type="manual_reassessment",
        actor=actor,
        request_id="req-orch-1",
        consensus_mode=True,
        provider_override=_MockProvider(),
        secondary_provider_override=_MockProvider(provider_name="deepseek", model_name="deepseek-chat", handler=disagree_handler),
        event_publisher=lambda et, payload, cid, roles: events.append(et),
    )
    assert res["status"] == "succeeded"
    assert res["consensusUsed"] is True
    assert [s["node"] for s in res["stepTrace"]] == [
        "load_context",
        "intake_agent",
        "evidence_agent",
        "consensus_cross_check",
        "planning_agent",
        "validate_references",
    ]
    # Hallucinated task evidence ID stripped!
    assert res["planningResult"]["recommended_tasks"][0]["supporting_evidence_ids"] == ["ev-1"]
    assert any("fake-ev-777" in w for w in res["referenceWarnings"])
    # Consensus disagreement added to planning unresolved questions
    assert res["consensusSummary"]["isFactualProof"] is False
    assert any("Consensus disagreement" in q for q in res["planningResult"]["unresolved_questions"])
    assert "agent_run_completed" in events

    # Atomic failure path: zero assessments persisted
    fail_res = run_agent_workflow(
        conn,
        case_id="case-1",
        trigger_type="manual_reassessment",
        actor=actor,
        request_id="req-orch-fail",
        provider_override=_MockProvider(fail_with=ProviderError("gemini", "INVALID_JSON", "Bad JSON")),
    )
    assert fail_res["status"] == "failed"
    assert fail_res["errorCode"] == "INVALID_JSON"
    count = conn.execute("SELECT COUNT(*) FROM agent_assessments WHERE agent_run_id = ?", (fail_res["runId"],)).fetchone()[0]
    assert count == 0
    conn.close()


def test_attachment_analysis_blocks_traversal_and_inspects_valid_file(tmp_path: Path, monkeypatch):
    conn = _seed_temp_db(tmp_path)
    storage_dir = tmp_path / "private"
    storage_dir.mkdir()
    monkeypatch.setattr(
        orchestrator_mod,
        "CONFIG",
        replace(orchestrator_mod.CONFIG, private_storage_dir=storage_dir),
    )
    ts = utc_now()
    actor = {"id": "u-resp", "fullName": "Responder One", "role": "responder"}

    # Insert valid attachment file inside storage_dir
    (storage_dir / "note.txt").write_text("Blue kurta receipt", encoding="utf-8")
    conn.execute(
        """INSERT INTO attachments (id, case_id, evidence_id, storage_path, original_filename, mime_type, size_bytes, uploaded_by, created_at)
           VALUES ('att-ok', 'case-1', 'ev-1', 'note.txt', 'note.txt', 'text/plain', 18, 'u-resp', ?)""",
        (ts,),
    )
    # Insert traversal attempt pointing outside storage_dir
    outside_secret = tmp_path / "secret.txt"
    outside_secret.write_text("SECRET", encoding="utf-8")
    conn.execute(
        """INSERT INTO attachments (id, case_id, evidence_id, storage_path, original_filename, mime_type, size_bytes, uploaded_by, created_at)
           VALUES ('att-bad', 'case-1', 'ev-1', '../secret.txt', 'secret.txt', 'text/plain', 6, 'u-resp', ?)""",
        (ts,),
    )
    conn.commit()

    ok_res = run_attachment_analysis(conn, "ev-1", "att-ok", actor, "req-att-1", provider_override=_MockProvider())
    assert ok_res["status"] == "succeeded"

    with pytest.raises(ValueError):
        run_attachment_analysis(conn, "ev-1", "att-bad", actor, "req-att-2", provider_override=_MockProvider())
    conn.close()


# ── 4. All 5 Media AI Services (Offline Mocked) ──────────────────────────────

def test_photo_search_privacy_bilingual_and_billing_fallback(tmp_path: Path):
    conn = _seed_temp_db(tmp_path)
    fake_client = _FakeGenAiClient(lambda **kw: _make_interaction(json.dumps({
        "summary": "Blue kurta visible.",
        "estimatedAgeBand": "10-14",
        "clothingColors": ["blue"],
        "observableTraits": ["kurta"],
        "searchKeywords": ["liberty"],
        "caveat": "Non-biometric only.",
    })))
    res = media_ai.run_photo_search(
        conn,
        image_base64="A" * 60,
        area_hint="Liberty Market",
        lang="en",
        ai_client=fake_client,
    )
    assert res["analysis"]["usedAi"] is True
    assert len(res["matches"]) >= 1
    minor_match = next(m for m in res["matches"] if m["caseReference"] == "KHOJ-2026-001")
    assert minor_match["isProtectedMinor"] is True
    assert "minimized" in minor_match["personLabel"].lower()
    assert "Secret Minor Name" not in json.dumps(minor_match)
    assert "03001234567" not in json.dumps(minor_match)

    # Billing 403 triggers cooldown and safe fallback to deterministic color cues
    def billing_fail(**kw):
        raise RuntimeError("403 permission_denied billing required")

    res_fb = media_ai.run_photo_search(
        conn,
        image_base64="A" * 60,
        fallback_colors=["blue"],
        extra_notes="kurta",
        ai_client=_FakeGenAiClient(billing_fail),
    )
    assert res_fb["analysis"]["usedAi"] is False
    assert "billing" in res_fb["analysis"]["caveat"].lower()
    conn.close()


def test_tts_neural_fallback_cache_and_failure():
    # Neural WAV success + cache hit
    calls = {"n": 0}

    def neural_ok(**kw):
        calls["n"] += 1
        return _make_interaction(audio_b64="V0FW")

    r1 = media_ai.synthesize_speech_tts(text="Assalam o Alaikum", lang="ur", ai_client=_FakeGenAiClient(neural_ok))
    assert r1["ok"] is True
    assert r1["data"]["model"] == "gemini-3.8-flash-lite-tts"
    assert r1["data"]["mimeType"] == "audio/wav"

    r2 = media_ai.synthesize_speech_tts(text="Assalam o Alaikum", lang="ur", ai_client=_FakeGenAiClient(neural_ok))
    assert r2["ok"] is True
    assert calls["n"] == 1  # Served from cache

    # Fast MP3 fallback via mocked http_get
    fake_resp = SimpleNamespace(status_code=200, content=b"ID3-MP3-BYTES")
    r_fb = media_ai.synthesize_speech_tts(text="Help me", lang="en", fast=True, http_get=lambda *a, **k: fake_resp)
    assert r_fb["ok"] is True
    assert r_fb["data"]["mimeType"] == "audio/mpeg"
    assert r_fb["data"]["model"] == "khoj-tts-standard"

    # Both fail -> 502
    def fail_http(*a, **k):
        raise RuntimeError("network down")

    r_fail = media_ai.synthesize_speech_tts(text="Fail test", lang="en", fast=True, http_get=fail_http)
    assert r_fail["ok"] is False
    assert r_fail["status_code"] == 502
    assert r_fail["code"] == "TTS_FAILED"


def test_transcribe_success_unconfigured_and_billing_cooldown(monkeypatch):
    monkeypatch.setattr(media_ai, "_default_audio_genai_client", lambda: None)
    r_unconf = media_ai.transcribe_audio(audio_base64="A" * 40, lang="ur")
    assert r_unconf["ok"] is False
    assert r_unconf["status_code"] == 503
    assert r_unconf["code"] == "TRANSCRIBE_UNAVAILABLE"

    r_ok = media_ai.transcribe_audio(
        audio_base64="A" * 40,
        lang="ur",
        ai_client=_FakeGenAiClient(lambda **kw: _make_interaction("میں لبرٹی مارکیٹ میں ہوں")),
    )
    assert r_ok["ok"] is True
    assert r_ok["data"]["model"] == "gemini-3.5-transcribe"

    calls = {"n": 0}

    def fail_403(**kw):
        calls["n"] += 1
        raise RuntimeError("403 billing required")

    r_403 = media_ai.transcribe_audio(audio_base64="A" * 40, lang="en", ai_client=_FakeGenAiClient(fail_403))
    assert r_403["ok"] is False
    assert r_403["code"] == "TRANSCRIBE_BILLING_REQUIRED"
    assert calls["n"] == 1

    # Cooldown prevents second API call
    r_cool = media_ai.transcribe_audio(audio_base64="A" * 40, lang="en", ai_client=_FakeGenAiClient(fail_403))
    assert r_cool["code"] == "TRANSCRIBE_BILLING_REQUIRED"
    assert calls["n"] == 1


def test_voice_chat_markdown_strip_unconfigured_and_403(monkeypatch):
    monkeypatch.setattr(media_ai, "_default_genai_client", lambda: None)
    r_unconf = media_ai.run_voice_chat(message="Help", lang="en")
    assert r_unconf["ok"] is False
    assert r_unconf["code"] == "CHAT_UNAVAILABLE"

    r_ok = media_ai.run_voice_chat(
        message="Where do I report?",
        lang="en",
        ai_client=_FakeGenAiClient(lambda **kw: _make_interaction("**Call 15** or *use KHOJ* #report.")),
    )
    assert r_ok["ok"] is True
    assert "*" not in r_ok["data"]["reply"]
    assert "#" not in r_ok["data"]["reply"]

    r_403 = media_ai.run_voice_chat(
        message="Help",
        lang="en",
        ai_client=_FakeGenAiClient(lambda **kw: (_ for _ in ()).throw(RuntimeError("403 permission_denied"))),
    )
    assert r_403["ok"] is False
    assert r_403["status_code"] == 503
    assert r_403["code"] == "CHAT_BILLING_REQUIRED"


def test_social_alert_ai_strips_phone_and_deterministic_fallback(monkeypatch):
    r_ai = media_ai.generate_social_alert(
        case_reference="KHOJ-2026-001",
        display_name="Ali",
        city="Lahore",
        protect_minor=True,
        lang="both",
        ai_client=_FakeGenAiClient(lambda **kw: _make_interaction(json.dumps({
            "caption": "Urgent Lahore alert! Call 0300-1234567 or Police 15.",
            "hashtags": ["LahoreAlert"],
            "suggestedTags": ["edhi_foundation"],
        }))),
    )
    assert r_ai["usedAi"] is True
    assert "0300-1234567" not in r_ai["caption"]
    assert "[removed for privacy]" in r_ai["caption"]

    monkeypatch.setattr(media_ai, "_default_genai_client", lambda: None)
    r_fb = media_ai.generate_social_alert(
        case_reference="KHOJ-2026-001",
        protect_minor=True,
        location_text="Gulberg Lahore",
        lang="both",
    )
    assert r_fb["usedAi"] is False
    assert "#ZainabAlert1099" in r_fb["hashtags"]
    assert "Identity Protected" in r_fb["caption"]
    assert "لاہور" in r_fb["caption"]


# ── 5. SSE Broker Permission Isolation & Async Generator ─────────────────────

@pytest.mark.anyio
async def test_sse_broker_isolation_and_stream_cleanup():
    broker = RealtimeBroker()
    q_resp: "queue.Queue[str]" = queue.Queue()
    q_sup: "queue.Queue[str]" = queue.Queue()
    q_pub: "queue.Queue[str]" = queue.Queue()
    q_partner_other: "queue.Queue[str]" = queue.Queue()
    q_partner_own: "queue.Queue[str]" = queue.Queue()

    broker.add_client(RealtimeClient("c-resp", "u-resp", "responder", None, q_resp))
    broker.add_client(RealtimeClient("c-sup", "u-sup", "supervisor", None, q_sup))
    broker.add_client(RealtimeClient("c-pub", "u-pub", "public_user", None, q_pub))
    broker.add_client(RealtimeClient("c-p2", "u-p2", "partner_user", "org-other", q_partner_other))
    broker.add_client(RealtimeClient("c-p1", "u-p1", "partner_user", "org-1", q_partner_own))

    delivered = broker.publish("case_updated", {"ok": True}, organization_id="org-1", roles=["responder", "supervisor", "partner_user"])
    assert delivered == 3
    assert not q_resp.empty()
    assert not q_sup.empty()
    assert not q_partner_own.empty()
    assert q_pub.empty()
    assert q_partner_other.empty()

    # Stream generator sends connected frame, heartbeat or event, and removes client on exit
    c_stream = RealtimeClient("c-s", "u-resp", "responder", None, queue.Queue())
    frames: List[str] = []
    async for chunk in broker.stream_client(c_stream, heartbeat_seconds=0.05, max_events=2):
        frames.append(chunk)
    assert any("event: connected" in f for f in frames)
    assert any(": ping" in f for f in frames)
    assert broker.connected_count() == 5  # c-s cleaned up!


# ── 6. FastAPI Phase 2 Route Integration (Auth, RBAC, Envelopes) ─────────────

def test_fastapi_phase2_routes_end_to_end(tmp_path: Path):
    conn = _seed_temp_db(tmp_path)
    app.state.db_override = conn
    app.state.agent_provider_override = _MockProvider()
    app.state.media_ai_client_override = _FakeGenAiClient(lambda **kw: _make_interaction(json.dumps({
        "caption": "Safe alert Lahore ref KHOJ-2026-001",
        "hashtags": ["#LahoreAlert"],
        "suggestedTags": ["@edhi_foundation"],
    })))

    tok_resp = create_session(conn, "u-resp")["token"]
    tok_other = create_session(conn, "u-other-resp")["token"]
    tok_pub = create_session(conn, "u-pub")["token"]
    tok_partner = create_session(conn, "u-partner")["token"]

    client = TestClient(app)

    # Unauthenticated SSE rejected
    assert client.get("/api/v1/events").status_code == 401

    # Model catalog available
    r_models = client.get("/api/v1/ai/models")
    assert r_models.status_code == 200
    assert len(r_models.json()["data"]["catalog"]) == 5

    # Authorized workflow trigger + list + get + retry + review
    r_run = client.post(
        "/api/v1/cases/case-1/agent-runs",
        json={"triggerType": "manual_reassessment", "consensusMode": False},
        headers={"Authorization": f"Bearer {tok_resp}"},
    )
    assert r_run.status_code == 201
    run_id = r_run.json()["data"]["runId"]

    r_list = client.get("/api/v1/cases/case-1/agent-runs", headers={"Authorization": f"Bearer {tok_resp}"})
    assert r_list.status_code == 200
    assert len(r_list.json()["data"]) == 1
    assessment_id = r_list.json()["data"][0]["assessments"][0]["id"]

    r_get = client.get(f"/api/v1/agent-runs/{run_id}", headers={"Authorization": f"Bearer {tok_resp}"})
    assert r_get.status_code == 200
    assert r_get.json()["data"]["id"] == run_id

    r_review = client.post(
        f"/api/v1/agent-assessments/{assessment_id}/review",
        json={"status": "accepted", "notes": "Verified by responder"},
        headers={"Authorization": f"Bearer {tok_resp}"},
    )
    assert r_review.status_code == 200
    assert r_review.json()["data"]["status"] == "accepted"

    r_retry = client.post(
        f"/api/v1/agent-runs/{run_id}/retry",
        headers={"Authorization": f"Bearer {tok_resp}"},
    )
    assert r_retry.status_code == 201

    # Copilot authorized vs wrong responder / public / partner (403)
    r_ask = client.post(
        "/api/v1/cases/case-1/agent-ask",
        json={"question": "What evidence exists?"},
        headers={"Authorization": f"Bearer {tok_resp}"},
    )
    assert r_ask.status_code == 200
    assert r_ask.json()["data"]["response"]["cited_record_ids"] == ["ev-1"]

    for bad_tok in (tok_other, tok_pub, tok_partner):
        r_denied = client.post(
            "/api/v1/cases/case-1/agent-ask",
            json={"question": "Leak case data?"},
            headers={"Authorization": f"Bearer {bad_tok}"},
        )
        assert r_denied.status_code == 403

    # Social alert endpoint returns ok envelope
    r_soc = client.post(
        "/api/v1/social/generate-alert",
        json={"caseReference": "KHOJ-2026-001", "city": "Lahore", "protectMinor": True},
    )
    assert r_soc.status_code == 200
    assert r_soc.json()["data"]["city"] == "Lahore"
    conn.close()
