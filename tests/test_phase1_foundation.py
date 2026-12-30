"""Phase 1 comprehensive parity tests: config, DB, migrations, auth, RBAC, audit, directory, envelopes.

All write-related tests execute strictly against isolated temp/in-memory databases.
data/khoj.sqlite is only ever accessed read-only.
"""

from __future__ import annotations

import json
import sqlite3
import subprocess
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.testclient import TestClient

from python_backend.auth import (
    authenticate_user,
    can_access_case,
    create_session,
    delete_session_by_token,
    hash_password,
    needs_bootstrap,
    record_approval_decision,
    register_user,
    resolve_user_by_token,
    sha256,
    verify_password,
    write_audit,
)
from python_backend.config import load_backend_config, validate_config
from python_backend.db import (
    db_context,
    get_applied_migrations,
    open_connection,
    run_migrations,
    utc_now,
    verify_foreign_keys,
    with_transaction,
)
from python_backend.dependencies import (
    assert_case_access,
    assert_referral_access,
    get_db_dep,
    get_request_id,
    require_auth,
    require_roles,
    require_verified_partner,
)
from python_backend.directory import OFFICIAL_EMERGENCY_CENTERS
from python_backend.envelopes import ok_response, register_exception_handlers
from scripts.phase1_schema_compare import compare_schemas


def _seed_isolated_db() -> sqlite3.Connection:
    conn = open_connection(":memory:", read_only=False)
    run_migrations(conn)
    ts = utc_now()
    pw = hash_password("KhojTestPass!99")

    users = [
        ("u-admin", "admin@khoj.test", "Admin User", "admin", "active"),
        ("u-sup1", "sup1@khoj.test", "Supervisor One", "supervisor", "active"),
        ("u-sup2", "sup2@khoj.test", "Supervisor Two", "supervisor", "active"),
        ("u-resp1", "resp1@khoj.test", "Responder One", "responder", "active"),
        ("u-resp2", "resp2@khoj.test", "Responder Two", "responder", "active"),
        ("u-pub", "pub@khoj.test", "Public User", "public_user", "active"),
        ("u-part-a", "pa@khoj.test", "Partner A", "partner_user", "active"),
        ("u-part-b", "pb@khoj.test", "Partner B", "partner_user", "active"),
        ("u-part-pend", "pp@khoj.test", "Partner Pending", "partner_user", "active"),
        ("u-susp", "susp@khoj.test", "Suspended User", "responder", "suspended"),
    ]
    for uid, email, name, role, status in users:
        conn.execute(
            """INSERT INTO profiles
               (id, email, password_hash, full_name, role, account_status, is_demo, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)""",
            (uid, email, pw, name, role, status, ts, ts),
        )

    orgs = [
        ("org-a", "Alpha Hospital", "hospital", "alpha@org.test", "verified"),
        ("org-b", "Beta Shelter", "shelter", "beta@org.test", "verified"),
        ("org-pend", "Pending NGO", "ngo", "pend@org.test", "pending"),
    ]
    for oid, name, otype, email, vstatus in orgs:
        conn.execute(
            """INSERT INTO organizations
               (id, name, organization_type, contact_email, verification_status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (oid, name, otype, email, vstatus, ts, ts),
        )

    for mid, oid, uid in [
        ("m-a", "org-a", "u-part-a"),
        ("m-b", "org-b", "u-part-b"),
        ("m-p", "org-pend", "u-part-pend"),
    ]:
        conn.execute(
            """INSERT INTO organization_members (id, organization_id, user_id, membership_role, status, created_at)
               VALUES (?, ?, ?, 'member', 'active', ?)""",
            (mid, oid, uid, ts),
        )

    cases = [
        ("case-assigned-r1", "KHOJ-001", "active", "u-resp1"),
        ("case-assigned-r2", "KHOJ-002", "active", "u-resp2"),
        ("case-submitted", "KHOJ-003", "submitted", None),
        ("case-under-review", "KHOJ-004", "under_review", None),
    ]
    for cid, ref, status, resp_id in cases:
        conn.execute(
            """INSERT INTO cases
               (id, case_reference, description, status, assigned_responder_id, created_at, updated_at)
               VALUES (?, ?, 'Synthetic test case', ?, ?, ?, ?)""",
            (cid, ref, status, resp_id, ts, ts),
        )

    conn.execute(
        """INSERT INTO referrals
           (id, organization_id, submitted_by, case_id, category, description, institution_location, created_at, updated_at)
           VALUES ('ref-a', 'org-a', 'u-part-a', 'case-assigned-r1', 'hospital', 'Org A referral', 'Lahore', ?, ?)""",
        (ts, ts),
    )
    conn.execute(
        """INSERT INTO referrals
           (id, organization_id, submitted_by, case_id, category, description, institution_location, created_at, updated_at)
           VALUES ('ref-b', 'org-b', 'u-part-b', 'case-assigned-r2', 'shelter', 'Org B referral', 'Karachi', ?, ?)""",
        (ts, ts),
    )
    conn.execute(
        """INSERT INTO approval_requests
           (id, case_id, resource_type, resource_id, requested_action, reason, required_approvals, status, requested_by, created_at, updated_at)
           VALUES ('apr-1', 'case-assigned-r1', 'public_advisory', 'adv-1', 'Publish advisory', 'Needs two supervisors', 2, 'pending', 'u-sup1', ?, ?)""",
        (ts, ts),
    )
    return conn


def _build_test_app(conn: sqlite3.Connection) -> FastAPI:
    test_app = FastAPI()
    test_app.state.db_override = conn

    @test_app.middleware("http")
    async def req_id_mw(request: Request, call_next):
        req_id = request.headers.get("X-Request-Id") or str(uuid.uuid4())
        request.state.request_id = req_id
        resp = await call_next(request)
        resp.headers["X-Request-Id"] = req_id
        return resp

    register_exception_handlers(test_app)

    @test_app.get("/api/v1/t/auth")
    def ep_auth(request: Request, user=Depends(require_auth)):
        return ok_response({"role": user["role"], "id": user["id"]}, request)

    @test_app.get("/api/v1/t/admin")
    def ep_admin(request: Request, user=Depends(require_roles("admin"))):
        return ok_response({"ok": True}, request)

    @test_app.get("/api/v1/t/staff")
    def ep_staff(request: Request, user=Depends(require_roles("responder", "supervisor", "admin"))):
        return ok_response({"role": user["role"]}, request)

    @test_app.get("/api/v1/t/partner")
    def ep_partner(request: Request, user=Depends(require_verified_partner)):
        return ok_response({"org": user["organizationId"]}, request)

    @test_app.get("/api/v1/t/cases/{case_id}")
    def ep_case(
        case_id: str,
        request: Request,
        user=Depends(require_auth),
        db=Depends(get_db_dep),
    ):
        assert_case_access(db, user, case_id, get_request_id(request))
        return ok_response({"caseId": case_id}, request)

    @test_app.get("/api/v1/t/referrals/{referral_id}")
    def ep_ref(
        referral_id: str,
        request: Request,
        user=Depends(require_auth),
        db=Depends(get_db_dep),
    ):
        assert_referral_access(db, user, referral_id, get_request_id(request))
        return ok_response({"referralId": referral_id}, request)

    return test_app


# ── Configuration Tests ──────────────────────────────────────────────────────


def test_config_rejects_placeholder_gemini_and_validates_prod() -> None:
    dev_cfg = load_backend_config(
        env={
            "ENVIRONMENT": "development",
            "GEMINI_API_KEY": "MY_GEMINI_API_KEY",
            "DEEPSEEK_API_KEY": "sk-test-secret-not-logged-123456",
            "CORS_ORIGINS": "http://localhost:3000",
        }
    )
    assert dev_cfg.ai.gemini.api_key == ""
    assert dev_cfg.port == 8010
    assert validate_config(dev_cfg) == []

    summary_text = json.dumps(dev_cfg.safe_summary())
    assert "sk-test-secret" not in summary_text
    assert dev_cfg.session_secret not in summary_text

    prod_cfg = load_backend_config(
        env={
            "ENVIRONMENT": "production",
            "CORS_ORIGINS": "*",
        }
    )
    errs = validate_config(prod_cfg)
    assert any("Wildcard" in e for e in errs)
    assert any("SESSION_SECRET" in e for e in errs)


# ── Database & Migration Parity Tests ────────────────────────────────────────


def test_database_wal_foreign_keys_and_rollback(tmp_path: Path) -> None:
    db_file = tmp_path / "isolated_phase1.sqlite"
    with db_context(db_file, run_migrations_flag=True) as conn:
        assert verify_foreign_keys(conn) is True
        assert conn.execute("PRAGMA journal_mode").fetchone()[0].lower() == "wal"
        assert int(conn.execute("PRAGMA busy_timeout").fetchone()[0]) == 5000

        # Idempotent re-run applies zero new migrations
        assert run_migrations(conn) == []
        assert len(get_applied_migrations(conn)) == 12

        # Foreign key violation must be blocked
        try:
            conn.execute(
                "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES ('s1', 'missing-user', 'h1', '2099-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
            )
            assert False, "Expected FOREIGN KEY constraint violation"
        except sqlite3.IntegrityError:
            pass

        # Transaction rollback prevents partial writes
        ts = utc_now()
        try:
            with with_transaction(conn):
                conn.execute(
                    "INSERT INTO profiles (id, email, full_name, role, created_at, updated_at) VALUES ('u-roll', 'roll@test.local', 'Rollback User', 'public_user', ?, ?)",
                    (ts, ts),
                )
                raise RuntimeError("Force rollback")
        except RuntimeError:
            pass
        assert conn.execute("SELECT COUNT(*) FROM profiles WHERE id = 'u-roll'").fetchone()[0] == 0

        # Existing record survives subsequent idempotent migration check
        conn.execute(
            "INSERT INTO profiles (id, email, full_name, role, created_at, updated_at) VALUES ('u-keep', 'keep@test.local', 'Keep User', 'public_user', ?, ?)",
            (ts, ts),
        )

    # Fresh connection re-verifies foreign keys=ON and record preservation
    with db_context(db_file, run_migrations_flag=True) as conn2:
        assert verify_foreign_keys(conn2) is True
        assert conn2.execute("SELECT COUNT(*) FROM profiles WHERE id = 'u-keep'").fetchone()[0] == 1


def test_schema_parity_against_existing_database() -> None:
    report = compare_schemas()
    assert report["exact_match"] is True
    assert report["existing_table_count"] == 27
    assert report["python_table_count"] == 27
    assert report["migrations_match"] is True
    assert report["column_diffs"] == {}
    assert report["foreign_key_diffs"] == {}
    assert report["index_diffs"] == {}


# ── Cross-Runtime Scrypt Auth Parity Tests ───────────────────────────────────


def test_scrypt_compatibility_node_and_python_both_directions() -> None:
    secret_pw = "KHOJ-CrossRuntime!2026"

    # Node -> Python verification
    node_hash_proc = subprocess.run(
        [
            "node",
            "--import",
            "tsx",
            "-e",
            "import { hashPassword } from './server/auth.ts'; process.stdout.write(hashPassword(process.argv[1]));",
            secret_pw,
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    node_hash = node_hash_proc.stdout.strip()
    assert ":" in node_hash
    assert verify_password(secret_pw, node_hash) is True
    assert verify_password("WrongPassword!", node_hash) is False

    # Python -> Node verification
    py_hash = hash_password(secret_pw)
    node_verify_proc = subprocess.run(
        [
            "node",
            "--import",
            "tsx",
            "-e",
            "import { verifyPassword } from './server/auth.ts'; process.stdout.write(JSON.stringify([verifyPassword(process.argv[1], process.argv[2]), verifyPassword('Wrong!', process.argv[2])]));",
            secret_pw,
            py_hash,
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert json.loads(node_verify_proc.stdout.strip()) == [True, False]


# ── Bootstrap, Sessions, Expiration, Roles, Isolation & Approvals ────────────


def test_bootstrap_and_session_lifecycle() -> None:
    conn = open_connection(":memory:", read_only=False)
    run_migrations(conn)
    assert needs_bootstrap(conn) is True

    first = register_user(conn, full_name="First Admin", email="ADMIN@Test.Local", password="StrongPassword!1")
    assert first["user"]["role"] == "admin"
    assert first["user"]["email"] == "admin@test.local"
    assert needs_bootstrap(conn) is False

    second = register_user(conn, full_name="Second User", email="user2@test.local", password="StrongPassword!2")
    assert second["user"]["role"] == "public_user"

    # Raw token is never stored in sessions table — only SHA-256 hash
    stored_hashes = [r[0] for r in conn.execute("SELECT token_hash FROM sessions").fetchall()]
    assert first["token"] not in stored_hashes
    assert sha256(first["token"]) in stored_hashes

    # Authenticate with case-insensitive email
    login_res = authenticate_user(conn, email="admin@TEST.local", password="StrongPassword!1")
    assert login_res is not None
    assert login_res["user"]["id"] == first["user"]["id"]

    # Expired session is rejected and purged
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
    conn.execute("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", (past, sha256(first["token"])))
    assert resolve_user_by_token(conn, first["token"]) is None
    assert conn.execute("SELECT COUNT(*) FROM sessions WHERE token_hash = ?", (sha256(first["token"]),)).fetchone()[0] == 0

    # Sign-out revokes token
    delete_session_by_token(conn, second["token"])
    assert resolve_user_by_token(conn, second["token"]) is None
    conn.close()


def test_rbac_case_access_and_partner_org_isolation() -> None:
    conn = _seed_isolated_db()
    tokens = {
        uid: create_session(conn, uid)["token"]
        for uid in [
            "u-admin",
            "u-sup1",
            "u-resp1",
            "u-resp2",
            "u-pub",
            "u-part-a",
            "u-part-b",
            "u-part-pend",
            "u-susp",
        ]
    }
    client = TestClient(_build_test_app(conn))

    # Unauthenticated & suspended rejected
    assert client.get("/api/v1/t/auth").status_code == 401
    assert client.get("/api/v1/t/auth", headers={"Authorization": f"Bearer {tokens['u-susp']}"}).status_code == 401

    # Role checks across all 5 roles
    assert client.get("/api/v1/t/admin", headers={"Authorization": f"Bearer {tokens['u-admin']}"}).status_code == 200
    for uid in ["u-sup1", "u-resp1", "u-pub", "u-part-a"]:
        r = client.get("/api/v1/t/admin", headers={"Authorization": f"Bearer {tokens[uid]}"})
        assert r.status_code == 403
        assert r.json()["error"]["code"] == "FORBIDDEN"

    for uid in ["u-admin", "u-sup1", "u-resp1"]:
        assert client.get("/api/v1/t/staff", headers={"Authorization": f"Bearer {tokens[uid]}"}).status_code == 200
    for uid in ["u-pub", "u-part-a"]:
        assert client.get("/api/v1/t/staff", headers={"Authorization": f"Bearer {tokens[uid]}"}).status_code == 403

    # Verified vs unverified partner lock
    assert client.get("/api/v1/t/partner", headers={"Authorization": f"Bearer {tokens['u-part-a']}"}).status_code == 200
    pend_resp = client.get("/api/v1/t/partner", headers={"Authorization": f"Bearer {tokens['u-part-pend']}"})
    assert pend_resp.status_code == 403
    assert pend_resp.json()["error"]["code"] == "PARTNER_UNVERIFIED"

    # Case-level access restrictions
    assert client.get("/api/v1/t/cases/case-assigned-r1", headers={"Authorization": f"Bearer {tokens['u-resp1']}"}).status_code == 200
    assert client.get("/api/v1/t/cases/case-assigned-r2", headers={"Authorization": f"Bearer {tokens['u-resp1']}"}).status_code == 403
    assert client.get("/api/v1/t/cases/case-submitted", headers={"Authorization": f"Bearer {tokens['u-resp1']}"}).status_code == 200
    assert client.get("/api/v1/t/cases/case-under-review", headers={"Authorization": f"Bearer {tokens['u-resp1']}"}).status_code == 200
    assert client.get("/api/v1/t/cases/case-assigned-r2", headers={"Authorization": f"Bearer {tokens['u-sup1']}"}).status_code == 200
    assert client.get("/api/v1/t/cases/case-assigned-r1", headers={"Authorization": f"Bearer {tokens['u-pub']}"}).status_code == 403
    assert client.get("/api/v1/t/cases/case-assigned-r1", headers={"Authorization": f"Bearer {tokens['u-part-a']}"}).status_code == 403
    assert can_access_case(conn, {"id": "u-resp1", "role": "responder"}, "non-existent") is False

    # Partner org isolation on referrals
    assert client.get("/api/v1/t/referrals/ref-a", headers={"Authorization": f"Bearer {tokens['u-part-a']}"}).status_code == 200
    cross_org = client.get("/api/v1/t/referrals/ref-b", headers={"Authorization": f"Bearer {tokens['u-part-a']}"})
    assert cross_org.status_code == 403
    assert client.get("/api/v1/t/referrals/ref-b", headers={"Authorization": f"Bearer {tokens['u-resp1']}"}).status_code == 200

    # Denied audit logs were recorded
    denied_count = conn.execute("SELECT COUNT(*) FROM audit_logs WHERE outcome = 'denied'").fetchone()[0]
    assert denied_count >= 5
    conn.close()


def test_two_person_approval_separation_of_duties() -> None:
    conn = _seed_isolated_db()
    sup1 = {"id": "u-sup1", "fullName": "Supervisor One", "role": "supervisor"}
    sup2 = {"id": "u-sup2", "fullName": "Supervisor Two", "role": "supervisor"}
    admin = {"id": "u-admin", "fullName": "Admin User", "role": "admin"}
    resp = {"id": "u-resp1", "fullName": "Responder One", "role": "responder"}

    # Responder denied
    r0 = record_approval_decision(conn, approval_id="apr-1", user=resp, decision="approved", reason="Not allowed", request_id="rq0")
    assert r0["ok"] is False and r0["status_code"] == 403

    # Self-approval blocked (u-sup1 created apr-1)
    r1 = record_approval_decision(conn, approval_id="apr-1", user=sup1, decision="approved", reason="Self approve", request_id="rq1")
    assert r1["ok"] is False and r1["code"] == "SELF_APPROVAL_BLOCKED"

    # First distinct supervisor moves count to 1/2 (still pending)
    r2 = record_approval_decision(conn, approval_id="apr-1", user=sup2, decision="approved", reason="Verified details", request_id="rq2")
    assert r2["ok"] is True and r2["data"]["status"] == "pending" and r2["data"]["approvedCount"] == 1

    # Duplicate approver blocked
    r3 = record_approval_decision(conn, approval_id="apr-1", user=sup2, decision="approved", reason="Second click", request_id="rq3")
    assert r3["ok"] is False and r3["code"] == "DUPLICATE_APPROVER"

    # Second distinct approver satisfies two-person rule (2/2 approved)
    r4 = record_approval_decision(conn, approval_id="apr-1", user=admin, decision="approved", reason="Confirmed independently", request_id="rq4")
    assert r4["ok"] is True and r4["data"]["status"] == "approved" and r4["data"]["approvedCount"] == 2
    conn.close()


def test_audit_logging_redacts_sensitive_fields() -> None:
    conn = _seed_isolated_db()
    write_audit(
        conn,
        actor_id="u-admin",
        actor_label="Admin User",
        actor_role="admin",
        action="Called service with Bearer supersecretTOKEN123456789",
        resource_type="auth",
        resource_id="sess-1",
        outcome="allowed",
        request_id="req-audit-1",
        metadata={
            "password": "MyRealPassword",
            "api_key": "AIzaSyFakeKeyValue1234567890",
            "cnic": "35202-1234567-1",
            "nested": {"sessionToken": "raw-token", "safeNote": "ok"},
        },
    )
    row = conn.execute("SELECT action, metadata_json, request_id FROM audit_logs WHERE request_id = 'req-audit-1'").fetchone()
    assert row is not None
    assert "supersecretTOKEN123456789" not in row["action"]
    meta_str = row["metadata_json"]
    assert "MyRealPassword" not in meta_str
    assert "AIzaSyFakeKeyValue1234567890" not in meta_str
    assert "35202-1234567-1" not in meta_str
    assert "raw-token" not in meta_str
    meta = json.loads(meta_str)
    assert meta["nested"]["safeNote"] == "ok"
    assert meta["password"] == "[REDACTED]"
    conn.close()


def test_directory_exact_parity_with_node_source() -> None:
    proc = subprocess.run(
        [
            "node",
            "--import",
            "tsx",
            "-e",
            "import { OFFICIAL_EMERGENCY_CENTERS } from './server/directory.ts'; process.stdout.write(JSON.stringify(OFFICIAL_EMERGENCY_CENTERS));",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    node_centers = json.loads(proc.stdout)
    assert len(node_centers) == 19
    assert len(OFFICIAL_EMERGENCY_CENTERS) == 19
    assert OFFICIAL_EMERGENCY_CENTERS == node_centers
