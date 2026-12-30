# Thread-safe permission-filtered SSE broker for FastAPI StreamingResponse
from __future__ import annotations

import asyncio
import json
import queue
import threading
from dataclasses import dataclass
from typing import Any, AsyncIterator, Dict, List, Optional

from .db import utc_now


@dataclass
class RealtimeClient:
    client_id: str
    user_id: str
    role: str
    organization_id: Optional[str]
    event_queue: "queue.Queue[str]"


class RealtimeBroker:
    """In-memory SSE broker enforcing role, recipient, and partner-org isolation."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._clients: Dict[str, RealtimeClient] = {}

    def add_client(self, client: RealtimeClient) -> None:
        with self._lock:
            self._clients[client.client_id] = client

    def remove_client(self, client_id: str) -> None:
        with self._lock:
            self._clients.pop(client_id, None)

    def connected_count(self) -> int:
        with self._lock:
            return len(self._clients)

    def publish(
        self,
        event_type: str,
        payload: Dict[str, Any],
        case_id: Optional[str] = None,
        organization_id: Optional[str] = None,
        recipient_id: Optional[str] = None,
        roles: Optional[List[str]] = None,
    ) -> int:
        # Permission filter har connected user par lagta hai taake unauthorized users ko
        # kisi doosre case ya organization ka SSE event kabhi na pohanche.
        body = {**payload, "caseId": case_id, "timestamp": utc_now()}
        frame = f"event: {event_type}\ndata: {json.dumps(body)}\n\n"
        delivered = 0
        with self._lock:
            for client in list(self._clients.values()):
                if recipient_id and client.user_id != recipient_id:
                    continue
                if roles and client.role not in roles:
                    if not (
                        organization_id
                        and client.role == "partner_user"
                        and client.organization_id == organization_id
                    ):
                        continue
                if client.role == "public_user" and recipient_id != client.user_id:
                    continue
                if client.role == "partner_user" and (
                    not organization_id or client.organization_id != organization_id
                ):
                    continue
                try:
                    client.event_queue.put_nowait(frame)
                    delivered += 1
                except queue.Full:
                    # Drop slowest client frame instead of blocking other users
                    continue
        return delivered

    async def stream_client(
        self,
        client: RealtimeClient,
        *,
        heartbeat_seconds: float = 25.0,
        max_events: Optional[int] = None,
    ) -> AsyncIterator[str]:
        """Yield SSE frames with heartbeats and guarantee cleanup on disconnect."""
        self.add_client(client)
        emitted = 0
        try:
            yield f"event: connected\ndata: {json.dumps({'ok': True, 'role': client.role})}\n\n"
            emitted += 1
            while max_events is None or emitted < max_events:
                try:
                    frame = await asyncio.to_thread(client.event_queue.get, True, heartbeat_seconds)
                    yield frame
                except queue.Empty:
                    yield ": ping\n\n"
                emitted += 1
        finally:
            # Browser tab band hone ya stream rukne par client list se clean removal
            self.remove_client(client.client_id)


BROKER = RealtimeBroker()
