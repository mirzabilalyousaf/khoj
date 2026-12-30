# Reusable API response envelopes, structured errors, and exception handlers
from __future__ import annotations

import uuid
from typing import Any, Dict, Optional

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class ApiError(Exception):
    """Domain error mapped cleanly to the standard Phase 1 JSON error envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: Optional[Any] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


def request_id_from(request: Request) -> str:
    return getattr(request.state, "request_id", None) or str(uuid.uuid4())


def ok_envelope(data: Any, request_id: str) -> Dict[str, Any]:
    return {
        "data": data,
        "meta": {"request_id": request_id},
    }


def error_envelope(
    code: str,
    message: str,
    request_id: str,
    details: Optional[Any] = None,
) -> Dict[str, Any]:
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details,
        },
        "meta": {"request_id": request_id},
    }


def ok_response(data: Any, request: Request, status_code: int = 200) -> JSONResponse:
    req_id = request_id_from(request)
    return JSONResponse(
        status_code=status_code,
        content=ok_envelope(data, req_id),
        headers={"X-Request-Id": req_id},
    )


def error_response(
    status_code: int,
    code: str,
    message: str,
    request: Request,
    details: Optional[Any] = None,
) -> JSONResponse:
    req_id = request_id_from(request)
    return JSONResponse(
        status_code=status_code,
        content=error_envelope(code, message, req_id, details),
        headers={"X-Request-Id": req_id},
    )


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error_handler(request: Request, exc: ApiError) -> JSONResponse:
        return error_response(exc.status_code, exc.code, exc.message, request, exc.details)

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict) and "code" in exc.detail and "message" in exc.detail:
            code = str(exc.detail["code"])
            message = str(exc.detail["message"])
            details = exc.detail.get("details")
        else:
            code = f"HTTP_{exc.status_code}"
            message = str(exc.detail) if exc.detail else "Request failed."
            details = None
        return error_response(exc.status_code, code, message, request, details)

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return error_response(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Request validation failed.",
            request=request,
            details=exc.errors(),
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, _exc: Exception) -> JSONResponse:
        return error_response(
            status_code=500,
            code="INTERNAL_ERROR",
            message="An unexpected server error occurred.",
            request=request,
            details=None,
        )
