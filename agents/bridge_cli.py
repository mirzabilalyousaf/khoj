# Yeh file Node.js/Express server aur Python AI agents ke darmiyan secure JSON stdin/stdout bridge hai
import json  # Stdin/stdout par strict JSON communication ke liye module
import sqlite3  # SQLite database access ke liye module
import sys  # Stdin aur stdout streams ke liye module
from typing import Any, Dict  # Type hints ke liye module

from .config import CONFIG  # Config aur database path load karo
from .orchestrator import run_agent_workflow, run_attachment_analysis, run_case_copilot  # Main agent workflows import karo
from .providers import ProviderError, create_provider, get_model_catalog  # Provider health aur catalog import karo


def _connect_db(db_path: str) -> sqlite3.Connection:  # Safe WAL mode SQLite connection kholta hai
    conn = sqlite3.connect(db_path, timeout=5.0)  # 5 second busy timeout ke sath connect karo
    conn.execute("PRAGMA foreign_keys = ON;")  # Foreign key checks enable karo
    conn.execute("PRAGMA journal_mode = WAL;")  # Concurrent Node + Python safe reads/writes
    return conn  # Active connection wapas karo


def handle_action(payload: Dict[str, Any]) -> Dict[str, Any]:  # Incoming bridge command ko sahi Python agent function par route karta hai
    action = str(payload.get("action", "")).strip()  # Action naam nikalo
    if action == "health":  # Python agents health aur catalog check
        return {  # Safe readiness response return karo (zero secrets leaked)
            "ok": True,  # Bridge healthy hai
            "engine": "python",  # Python engine active
            "pythonVersion": sys.version.split(" ")[0],  # Python version string
            "agents": ["intake_agent", "evidence_agent", "consensus_agent", "planning_agent", "attachment_agent", "copilot_agent"],  # Available modular agents
            "providers": [create_provider("gemini").health_check(), create_provider("deepseek").health_check()],  # Provider health status
            "modelCatalog": get_model_catalog(),  # Model catalog
        }  # Response dict band
    db_path = str(payload.get("databasePath") or CONFIG.database_path)  # Database path decide karo
    conn = _connect_db(db_path)  # Database connect karo
    try:  # Action execute karo aur connection safely close karo
        if action == "run_workflow":  # Full multi-agent pipeline
            data = run_agent_workflow(  # Orchestrator chalao
                conn=conn,  # DB connection
                case_id=str(payload["caseId"]),  # Case ID
                trigger_type=str(payload.get("triggerType", "manual_reassessment")),  # Trigger type
                actor=payload["actor"],  # Actor dictionary
                request_id=str(payload.get("requestId", "python-bridge")),  # Request ID
                preferred_provider=payload.get("preferredProvider"),  # Optional provider
                preferred_model=payload.get("preferredModel"),  # Optional model
                agent_routing=payload.get("agentRouting"),  # Optional per-agent routing
                consensus_mode=bool(payload.get("consensusMode", False)),  # Consensus toggle
            )  # Call band
            return {"ok": True, "data": data}  # Wrapped result return karo
        if action == "case_copilot":  # Grounded Case Copilot Q&A
            data = run_case_copilot(  # Copilot chalao
                conn=conn,  # DB connection
                case_id=str(payload["caseId"]),  # Case ID
                question=str(payload["question"]),  # User question
                actor=payload["actor"],  # Actor dict
                request_id=str(payload.get("requestId", "python-bridge")),  # Request ID
                history=payload.get("history"),  # Conversation history
                preferred_provider=payload.get("preferredProvider"),  # Optional provider
                preferred_model=payload.get("preferredModel"),  # Optional model
            )  # Call band
            return {"ok": True, "data": data}  # Wrapped result return karo
        if action == "analyze_attachment":  # Multimodal attachment inspection
            data = run_attachment_analysis(  # Attachment analyzer chalao
                conn=conn,  # DB connection
                evidence_id=str(payload["evidenceId"]),  # Evidence ID
                attachment_id=str(payload["attachmentId"]),  # Attachment ID
                actor=payload["actor"],  # Actor dict
                request_id=str(payload.get("requestId", "python-bridge")),  # Request ID
            )  # Call band
            return {"ok": True, "data": data}  # Wrapped result return karo
        return {"ok": False, "error": {"code": "UNKNOWN_ACTION", "message": f"Unknown agents bridge action: {action}"}}  # Invalid action error
    finally:  # Hamesha database connection band karo
        conn.close()  # Resource leak prevent karo


def main() -> None:  # CLI entrypoint stdin se JSON parh kar stdout par JSON likhta hai
    try:  # Top-level safe exception handler
        raw = sys.stdin.read()  # Poora JSON payload stdin se parho
        payload = json.loads(raw) if raw.strip() else {}  # Safely parse karo
        result = handle_action(payload)  # Action handle karo
    except ProviderError as exc:  # Structured provider error forward karo
        result = {"ok": False, "error": {"code": exc.code, "message": str(exc), "provider": exc.provider}}  # Safe error envelope
    except Exception as exc:  # General error catch karo bina traceback leak kiye
        result = {"ok": False, "error": {"code": "PYTHON_AGENT_ERROR", "message": str(exc)[:300]}}  # Safe error message
    sys.stdout.write(json.dumps(result))  # Valid JSON response stdout par likho
    sys.stdout.flush()  # Buffer turant flush karo


if __name__ == "__main__":  # Jab module directly run ho (`python3 -m agents.bridge_cli`)
    main()  # Main function chalao
