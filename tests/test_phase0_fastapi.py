"""Phase 0 automated verification tests for the minimal FastAPI runtime spike.

All tests run offline without requiring live AI provider credentials.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from python_backend.main import app
from scripts.phase0_db_check import run_readonly_db_check
from scripts.phase0_provider_spike import check_deepseek, check_gemini

client = TestClient(app)


def test_health_endpoint_ok_and_no_secrets_or_paths() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.headers.get("X-Request-Id")

    body = response.json()
    assert "data" in body and "meta" in body
    assert body["meta"]["request_id"] == response.headers["X-Request-Id"]
    assert body["data"]["status"] == "ok"
    assert body["data"]["database"]["reachable"] is True
    assert body["data"]["database"]["mode"] == "read_only"

    serialized = response.text.lower()
    assert "khoj.sqlite" not in serialized
    assert "api_key" not in serialized
    assert "/app/applet" not in serialized


def test_spike_ping_envelope_and_request_id_propagation() -> None:
    custom_id = "phase0-test-req-123"
    response = client.get("/api/v1/spike/ping", headers={"X-Request-Id": custom_id})
    assert response.status_code == 200
    assert response.headers["X-Request-Id"] == custom_id

    body = response.json()
    assert body["data"]["pong"] is True
    assert body["data"]["runtime"] == "fastapi"
    assert body["meta"]["request_id"] == custom_id


def test_spike_error_envelope() -> None:
    response = client.get("/api/v1/spike/error")
    assert response.status_code == 400
    assert response.headers.get("X-Request-Id")

    body = response.json()
    assert "error" in body and "meta" in body
    assert body["error"]["code"] == "SPIKE_TEST_ERROR"
    assert body["error"]["details"]["field"] == "demo"
    assert body["meta"]["request_id"] == response.headers["X-Request-Id"]


def test_not_found_uses_standard_error_envelope() -> None:
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    body = response.json()
    assert body["error"]["code"] == "HTTP_404"
    assert body["meta"]["request_id"] == response.headers["X-Request-Id"]


def test_sqlite_readonly_check_blocks_writes() -> None:
    result = run_readonly_db_check()
    assert result["ok"] is True
    assert result["mode"] == "read_only"
    assert result["write_blocked"] is True
    assert result["journal_mode"] == "wal"
    assert result["foreign_keys_default"] == 0
    assert result["foreign_keys_after_enable"] == 1
    assert result["table_count"] == 27
    assert result["migration_count"] == 12


def test_unconfigured_providers_report_not_tested() -> None:
    gemini_result = check_gemini(api_key="")
    deepseek_result = check_deepseek(api_key="")
    assert gemini_result["status"] == "NOT CONFIGURED — NOT TESTED"
    assert gemini_result["audio_tts_transcription_tested"] is False
    assert deepseek_result["status"] == "NOT CONFIGURED — NOT TESTED"
