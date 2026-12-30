# Yeh file server.ts ka standalone Python REST API server hai (same SQLite DB aur /agents/ package use karta hai)
import json  # JSON requests/responses handle karne ke liye
import sys  # Python version info ke liye
import uuid  # Har HTTP request ko unique request_id dene ke liye
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer  # Zero-dependency multi-threaded HTTP server
from typing import Any, Dict, Optional  # Type hints ke liye
from urllib.parse import parse_qs, urlparse  # Query parameters parse karne ke liye

from agents.orchestrator import run_agent_workflow, run_case_copilot  # Separate Python /agents/ package import karo
from agents.providers import ProviderError, create_provider, get_model_catalog  # LLM providers health & catalog

from .auth import can_access_case, create_session, resolve_user_by_token, verify_password  # Auth aur RBAC helpers
from .config import CONFIG  # Backend config
from .db import get_db  # Shared SQLite database
from .directory import filter_directory  # Official helplines directory
from .duplicates import find_duplicate_matches  # Fuzzy + bilingual duplicate engine
from .realtime import BROKER  # SSE client counter
from .social import OFFICIAL_SOCIAL_CHANNELS  # Official channels metadata


class KhojPythonHandler(BaseHTTPRequestHandler):  # Har incoming HTTP request handle karne wali class
    server_version = "KHOJ-Python/2.1"  # Clean server header

    def _send_json(self, status: int, body: Dict[str, Any], request_id: str) -> None:  # Standard JSON response helper
        data = json.dumps(body).encode("utf-8")  # Dict ko UTF-8 JSON bytes mein badlo
        self.send_response(status)  # HTTP status code bhejo
        self.send_header("Content-Type", "application/json; charset=utf-8")  # JSON content type
        self.send_header("Content-Length", str(len(data)))  # Exact content length
        self.send_header("X-Request-Id", request_id)  # Correlation header
        self.end_headers()  # Headers khatam karo
        self.wfile.write(data)  # Response body likho

    def _send_ok(self, data: Any, request_id: str, status: int = 200) -> None:  # PRD Section 12 success envelope
        self._send_json(status, {"data": data, "meta": {"request_id": request_id, "engine": "python"}}, request_id)  # Envelope bhejo

    def _send_error(self, status: int, code: str, message: str, request_id: str) -> None:  # PRD Section 12 error envelope
        self._send_json(status, {"error": {"code": code, "message": message}, "meta": {"request_id": request_id, "engine": "python"}}, request_id)  # Error envelope bhejo

    def _read_json_body(self) -> Dict[str, Any]:  # Request JSON body safely 1MB limit ke sath parhta hai
        length = int(self.headers.get("Content-Length", "0"))  # Body length header lo
        if length <= 0:  # Khali body check
            return {}  # Empty dict return karo
        if length > 1_000_000:  # Max 1MB security cap
            raise ValueError("Payload size 1MB se bara hai.")  # Reject huge payload
        raw = self.rfile.read(length).decode("utf-8")  # Bytes ko UTF-8 text mein parho
        parsed = json.loads(raw)  # JSON parse karo
        return parsed if isinstance(parsed, dict) else {}  # Sirf JSON objects allow karo

    def _require_user(self, request_id: str) -> Optional[Dict[str, Any]]:  # Bearer token verify kar ke AuthUser deta hai
        auth_header = self.headers.get("Authorization", "")  # Authorization header lo
        if not auth_header.startswith("Bearer "):  # Bearer prefix check
            self._send_error(401, "UNAUTHENTICATED", "Authentication lazmi hai.", request_id)  # 401 bhejo
            return None  # Reject
        token = auth_header[7:].strip()  # Raw token nikalo
        user = resolve_user_by_token(get_db(), token)  # SQLite sessions table se user verify karo
        if not user:  # Invalid ya expired token
            self._send_error(401, "SESSION_INVALID", "Session expire ya invalid hai.", request_id)  # 401 bhejo
            return None  # Reject
        return user  # Verified user return karo

    def do_GET(self) -> None:  # Saare GET endpoints handle karta hai
        req_id = str(uuid.uuid4())  # Unique request ID banao
        parsed = urlparse(self.path)  # URL path aur query params alag karo
        path = parsed.path  # Clean path string
        qs = parse_qs(parsed.query)  # Query dict
        if path in {"/health", "/api/v1/health"}:  # Health endpoint (secret-free)
            self._send_ok({  # Readiness details bhejo
                "status": "ok",  # Server zinda hai
                "service": "KHOJ-Python",  # Service label
                "pythonVersion": sys.version.split(" ")[0],  # Python version
                "agents": ["intake_agent", "evidence_agent", "consensus_agent", "planning_agent", "attachment_agent", "copilot_agent"],  # Available agents
                "providers": [create_provider("gemini").health_check(), create_provider("deepseek").health_check()],  # Provider health
                "modelCatalog": get_model_catalog(),  # Model catalog
                "sseClients": BROKER.connected_count(),  # Active SSE count
            }, req_id)  # Send OK
            return  # Done
        if path == "/api/v1/directory":  # Public emergency helpline directory
            city = (qs.get("city") or [""])[0]  # City filter
            category = (qs.get("category") or [""])[0]  # Category filter
            search = (qs.get("search") or [""])[0]  # Search query
            self._send_ok(filter_directory(city, category, search), req_id)  # Filtered list return karo
            return  # Done
        if path == "/api/v1/social/channels":  # Official social media channels list
            self._send_ok(OFFICIAL_SOCIAL_CHANNELS, req_id)  # Channels bhejo
            return  # Done
        if path == "/api/v1/cases":  # Protected cases list (staff only)
            user = self._require_user(req_id)  # Auth verify karo
            if not user:  # Unauthenticated
                return  # Already responded
            if user["role"] not in {"responder", "supervisor", "admin"}:  # RBAC check
                self._send_error(403, "FORBIDDEN", "Is endpoint ki ijazat nahi hai.", req_id)  # 403 bhejo
                return  # Stop
            rows = get_db().execute("SELECT id, case_reference, person_name, approximate_age, last_known_location_text, status, category, report_type, created_at FROM cases ORDER BY created_at DESC LIMIT 100").fetchall()  # Query cases
            self._send_ok([dict(r) for r in rows], req_id)  # List bhejo
            return  # Done
        self._send_error(404, "NOT_FOUND", "API endpoint nahi mila.", req_id)  # Unknown GET route

    def do_POST(self) -> None:  # Saare POST endpoints handle karta hai
        req_id = str(uuid.uuid4())  # Unique request ID
        path = urlparse(self.path).path  # Clean URL path
        try:  # JSON body safely parse karo
            body = self._read_json_body()  # Body dictionary
        except (ValueError, json.JSONDecodeError) as exc:  # Malformed JSON ya oversize payload
            self._send_error(400, "VALIDATION_ERROR", str(exc), req_id)  # 400 bhejo
            return  # Stop
        if path == "/api/v1/auth/login":  # User sign-in endpoint
            email = str(body.get("email", "")).strip().lower()  # Email normalize karo
            password = str(body.get("password", ""))  # Password string
            db = get_db()  # DB connection
            row = db.execute("SELECT id, email, password_hash, full_name, role, account_status FROM profiles WHERE email = ?", (email,)).fetchone()  # Profile fetch
            if not row or row["account_status"] != "active" or not verify_password(password, row["password_hash"]):  # Timing-safe check
                self._send_error(401, "INVALID_CREDENTIALS", "Email ya password ghalat hai.", req_id)  # Reject
                return  # Stop
            sess = create_session(db, str(row["id"]))  # DB-backed session banao
            self._send_ok({"token": sess["token"], "expiresAt": sess["expiresAt"], "user": {"id": row["id"], "email": row["email"], "fullName": row["full_name"], "role": row["role"]}}, req_id)  # Session wapas karo
            return  # Done
        if path == "/api/v1/public/reports/check-duplicates":  # Public duplicate checker
            db = get_db()  # DB lo
            rows = db.execute("SELECT id, case_reference, person_name, approximate_age, last_known_location_text, description, status, category, report_type, category_details_json, created_at FROM cases WHERE status IN ('submitted','under_review','active','awaiting_information') ORDER BY created_at DESC LIMIT 200").fetchall()  # Active cases
            candidates = [{"id": r["id"], "reference": r["case_reference"], "personName": r["person_name"], "approximateAge": r["approximate_age"], "locationText": r["last_known_location_text"], "description": r["description"], "status": r["status"], "category": r["category"], "reportType": r["report_type"], "categoryDetails": json.loads(r["category_details_json"] or "{}"), "createdAt": r["created_at"]} for r in rows]  # Format candidates
            matches = find_duplicate_matches(body, candidates)  # Python matching engine chalao
            self._send_ok({"hasPossibleMatch": len(matches) > 0, "count": len(matches), "matches": matches}, req_id)  # Matches return karo
            return  # Done
        if path.startswith("/api/v1/cases/") and path.endswith("/agent-runs"):  # Multi-agent pipeline endpoint
            user = self._require_user(req_id)  # Auth verify karo
            if not user:  # Unauthenticated
                return  # Stop
            case_id = path.split("/")[4]  # URL se caseId nikalo
            db = get_db()  # DB connection
            if user["role"] not in {"responder", "supervisor", "admin"} or not can_access_case(db, user, case_id):  # RBAC + case scope check
                self._send_error(403, "FORBIDDEN", "Is case par agent chalane ki ijazat nahi.", req_id)  # 403 bhejo
                return  # Stop
            result = run_agent_workflow(db, case_id, str(body.get("triggerType", "manual_reassessment")), user, req_id, body.get("provider"), body.get("model"), body.get("agentRouting"), bool(body.get("consensusMode", False)))  # Python orchestrator chalao
            status = 201 if result["status"] == "succeeded" else (503 if result.get("errorCode") == "PROVIDER_NOT_CONFIGURED" else 502)  # Proper HTTP status
            self._send_ok(result, req_id, status) if result["status"] == "succeeded" else self._send_error(status, str(result.get("errorCode", "AGENT_RUN_FAILED")), str(result.get("errorSummary", "Agent workflow failed.")), req_id)  # Envelope bhejo
            return  # Done
        if path.startswith("/api/v1/cases/") and path.endswith("/agent-ask"):  # Grounded Case Copilot endpoint
            user = self._require_user(req_id)  # Auth verify
            if not user:  # Unauthenticated
                return  # Stop
            case_id = path.split("/")[4]  # Case ID nikalo
            db = get_db()  # DB connection
            if user["role"] not in {"responder", "supervisor", "admin"} or not can_access_case(db, user, case_id):  # RBAC check
                self._send_error(403, "FORBIDDEN", "Unauthorized.", req_id)  # Deny
                return  # Stop
            try:  # Copilot invoke karo
                out = run_case_copilot(db, case_id, str(body.get("question", "")).strip(), user, req_id, body.get("history"), body.get("provider"), body.get("model"))  # Dedicated copilot agent
                self._send_ok(out, req_id)  # Return answer
            except ProviderError as exc:  # Provider failure
                self._send_error(503 if exc.code == "PROVIDER_NOT_CONFIGURED" else 502, exc.code, str(exc), req_id)  # Safe error
            return  # Done
        self._send_error(404, "NOT_FOUND", "API endpoint nahi mila.", req_id)  # Unknown POST route


def run_server() -> None:  # Standalone Python server ko start karta hai
    get_db()  # Startup par SQLite DB initialize karo
    server = ThreadingHTTPServer(("0.0.0.0", CONFIG.port), KhojPythonHandler)  # Multi-threaded server bind karo
    print(f"KHOJ Python server chal raha hai: http://localhost:{CONFIG.port}")  # Clean startup message
    server.serve_forever()  # Requests serve karna shuru karo


if __name__ == "__main__":  # Jab module directly chalaya jaye (`python3 -m python_backend.app`)
    run_server()  # Server start karo
