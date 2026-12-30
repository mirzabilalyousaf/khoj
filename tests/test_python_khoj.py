# Yeh file KHOJ ke Python /agents/ aur /python_backend/ modules ki complete automated unittest suite hai
import json  # Bridge CLI JSON outputs check karne ke liye
import queue  # Realtime broker test queue ke liye
import sqlite3  # In-memory isolated SQLite DB ke liye
import unittest  # Python built-in unit testing framework
from typing import Any, Dict  # Type annotations ke liye

from agents.bridge_cli import handle_action  # Live agents CLI bridge test karne ke liye
from agents.orchestrator import run_agent_workflow, run_case_copilot  # Multi-agent pipeline aur copilot
from agents.providers import LLMProvider, ProviderError, StructuredOutputRequest  # Mock provider interface
from agents.schemas import CASE_TRANSITIONS, EVIDENCE_TRANSITIONS, REFERRAL_TRANSITIONS, TASK_TRANSITIONS  # Transition rules
from python_backend.auth import can_access_case, create_session, delete_session_by_token, hash_password, resolve_user_by_token, verify_password  # Auth module
from python_backend.contact import normalize_phone_number, resolve_authorized_contact_options  # Contact safety module
from python_backend.db import ensure_core_schema, utc_now  # DB schema helper
from python_backend.directory import filter_directory  # Emergency directory module
from python_backend.duplicates import find_duplicate_matches, score_visual_cue_matches  # Fuzzy + bilingual engine
from python_backend.realtime import RealtimeBroker, RealtimeClient  # Thread-safe SSE broker
from python_backend.service_cli import handle_service  # Service CLI bridge
from python_backend.social import evaluate_announcement_privacy_checks, is_minor_age, sanitize_public_announcement_text  # Social safety module


class MockLLMProvider(LLMProvider):  # Tests ke liye fake deterministic LLM provider (zero external API call)
    provider_name = "gemini"  # Provider naam

    def __init__(self, should_fail: bool = False) -> None:  # Constructor
        self.model_name = "mock-python-model"  # Model label
        self.should_fail = should_fail  # Failure simulate karne ka flag

    def is_configured(self) -> bool:  # Hamesha configured report karo
        return True  # True

    def supports_multimodal(self) -> bool:  # Multimodal flag
        return True  # True

    def generate_structured_output(self, req: StructuredOutputRequest) -> Dict[str, Any]:  # Har agent ke liye valid schema output deta hai
        if self.should_fail:  # Failure simulation path
            raise ProviderError("gemini", "INVALID_JSON", "Simulated malformed JSON error.")  # Error raise karo
        if req.agent_name == "intake_agent":  # Intake output
            return req.validator({"summary": "Intake ok.", "extracted_fields": [{"field_name": "area", "value": "Liberty Market", "source_text": "Liberty Market", "source_reference": "case-py-1", "extraction_note": "Explicit", "requires_human_review": True}], "missing_fields": ["Clothing"], "ambiguities": [], "source_references": ["case-py-1"], "limitations": ["Synthetic test"]})  # Validated intake
        if req.agent_name in {"evidence_agent", "evidence_consensus_agent"}:  # Evidence ya consensus pass
            return req.validator({"summary": "Evidence ok.", "potential_duplicates": [], "potential_contradictions": [], "missing_information": [], "verification_questions": ["Confirm timestamp?"], "limitations": ["Human review needed"]})  # Validated evidence
        if req.agent_name == "case_copilot":  # Grounded copilot answer
            return req.validator({"answer": "Check ev-py-1 timestamp.", "cited_record_ids": ["ev-py-1"], "explicit_unknowns": ["Jacket color"], "suggested_next_checks": ["Review CCTV"], "uncertainty_note": "Advisory only.", "requires_human_review": True})  # Validated answer
        return req.validator({"summary": "Plan ok.", "recommended_tasks": [{"title": "Verify CCTV", "description": "Request log.", "priority": "high", "priority_reason": "Time gap.", "supporting_evidence_ids": ["ev-py-1"], "required_role": "responder", "approval_level": "none", "completion_criteria": "Logged.", "requires_human_review": True}], "unresolved_questions": [], "limitations": ["Human approval required"]})  # Validated planning


def _seed_memory_db() -> sqlite3.Connection:  # Isolated in-memory SQLite DB with sample test records banata hai
    conn = sqlite3.connect(":memory:")  # Memory DB kholo
    conn.row_factory = sqlite3.Row  # Dict-like rows
    ensure_core_schema(conn)  # Tables banao
    ts = utc_now()  # Timestamp
    pw = hash_password("TestStrongPass!99")  # Scrypt hash
    conn.execute("INSERT INTO profiles (id, email, password_hash, full_name, role, account_status, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?)", ("u-resp", "resp@test.local", pw, "Test Responder", "responder", ts, ts))  # Responder user
    conn.execute("INSERT INTO profiles (id, email, password_hash, full_name, role, account_status, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?)", ("u-sup", "sup@test.local", pw, "Test Supervisor", "supervisor", ts, ts))  # Supervisor user
    conn.execute("INSERT INTO cases (id, case_reference, person_name, approximate_age, description, last_known_location_text, location_label, status, assigned_responder_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'reported', 'active', 'u-resp', ?, ?)", ("case-py-1", "KHOJ-PY-001", "Test Subject", "15", "Last seen near Liberty Market wearing neela kurta.", "Liberty Market Lahore", ts, ts))  # Case row
    conn.execute("INSERT INTO evidence (id, case_id, source_type, source_label, title, description, submitted_at, reliability_note, verification_status, location_label, created_at, updated_at) VALUES (?, ?, 'family_report', 'Family', 'Initial note', 'Blue shirt mentioned.', ?, 'Unverified', 'unverified', 'reported', ?, ?)", ("ev-py-1", "case-py-1", ts, ts, ts))  # Evidence row
    conn.commit()  # Save seed
    return conn  # Return connection


class TestKhojPythonSuite(unittest.TestCase):  # Tamam Python unit aur integration tests ki class
    def test_state_machines(self) -> None:  # Lifecycle transition rules check karta hai
        self.assertEqual(CASE_TRANSITIONS["closed"], [])  # Closed final state hai
        self.assertIn("verified", EVIDENCE_TRANSITIONS["unverified"])  # Valid evidence transition
        self.assertIn("in_progress", TASK_TRANSITIONS["proposed"])  # Valid task transition
        self.assertEqual(REFERRAL_TRANSITIONS["closed"], [])  # Referral closed final state

    def test_auth_hashing_sessions_and_rbac(self) -> None:  # Password hashing, sessions aur RBAC verify karta hai
        conn = _seed_memory_db()  # Fresh DB lo
        hashed = hash_password("KhojSecret!42")  # Password hash karo
        self.assertTrue(verify_password("KhojSecret!42", hashed))  # Sahi password pass
        self.assertFalse(verify_password("WrongPass", hashed))  # Ghalat password fail
        sess = create_session(conn, "u-resp")  # Session banao
        user = resolve_user_by_token(conn, sess["token"])  # Resolve karo
        self.assertIsNotNone(user)  # User mila
        assert user is not None  # Type narrowing
        self.assertEqual(user["role"], "responder")  # Sahi role
        self.assertTrue(can_access_case(conn, user, "case-py-1"))  # Assigned responder allowed
        self.assertFalse(can_access_case(conn, {"id": "u-x", "role": "public_user"}, "case-py-1"))  # Public user blocked
        delete_session_by_token(conn, sess["token"])  # Sign-out delete
        self.assertIsNone(resolve_user_by_token(conn, sess["token"]))  # Deleted session invalid
        conn.close()  # Close DB

    def test_orchestrator_success_consensus_and_copilot(self) -> None:  # Full multi-agent pipeline + consensus + copilot test
        conn = _seed_memory_db()  # Fresh DB
        actor = {"id": "u-resp", "fullName": "Test Responder", "role": "responder"}  # Actor dict
        res = run_agent_workflow(conn, "case-py-1", "manual_reassessment", actor, "req-1", consensus_mode=True, provider_override=MockLLMProvider())  # Run pipeline
        self.assertEqual(res["status"], "succeeded")  # Succeed hona chahiye
        self.assertEqual(res["engine"], "python")  # Python engine marker
        self.assertTrue(res["consensusUsed"])  # Consensus chala
        saved = conn.execute("SELECT COUNT(*) FROM agent_assessments WHERE agent_run_id = ?", (res["runId"],)).fetchone()[0]  # Assessments count
        self.assertEqual(saved, 4)  # intake + evidence + consensus + planning
        copilot = run_case_copilot(conn, "case-py-1", "What needs verification?", actor, "req-2", provider_override=MockLLMProvider())  # Copilot test
        self.assertEqual(copilot["response"]["cited_record_ids"], ["ev-py-1"])  # Cited ID match
        self.assertTrue(copilot["response"]["requires_human_review"])  # Human review True
        fail_res = run_agent_workflow(conn, "case-py-1", "manual_reassessment", actor, "req-3", provider_override=MockLLMProvider(should_fail=True))  # Failure path
        self.assertEqual(fail_res["status"], "failed")  # Clean failure
        self.assertEqual(fail_res["errorCode"], "INVALID_JSON")  # Error code match
        fail_saved = conn.execute("SELECT COUNT(*) FROM agent_assessments WHERE agent_run_id = ?", (fail_res["runId"],)).fetchone()[0]  # Zero fabricated records
        self.assertEqual(fail_saved, 0)  # Koi fake record save nahi hua
        conn.close()  # Close DB

    def test_duplicates_and_bilingual_visual_matching(self) -> None:  # Exact plate + Missing↔Found + Roman Urdu color match test
        candidates = [{"id": "c1", "reference": "KHOJ-001", "personName": "Red Honda CD-70", "approximateAge": "15", "locationText": "Model Town Lahore", "description": "Neela kurta pehna hua tha.", "status": "active", "reportType": "missing", "categoryDetails": {"plateNumber": "LHR-9988", "makeModel": "Honda CD-70", "color": "Red"}}]  # Sample case
        matches = find_duplicate_matches({"reportType": "found", "locationText": "Gulberg Lahore", "categoryDetails": {"plateNumber": "lhr9988", "makeModel": "Honda CD-70", "color": "Red"}}, candidates)  # Query
        self.assertEqual(len(matches), 1)  # Exact match mila
        self.assertGreaterEqual(matches[0]["score"], 65)  # High confidence
        self.assertIn("Missing ↔ Found match", matches[0]["reasons"][0])  # Cross-type cue
        vis = score_visual_cue_matches({"clothingColors": ["blue"], "observableTraits": ["kurta"], "estimatedAgeBand": "14-16"}, candidates)  # English 'blue' matches Roman Urdu 'neela'
        self.assertEqual(len(vis), 1)  # Visual match mila
        self.assertIn("blue", vis[0]["matchedTraits"])  # Bilingual synonym kaam kar gaya

    def test_contact_social_directory_and_realtime(self) -> None:  # Contact, PII redaction, directory aur SSE broker checks
        phone = normalize_phone_number("0300-1234567")  # Pakistani mobile format
        self.assertTrue(phone["ok"])  # Valid
        self.assertEqual(phone["e164"], "+923001234567")  # Normalized +92
        blocked = resolve_authorized_contact_options({"contact_phone": "+923001234567", "contact_methods_json": '["whatsapp"]', "direct_contact_consent": 1, "contact_revoked_at": "2026-12-01T00:00:00Z"}, {"reference": "R1", "generalLocation": "X", "sightingSummary": "Y"})  # Revoked check
        self.assertFalse(blocked["available"])  # Revoked blocked
        san = sanitize_public_announcement_text("Call 03001234567 CNIC 35202-1234567-1 email a@b.com")  # Redaction test
        self.assertNotIn("03001234567", san["text"])  # Phone redacted
        self.assertNotIn("35202-1234567-1", san["text"])  # CNIC redacted
        self.assertNotIn("a@b.com", san["text"])  # Email redacted
        checks = evaluate_announcement_privacy_checks(san["text"], True, is_minor_age("12"), "missing_child", 3)  # Checklist test
        self.assertTrue(all(c["passed"] for c in checks))  # Saare checks pass
        self.assertGreaterEqual(len(filter_directory(city="Lahore")), 2)  # Lahore hospitals + national helplines
        broker = RealtimeBroker()  # Broker instance
        q_ok: "queue.Queue[str]" = queue.Queue()  # Allowed client queue
        q_block: "queue.Queue[str]" = queue.Queue()  # Blocked partner queue
        broker.add_client(RealtimeClient("c1", "u1", "responder", None, q_ok))  # Responder
        broker.add_client(RealtimeClient("c2", "u2", "partner_user", "org-other", q_block))  # Other org partner
        delivered = broker.publish("case_updated", {"ok": True}, organization_id="org-a", roles=["responder"])  # Publish
        self.assertEqual(delivered, 1)  # Sirf responder ko mila
        self.assertFalse(q_ok.empty())  # Allowed received
        self.assertTrue(q_block.empty())  # Cross-org isolated

    def test_cli_bridges(self) -> None:  # Node <-> Python CLI bridge health contracts verify karta hai
        a_health = handle_action({"action": "health"})  # Agents bridge ping
        self.assertTrue(a_health["ok"])  # OK
        self.assertIn("intake_agent", a_health["agents"])  # Separate agents registered
        s_ping = handle_service({"action": "ping"})  # Service bridge ping
        self.assertTrue(s_ping["ok"])  # OK
        self.assertEqual(s_ping["engine"], "python")  # Python active


if __name__ == "__main__":  # Direct execution runner
    unittest.main()  # Run all tests
