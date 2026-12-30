# Authoritative Python authentication, sessions, RBAC, two-person approval & audit module
# Compatible with server/auth.ts (scrypt format, SHA-256 session tokens, roles, audit semantics)
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from .config import CONFIG
from .db import utc_now, with_transaction

VALID_ROLES = frozenset({"public_user", "responder", "supervisor", "admin", "partner_user"})
SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 64
SCRYPT_MAXMEM = 64 * 1024 * 1024

SENSITIVE_KEY_PATTERN = re.compile(
    r"(password|passwd|secret|token|api[_-]?key|authorization|cookie|cnic|salt|session)",
    re.IGNORECASE,
)
BEARER_PATTERN = re.compile(r"Bearer\s+[A-Za-z0-9._\-+/=]+", re.IGNORECASE)
API_KEY_PATTERN = re.compile(r"\b(AIza[0-9A-Za-z_\-]{16,}|sk-[0-9A-Za-z_\-]{16,})\b")
REDACTED_VALUE = "[REDACTED]"


def hash_password(password: str) -> str:
    """Hash password with Node crypto.scrypt-compatible parameters and ${salt}:${hex} format."""
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
        maxmem=SCRYPT_MAXMEM,
    )
    return f"{salt}:{derived.hex()}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    """Verify password in constant time against Node or Python scrypt ${salt}:${hex} hash."""
    if not stored_hash or ":" not in stored_hash:
        return False
    parts = stored_hash.split(":")
    if len(parts) != 2:
        return False
    salt, key_hex = parts
    if not salt or not key_hex:
        return False
    try:
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt.encode("utf-8"),
            n=SCRYPT_N,
            r=SCRYPT_R,
            p=SCRYPT_P,
            dklen=SCRYPT_DKLEN,
            maxmem=SCRYPT_MAXMEM,
        )
        stored = bytes.fromhex(key_hex)
        if len(derived) != len(stored):
            return False
        return hmac.compare_digest(derived, stored)
    except (ValueError, TypeError):
        return False


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def safe_equal_hex(a: str, b: str) -> bool:
    try:
        ba = bytes.fromhex(a)
        bb = bytes.fromhex(b)
        return len(ba) == len(bb) and hmac.compare_digest(ba, bb)
    except (ValueError, TypeError):
        return False


def _redact_string(value: str) -> str:
    masked = BEARER_PATTERN.sub("Bearer [REDACTED]", value)
    masked = API_KEY_PATTERN.sub(REDACTED_VALUE, masked)
    return masked


def redact_sensitive_data(value: Any, _depth: int = 0) -> Any:
    """Recursively redact sensitive keys and token/key strings before audit persistence."""
    if _depth > 8:
        return "[TRUNCATED]"
    if isinstance(value, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in value.items():
            key_str = str(k)
            if SENSITIVE_KEY_PATTERN.search(key_str):
                cleaned[key_str] = REDACTED_VALUE
            else:
                cleaned[key_str] = redact_sensitive_data(v, _depth + 1)
        return cleaned
    if isinstance(value, list):
        return [redact_sensitive_data(item, _depth + 1) for item in value[:50]]
    if isinstance(value, str):
        return _redact_string(value)
    return value


def _lookup_active_org(conn: sqlite3.Connection, user_id: str) -> Optional[sqlite3.Row]:
    return conn.execute(
        """SELECT o.id, o.name, o.verification_status
           FROM organization_members m
           JOIN organizations o ON o.id = m.organization_id
           WHERE m.user_id = ? AND m.status = 'active'
           LIMIT 1""",
        (user_id,),
    ).fetchone()


def create_session(
    conn: sqlite3.Connection,
    user_id: str,
    *,
    ttl_hours: Optional[int] = None,
) -> Dict[str, str]:
    """Create a DB-backed bearer session storing only SHA-256(token)."""
    token = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode("ascii")
    token_hash = sha256(token)
    hours = int(ttl_hours if ttl_hours is not None else CONFIG.session_ttl_hours)
    expires_at = (
        (datetime.now(timezone.utc) + timedelta(hours=hours))
        .isoformat()
        .replace("+00:00", "Z")
    )
    conn.execute(
        "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
        (str(uuid.uuid4()), user_id, token_hash, expires_at, utc_now()),
    )
    if not conn.in_transaction:
        conn.commit()
    return {"token": token, "expiresAt": expires_at}


def delete_session_by_token(conn: sqlite3.Connection, token: str) -> None:
    conn.execute("DELETE FROM sessions WHERE token_hash = ?", (sha256(token),))
    if not conn.in_transaction:
        conn.commit()


def resolve_user_by_token(conn: sqlite3.Connection, token: str) -> Optional[Dict[str, Any]]:
    if not token or not token.strip():
        return None
    token_hash = sha256(token.strip())
    row = conn.execute(
        """SELECT p.id, p.email, p.full_name, p.role, p.account_status, p.is_demo, s.expires_at
           FROM sessions s
           JOIN profiles p ON p.id = s.user_id
           WHERE s.token_hash = ?""",
        (token_hash,),
    ).fetchone()
    if not row:
        return None
    try:
        exp = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
    except ValueError:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
        if not conn.in_transaction:
            conn.commit()
        return None
    if exp <= datetime.now(timezone.utc):
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
        if not conn.in_transaction:
            conn.commit()
        return None
    if row["account_status"] != "active":
        return None
    org = _lookup_active_org(conn, str(row["id"]))
    return {
        "id": str(row["id"]),
        "email": str(row["email"]),
        "fullName": str(row["full_name"]),
        "role": str(row["role"]),
        "accountStatus": str(row["account_status"]),
        "organizationId": str(org["id"]) if org else None,
        "organizationName": str(org["name"]) if org else None,
        "organizationStatus": str(org["verification_status"]) if org else None,
        "isDemo": bool(row["is_demo"]),
    }


def needs_bootstrap(conn: sqlite3.Connection) -> bool:
    row = conn.execute("SELECT COUNT(*) FROM profiles WHERE role = 'admin'").fetchone()
    return bool(row and int(row[0]) == 0)


def register_user(
    conn: sqlite3.Connection,
    *,
    full_name: str,
    email: str,
    password: str,
    request_id: str = "system",
) -> Dict[str, Any]:
    """Register user atomically; first registered account becomes admin (exact Node parity)."""
    clean_email = email.strip().lower()
    clean_name = full_name.strip()
    if len(clean_name) < 2 or not clean_email or "@" not in clean_email or len(password) < 8:
        raise ValueError("Name, valid email, and password (min 8 chars) are required.")

    password_hash = hash_password(password)
    user_id = str(uuid.uuid4())
    ts = utc_now()

    with with_transaction(conn):
        existing = conn.execute(
            "SELECT id FROM profiles WHERE lower(email) = lower(?)", (clean_email,)
        ).fetchone()
        if existing:
            raise FileExistsError("An account with this email already exists.")
        admin_count = int(
            conn.execute("SELECT COUNT(*) FROM profiles WHERE role = 'admin'").fetchone()[0]
        )
        assigned_role = "admin" if admin_count == 0 else "public_user"
        conn.execute(
            """INSERT INTO profiles
               (id, email, password_hash, full_name, role, account_status, is_demo, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?)""",
            (user_id, clean_email, password_hash, clean_name, assigned_role, ts, ts),
        )
        session = create_session(conn, user_id)

    write_audit(
        conn,
        actor_id=user_id,
        actor_label=clean_name,
        actor_role=assigned_role,
        action="Bootstrapped initial admin account" if assigned_role == "admin" else "Registered public account",
        resource_type="profile",
        resource_id=user_id,
        outcome="allowed",
        request_id=request_id,
    )
    return {
        "token": session["token"],
        "expiresAt": session["expiresAt"],
        "user": {
            "id": user_id,
            "email": clean_email,
            "fullName": clean_name,
            "role": assigned_role,
            "accountStatus": "active",
            "organizationId": None,
            "organizationName": None,
            "organizationStatus": None,
            "isDemo": False,
        },
    }


def authenticate_user(
    conn: sqlite3.Connection,
    *,
    email: str,
    password: str,
    request_id: str = "system",
) -> Optional[Dict[str, Any]]:
    row = conn.execute(
        """SELECT id, email, password_hash, full_name, role, account_status, is_demo
           FROM profiles WHERE lower(email) = lower(?)""",
        (email.strip(),),
    ).fetchone()
    if not row or row["account_status"] != "active" or not verify_password(password, row["password_hash"]):
        return None
    session = create_session(conn, str(row["id"]))
    org = _lookup_active_org(conn, str(row["id"]))
    write_audit(
        conn,
        actor_id=str(row["id"]),
        actor_label=str(row["full_name"]),
        actor_role=str(row["role"]),
        action="Signed in",
        resource_type="session",
        resource_id=str(row["id"]),
        outcome="allowed",
        request_id=request_id,
    )
    return {
        "token": session["token"],
        "expiresAt": session["expiresAt"],
        "user": {
            "id": str(row["id"]),
            "email": str(row["email"]),
            "fullName": str(row["full_name"]),
            "role": str(row["role"]),
            "accountStatus": str(row["account_status"]),
            "organizationId": str(org["id"]) if org else None,
            "organizationName": str(org["name"]) if org else None,
            "organizationStatus": str(org["verification_status"]) if org else None,
            "isDemo": bool(row["is_demo"]),
        },
    }


def can_access_case(conn: sqlite3.Connection, user: Dict[str, Any], case_id: str) -> bool:
    """Resource-level deny-by-default case access check (exact server/auth.ts parity)."""
    role = user.get("role")
    if role in {"supervisor", "admin"}:
        return True
    if role == "responder":
        row = conn.execute(
            "SELECT assigned_responder_id, status FROM cases WHERE id = ?", (case_id,)
        ).fetchone()
        if not row:
            return False
        return row[0] == user.get("id") or row[1] in {"submitted", "under_review"}
    return False


def is_verified_partner(user: Dict[str, Any]) -> bool:
    return (
        user.get("role") == "partner_user"
        and bool(user.get("organizationId"))
        and user.get("organizationStatus") == "verified"
    )


def can_access_referral(conn: sqlite3.Connection, user: Dict[str, Any], referral_id: str) -> bool:
    """Deny-by-default referral access enforcing partner org isolation."""
    role = user.get("role")
    row = conn.execute(
        "SELECT id, organization_id FROM referrals WHERE id = ?", (referral_id,)
    ).fetchone()
    if not row:
        return False
    if role in {"responder", "supervisor", "admin"}:
        return True
    if role == "partner_user":
        return bool(user.get("organizationId")) and str(row["organization_id"]) == str(
            user.get("organizationId")
        )
    return False


def record_approval_decision(
    conn: sqlite3.Connection,
    *,
    approval_id: str,
    user: Dict[str, Any],
    decision: str,
    reason: str,
    request_id: str,
) -> Dict[str, Any]:
    """Enforce two-person separation of duties atomically (exact server/api.ts parity)."""
    if user.get("role") not in {"supervisor", "admin"}:
        return {
            "ok": False,
            "status_code": 403,
            "code": "FORBIDDEN",
            "message": "Only supervisors or admins may record approval decisions.",
        }
    if decision not in {"approved", "rejected", "changes_requested"}:
        return {
            "ok": False,
            "status_code": 400,
            "code": "VALIDATION_ERROR",
            "message": "Invalid approval decision.",
        }
    clean_reason = reason.strip()
    if len(clean_reason) < 3:
        return {
            "ok": False,
            "status_code": 400,
            "code": "VALIDATION_ERROR",
            "message": "Rationale (min 3 characters) is required.",
        }

    with with_transaction(conn):
        app = conn.execute(
            "SELECT * FROM approval_requests WHERE id = ?", (approval_id,)
        ).fetchone()
        if not app:
            return {
                "ok": False,
                "status_code": 404,
                "code": "NOT_FOUND",
                "message": "Approval request not found.",
            }
        if app["status"] != "pending":
            return {
                "ok": False,
                "status_code": 409,
                "code": "ALREADY_DECIDED",
                "message": f"This request is already {app['status']} and cannot be altered.",
            }
        if str(app["requested_by"]) == str(user["id"]):
            audit_payload = (
                "Blocked self-approval attempt",
                "approval_request",
                str(app["id"]),
                "denied",
            )
            result: Dict[str, Any] = {
                "ok": False,
                "status_code": 403,
                "code": "SELF_APPROVAL_BLOCKED",
                "message": "Separation of duties violation: the requester cannot approve their own request.",
            }
        else:
            existing_dec = conn.execute(
                "SELECT id FROM approval_decisions WHERE approval_request_id = ? AND approver_id = ?",
                (app["id"], user["id"]),
            ).fetchone()
            if existing_dec:
                audit_payload = (
                    "Blocked duplicate approver attempt (two-person rule)",
                    "approval_request",
                    str(app["id"]),
                    "denied",
                )
                result = {
                    "ok": False,
                    "status_code": 409,
                    "code": "DUPLICATE_APPROVER",
                    "message": "Two-person approval requires a second distinct supervisor. You have already recorded a decision on this request.",
                }
            else:
                ts = utc_now()
                conn.execute(
                    """INSERT INTO approval_decisions (id, approval_request_id, approver_id, decision, reason, decided_at)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (str(uuid.uuid4()), app["id"], user["id"], decision, clean_reason, ts),
                )
                approved_count = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM approval_decisions WHERE approval_request_id = ? AND decision = 'approved'",
                        (app["id"],),
                    ).fetchone()[0]
                )
                req_approvals = int(app["required_approvals"])
                if decision == "rejected":
                    next_status = "rejected"
                elif decision == "changes_requested":
                    next_status = "changes_requested"
                elif approved_count >= req_approvals:
                    next_status = "approved"
                else:
                    next_status = "pending"

                conn.execute(
                    "UPDATE approval_requests SET status = ?, updated_at = ? WHERE id = ?",
                    (next_status, ts, app["id"]),
                )
                audit_payload = (
                    f"Recorded approval decision ({decision}, {approved_count}/{req_approvals})",
                    "approval_request",
                    str(app["id"]),
                    "allowed",
                )
                result = {
                    "ok": True,
                    "data": {
                        "id": str(app["id"]),
                        "status": next_status,
                        "approvedCount": approved_count,
                        "requiredApprovals": req_approvals,
                        "caseId": app["case_id"],
                    },
                }

    write_audit(
        conn,
        actor_id=str(user["id"]),
        actor_label=str(user["fullName"]),
        actor_role=str(user["role"]),
        action=audit_payload[0],
        resource_type=audit_payload[1],
        resource_id=audit_payload[2],
        outcome=audit_payload[3],
        request_id=request_id,
    )
    return result


def write_audit(
    conn: sqlite3.Connection,
    actor_id: Optional[str],
    actor_label: str,
    actor_role: str,
    action: str,
    resource_type: str,
    resource_id: str,
    outcome: str,
    request_id: str,
    metadata: Optional[Dict[str, Any]] = None,
) -> None:
    """Persist redacted audit log entry without breaking callers on unexpected DB failure."""
    try:
        safe_action = _redact_string(action)
        safe_metadata = redact_sensitive_data(metadata or {})
        conn.execute(
            """INSERT INTO audit_logs
               (id, actor_id, actor_label, actor_role, action, resource_type, resource_id, outcome, request_id, metadata_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                str(uuid.uuid4()),
                actor_id,
                actor_label,
                actor_role,
                safe_action,
                resource_type,
                resource_id,
                outcome,
                request_id,
                json.dumps(safe_metadata),
                utc_now(),
            ),
        )
        if not conn.in_transaction:
            conn.commit()
    except sqlite3.Error:
        pass


def add_case_event(
    conn: sqlite3.Connection,
    case_id: str,
    actor_id: Optional[str],
    actor_label: str,
    event_type: str,
    summary: str,
    related_resource_type: Optional[str] = None,
    related_resource_id: Optional[str] = None,
) -> None:
    conn.execute(
        """INSERT INTO case_events
           (id, case_id, actor_id, actor_label, event_type, summary, related_resource_type, related_resource_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            str(uuid.uuid4()),
            case_id,
            actor_id,
            actor_label,
            event_type,
            summary,
            related_resource_type,
            related_resource_id,
            utc_now(),
        ),
    )
    if not conn.in_transaction:
        conn.commit()


def create_notifications_for_roles(
    conn: sqlite3.Connection,
    roles: List[str],
    notif_type: str,
    title: str,
    message: str,
    resource_type: Optional[str] = None,
    resource_id: Optional[str] = None,
    exclude_user_id: Optional[str] = None,
) -> None:
    if not roles:
        return
    placeholders = ",".join("?" for _ in roles)
    rows = conn.execute(
        f"SELECT id FROM profiles WHERE account_status = 'active' AND role IN ({placeholders})",
        tuple(roles),
    ).fetchall()
    ts = utc_now()
    for row in rows:
        if exclude_user_id and row[0] == exclude_user_id:
            continue
        conn.execute(
            """INSERT INTO notifications
               (id, recipient_id, type, title, message, resource_type, resource_id, read_at, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)""",
            (str(uuid.uuid4()), row[0], notif_type, title[:140], message[:500], resource_type, resource_id, ts),
        )
    if not conn.in_transaction:
        conn.commit()


class FixedWindowRateLimiter:
    """Thread-safe bounded in-memory fixed-window limiter (single-process only)."""

    def __init__(self, max_requests: int, window_seconds: float, max_keys: int = 10000) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._lock = threading.Lock()
        self._buckets: Dict[str, Tuple[int, float]] = {}

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            if len(self._buckets) >= self.max_keys:
                expired = [k for k, (_, reset_at) in self._buckets.items() if reset_at <= now]
                for k in expired:
                    self._buckets.pop(k, None)
                if len(self._buckets) >= self.max_keys:
                    oldest_key = next(iter(self._buckets))
                    self._buckets.pop(oldest_key, None)

            count, reset_at = self._buckets.get(key, (0, 0.0))
            if reset_at <= now:
                self._buckets[key] = (1, now + self.window_seconds)
                return True
            count += 1
            self._buckets[key] = (count, reset_at)
            return count <= self.max_requests
