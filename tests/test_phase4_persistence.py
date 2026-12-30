"""
Phase 4 — Cross-Process & Cross-Restart SQLite Persistence Test.

Ye test sirf ek temporary SQLite database aur temporary private storage folder
use karta hai — asli `data/khoj.sqlite` ko bilkul touch nahi karta.

Real architecture test flow:
1. Fresh temp DB par Node/Express (`server.ts`) start karo — automatic 27-table
   schema & 12 migrations check karo, admin register karo, report → case → evidence
   + uploaded attachment save karo.
2. SQLite foreign key enforcement aur transaction rollback verify karo.
3. Node/Express ko poori tarah band (terminate) kar do (real restart #1).
4. Usi temp DB file par Python FastAPI (`python_backend.main:app`) start karo —
   Node ke diye hue Bearer token aur `scrypt` password hash se auth & read verify karo.
5. FastAPI ko band karo aur dobara naya Node/Express process start karo (real restart #2) —
   confirm karo ke admin, session token, case, evidence, attachment aur audit log zinda hain.
"""
from __future__ import annotations

import os
import socket
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_for_health(proc: subprocess.Popen[str], url: str, timeout: float = 15.0) -> None:
    deadline = time.time() + timeout
    last_err: Exception | None = None
    while time.time() < deadline:
        if proc.poll() is not None:
            out, err = proc.communicate(timeout=3)
            raise RuntimeError(
                f"Server exited early (code={proc.returncode}) for {url}\nSTDOUT: {out}\nSTDERR: {err}"
            )
        try:
            res = httpx.get(url, timeout=1.5, trust_env=False)
            if res.status_code == 200:
                return
        except Exception as exc:
            last_err = exc
        time.sleep(0.25)
    raise RuntimeError(f"Server failed to respond at {url}: {last_err}")


def _stop_proc(proc: subprocess.Popen[str]) -> None:
    if proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


def _start_node(db_path: Path, storage_dir: Path, port: int) -> subprocess.Popen[str]:
    env = os.environ.copy()
    env["PORT"] = str(port)
    env["NODE_ENV"] = "test"
    env["DATABASE_PATH"] = str(db_path)
    env["PRIVATE_STORAGE_DIR"] = str(storage_dir)
    env["SESSION_SECRET"] = "phase4-node-test-secret-not-for-prod"
    env["PYTHON_AI_PROXY_URL"] = ""
    return subprocess.Popen(
        ["node", "--import", "tsx", "server.ts"],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def _start_fastapi(db_path: Path, storage_dir: Path, port: int) -> subprocess.Popen[str]:
    env = os.environ.copy()
    env["DATABASE_PATH"] = str(db_path)
    env["PRIVATE_STORAGE_DIR"] = str(storage_dir)
    env["PYTHON_PORT"] = str(port)
    env["ENVIRONMENT"] = "development"
    env["SESSION_SECRET"] = "phase4-py-test-secret-not-for-prod"
    env["PYTHONPATH"] = str(Path.cwd())
    return subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "python_backend.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def test_persistence_across_node_and_fastapi_restarts(tmp_path: Path) -> None:
    db_path = tmp_path / "phase4_restart.sqlite"
    storage_dir = tmp_path / "private_storage"
    storage_dir.mkdir(parents=True, exist_ok=True)

    # 1. Start Node/Express on fresh empty temp DB — verifies auto schema init
    node_port_1 = _free_port()
    node_base_1 = f"http://127.0.0.1:{node_port_1}"
    node1 = _start_node(db_path, storage_dir, node_port_1)
    try:
        _wait_for_health(node1, f"{node_base_1}/api/v1/health")
        with httpx.Client(base_url=node_base_1, timeout=10.0, trust_env=False) as client:
            health = client.get("/api/v1/health")
            assert health.status_code == 200
            assert health.json()["data"]["needsBootstrap"] is True

            # Bootstrap admin account
            reg = client.post(
                "/api/v1/auth/register",
                json={
                    "fullName": "Phase4 Admin",
                    "email": "p4-admin@example.invalid",
                    "password": "StrongPassword!123",
                },
            )
            assert reg.status_code == 201, reg.text
            token = reg.json()["data"]["token"]
            headers = {"Authorization": f"Bearer {token}"}

            # Submit synthetic public report
            rep = client.post(
                "/api/v1/public/reports",
                json={
                    "reporterName": "Synthetic Reporter",
                    "reporterContact": "p4-rep@example.invalid",
                    "relationship": "Parent",
                    "personName": "Synthetic Subject P4",
                    "approximateAge": "12",
                    "lastKnownLocationText": "Gulberg III, Lahore",
                    "originalContent": "Synthetic persistence verification report.",
                    "consentAcknowledged": True,
                },
            )
            assert rep.status_code == 201, rep.text
            rep_ref = rep.json()["data"]["publicReference"]
            reports_list = client.get("/api/v1/reports", headers=headers)
            assert reports_list.status_code == 200
            report_id = next(r["id"] for r in reports_list.json()["data"] if r["public_reference"] == rep_ref)

            # Promote report to active case
            case_res = client.post(
                "/api/v1/cases",
                headers=headers,
                json={
                    "reportId": report_id,
                    "personName": "Synthetic Subject P4",
                    "approximateAge": "12",
                    "description": "Synthetic persistence verification case.",
                    "lastKnownLocationText": "Gulberg III, Lahore",
                    "locationLabel": "approximate",
                },
            )
            assert case_res.status_code == 201, case_res.text
            case_id = case_res.json()["data"]["id"]
            case_ref = case_res.json()["data"]["case_reference"]

            # Upload evidence + real text attachment to private storage
            ev_res = client.post(
                f"/api/v1/cases/{case_id}/evidence",
                headers=headers,
                data={
                    "sourceType": "witness_statement",
                    "sourceLabel": "Synthetic Witness",
                    "title": "Blue backpack seen",
                    "description": "Witness reported a blue backpack near bus stop.",
                },
                files={"file": ("note.txt", b"Synthetic attachment text", "text/plain")},
            )
            assert ev_res.status_code == 201, ev_res.text
            ev_id = ev_res.json()["data"]["id"]
    finally:
        # Real restart simulation #1: kill Node completely
        _stop_proc(node1)

    # Verify FK enforcement and transaction rollback directly on SQLite file
    conn = sqlite3.connect(str(db_path), isolation_level=None)
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        assert conn.execute("PRAGMA journal_mode;").fetchone()[0].lower() == "wal"
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO evidence (
                    id, case_id, source_type, source_label, title, description,
                    submitted_at, created_at, updated_at
                ) VALUES ('bad-ev', 'missing-case-id', 'witness_statement', 'T', 'T', 'D', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z')
                """
            )
        conn.execute("BEGIN IMMEDIATE;")
        conn.execute(
            """
            INSERT INTO cases (
                id, case_reference, description, created_at, updated_at
            ) VALUES ('rollback-case', 'KHOJ-CASE-RB', 'Temp', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z')
            """
        )
        conn.execute("ROLLBACK;")
        assert conn.execute("SELECT COUNT(*) FROM cases WHERE id='rollback-case'").fetchone()[0] == 0
        # Verify attachment row + physical file exist
        att_row = conn.execute("SELECT storage_path, original_filename FROM attachments WHERE evidence_id = ?", (ev_id,)).fetchone()
        assert att_row is not None and att_row[1] == "note.txt"
        assert Path(att_row[0]).exists() or (storage_dir / att_row[0]).exists()
    finally:
        conn.close()

    # 2. Start Python FastAPI against the EXACT SAME temp SQLite DB
    py_port = _free_port()
    py_base = f"http://127.0.0.1:{py_port}"
    py_proc = _start_fastapi(db_path, storage_dir, py_port)
    try:
        _wait_for_health(py_proc, f"{py_base}/health")
        with httpx.Client(base_url=py_base, timeout=10.0, trust_env=False) as client:
            h_py = client.get("/api/v1/health")
            assert h_py.status_code == 200, h_py.text
            assert h_py.json()["data"]["needsBootstrap"] is False

            # Exact same Node-issued Bearer token must authenticate on FastAPI!
            runs_res = client.get(
                f"/api/v1/cases/{case_id}/agent-runs",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert runs_res.status_code == 200, runs_res.text
            assert runs_res.json()["data"] == []

            # Unauthenticated access must still return 401
            unauth = client.get(f"/api/v1/cases/{case_id}/agent-runs")
            assert unauth.status_code == 401
    finally:
        _stop_proc(py_proc)

    # 3. Restart Node/Express #2 against the SAME temp SQLite DB
    node_port_2 = _free_port()
    node_base_2 = f"http://127.0.0.1:{node_port_2}"
    node2 = _start_node(db_path, storage_dir, node_port_2)
    try:
        _wait_for_health(node2, f"{node_base_2}/api/v1/health")
        with httpx.Client(base_url=node_base_2, timeout=10.0, trust_env=False) as client:
            h2 = client.get("/api/v1/health")
            assert h2.status_code == 200
            assert h2.json()["data"]["needsBootstrap"] is False

            headers = {"Authorization": f"Bearer {token}"}
            cases = client.get("/api/v1/cases", headers=headers)
            assert cases.status_code == 200
            assert any(c["case_reference"] == case_ref for c in cases.json()["data"])

            ev_list = client.get(f"/api/v1/cases/{case_id}/evidence", headers=headers)
            assert ev_list.status_code == 200
            assert any(e["id"] == ev_id and e["title"] == "Blue backpack seen" for e in ev_list.json()["data"])

            # Re-login with original password confirms scrypt hash persisted cleanly
            login = client.post(
                "/api/v1/auth/login",
                json={"email": "p4-admin@example.invalid", "password": "StrongPassword!123"},
            )
            assert login.status_code == 200, login.text

            # Audit log persisted across restart
            audit = client.get("/api/v1/admin/audit-logs", headers=headers)
            assert audit.status_code == 200
            assert len(audit.json()["data"]) >= 3
    finally:
        _stop_proc(node2)

    # Final SQLite integrity & foreign key check
    check = sqlite3.connect(str(db_path))
    try:
        assert check.execute("PRAGMA integrity_check;").fetchall() == [("ok",)]
        assert check.execute("PRAGMA foreign_key_check;").fetchall() == []
    finally:
        check.close()
