# Reusable FastAPI authentication, authorization, and DB lifecycle dependencies
from __future__ import annotations

import sqlite3
from typing import Any, Callable, Dict, Iterator, Optional

from fastapi import Depends, Request

from .auth import (
    can_access_case,
    can_access_referral,
    is_verified_partner,
    resolve_user_by_token,
    write_audit,
)
from .db import open_connection
from .envelopes import ApiError, request_id_from


def get_request_id(request: Request) -> str:
    return request_id_from(request)


def get_db_dep(request: Request) -> Iterator[sqlite3.Connection]:
    """Yield a safe SQLite connection (honors optional test override on app.state)."""
    override = getattr(request.app.state, "db_override", None)
    if override is not None:
        yield override
        return
    conn = open_connection(read_only=False)
    try:
        yield conn
    finally:
        conn.close()


def extract_bearer_token(request: Request) -> Optional[str]:
    header = request.headers.get("Authorization")
    if not header or not header.startswith("Bearer "):
        return None
    token = header[7:].strip()
    return token or None


def require_auth(
    request: Request,
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> Dict[str, Any]:
    token = extract_bearer_token(request)
    if not token:
        raise ApiError(
            status_code=401,
            code="UNAUTHENTICATED",
            message="Authentication is required to access this resource.",
        )
    user = resolve_user_by_token(conn, token)
    if not user:
        raise ApiError(
            status_code=401,
            code="SESSION_INVALID",
            message="Your session is invalid or has expired. Please sign in again.",
        )
    request.state.user = user
    return user


def require_roles(*allowed_roles: str) -> Callable[..., Dict[str, Any]]:
    allowed = frozenset(allowed_roles)

    def _dependency(
        request: Request,
        user: Dict[str, Any] = Depends(require_auth),
        conn: sqlite3.Connection = Depends(get_db_dep),
    ) -> Dict[str, Any]:
        if user.get("role") not in allowed:
            write_audit(
                conn,
                actor_id=user.get("id"),
                actor_label=str(user.get("fullName", "")),
                actor_role=str(user.get("role", "")),
                action=f"Denied access to {request.method} {request.url.path}",
                resource_type="endpoint",
                resource_id=request.url.path,
                outcome="denied",
                request_id=request_id_from(request),
            )
            raise ApiError(
                status_code=403,
                code="FORBIDDEN",
                message="You do not have permission to perform this action.",
            )
        return user

    return _dependency


def require_verified_partner(
    request: Request,
    user: Dict[str, Any] = Depends(require_roles("partner_user")),
    conn: sqlite3.Connection = Depends(get_db_dep),
) -> Dict[str, Any]:
    if not is_verified_partner(user):
        write_audit(
            conn,
            actor_id=user.get("id"),
            actor_label=str(user.get("fullName", "")),
            actor_role=str(user.get("role", "")),
            action="Blocked unverified partner organization access",
            resource_type="organization",
            resource_id=str(user.get("organizationId") or "none"),
            outcome="denied",
            request_id=request_id_from(request),
        )
        raise ApiError(
            status_code=403,
            code="PARTNER_UNVERIFIED",
            message="Your organization must be verified before accessing partner resources.",
        )
    return user


def assert_case_access(
    conn: sqlite3.Connection,
    user: Dict[str, Any],
    case_id: str,
    request_id: str,
) -> None:
    if not can_access_case(conn, user, case_id):
        write_audit(
            conn,
            actor_id=user.get("id"),
            actor_label=str(user.get("fullName", "")),
            actor_role=str(user.get("role", "")),
            action="Blocked unauthorized case access",
            resource_type="case",
            resource_id=case_id,
            outcome="denied",
            request_id=request_id,
        )
        raise ApiError(
            status_code=403,
            code="FORBIDDEN",
            message="You do not have permission to access this case.",
        )


def assert_referral_access(
    conn: sqlite3.Connection,
    user: Dict[str, Any],
    referral_id: str,
    request_id: str,
) -> None:
    if not can_access_referral(conn, user, referral_id):
        write_audit(
            conn,
            actor_id=user.get("id"),
            actor_label=str(user.get("fullName", "")),
            actor_role=str(user.get("role", "")),
            action="Blocked cross-organization referral access",
            resource_type="referral",
            resource_id=referral_id,
            outcome="denied",
            request_id=request_id,
        )
        raise ApiError(
            status_code=403,
            code="FORBIDDEN",
            message="You may only access referrals belonging to your own verified institution.",
        )
