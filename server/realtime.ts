import type { Response } from 'express';

export interface RealtimeClient {
  id: string;
  userId: string;
  role: string;
  organizationId: string | null;
  res: Response;
}

export interface RealtimeEvent {
  type: 'case_updated' | 'evidence_updated' | 'task_updated' | 'referral_updated' | 'approval_updated' | 'agent_run_updated' | 'notification' | 'report_received';
  caseId?: string;
  organizationId?: string | null;
  recipientId?: string | null;
  roles?: string[];
  payload: Record<string, unknown>;
}

const clients = new Map<string, RealtimeClient>();

export function addRealtimeClient(client: RealtimeClient): void {
  clients.set(client.id, client);
}

export function removeRealtimeClient(id: string): void {
  clients.delete(id);
}

export function publishRealtimeEvent(event: RealtimeEvent): void {
  const frame = `event: ${event.type}\ndata: ${JSON.stringify({
    ...event.payload,
    caseId: event.caseId ?? null,
    timestamp: new Date().toISOString(),
  })}\n\n`;

  for (const client of clients.values()) {
    // Permission-filtered broadcast
    if (event.recipientId && client.userId !== event.recipientId) continue;
    if (event.roles && !event.roles.includes(client.role)) {
      if (event.organizationId && client.role === 'partner_user' && client.organizationId === event.organizationId) {
        // allowed own-org partner update
      } else {
        continue;
      }
    }
    if (client.role === 'public_user' && event.recipientId !== client.userId) continue;
    if (client.role === 'partner_user' && (!event.organizationId || client.organizationId !== event.organizationId)) {
      continue;
    }

    try {
      client.res.write(frame);
    } catch {
      clients.delete(client.id);
    }
  }
}

export function getConnectedClientCount(): number {
  return clients.size;
}
