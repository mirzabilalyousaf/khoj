import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getDb } from './db.ts';

export type UserRole = 'public_user' | 'responder' | 'supervisor' | 'admin' | 'partner_user';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  accountStatus: string;
  organizationId: string | null;
  organizationName: string | null;
  organizationStatus: string | null;
  isDemo: boolean;
}

export interface RequestWithAuth extends Request {
  requestId: string;
  user?: AuthUser;
}

// Scrypt password hashing with random salt
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(keyHex, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export function createSession(db: DatabaseSync, userId: string): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256(token);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(crypto.randomUUID(), userId, tokenHash, expiresAt, new Date().toISOString());
  return { token, expiresAt };
}

export function deleteSessionByToken(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function resolveUserByToken(db: DatabaseSync, token: string): AuthUser | null {
  const tokenHash = sha256(token);
  const row = db
    .prepare(
      `SELECT p.id, p.email, p.full_name, p.role, p.account_status, p.is_demo, s.expires_at
       FROM sessions s
       JOIN profiles p ON p.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        account_status: string;
        is_demo: number;
        expires_at: string;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  if (row.account_status !== 'active') return null;

  const org = db
    .prepare(
      `SELECT o.id, o.name, o.verification_status
       FROM organization_members m
       JOIN organizations o ON o.id = m.organization_id
       WHERE m.user_id = ? AND m.status = 'active'
       LIMIT 1`,
    )
    .get(row.id) as { id: string; name: string; verification_status: string } | undefined;

  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    accountStatus: row.account_status,
    organizationId: org?.id ?? null,
    organizationName: org?.name ?? null,
    organizationStatus: org?.verification_status ?? null,
    isDemo: Boolean(row.is_demo),
  };
}

// PRD Section 12 envelope helpers
export function sendOk(res: Response, data: unknown, status = 200): void {
  const req = res.req as RequestWithAuth;
  res.status(status).json({
    data,
    meta: { request_id: req.requestId || crypto.randomUUID() },
  });
}

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): void {
  const req = res.req as RequestWithAuth;
  res.status(status).json({
    error: { code, message, details },
    meta: { request_id: req.requestId || crypto.randomUUID() },
  });
}

export function attachRequestId(req: Request, res: Response, next: NextFunction): void {
  const r = req as RequestWithAuth;
  r.requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', r.requestId);
  next();
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    sendError(res, 401, 'UNAUTHENTICATED', 'Authentication is required to access this resource.');
    return;
  }
  const db = getDb();
  const user = resolveUserByToken(db, token);
  if (!user) {
    sendError(res, 401, 'SESSION_INVALID', 'Your session is invalid or has expired. Please sign in again.');
    return;
  }
  (req as RequestWithAuth).user = user;
  next();
}

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as RequestWithAuth).user;
    if (!user) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication is required.');
      return;
    }
    if (!roles.includes(user.role)) {
      writeAudit(getDb(), {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: `Denied access to ${req.method} ${req.path}`,
        resourceType: 'endpoint',
        resourceId: req.path,
        outcome: 'denied',
        requestId: (req as RequestWithAuth).requestId,
      });
      sendError(res, 403, 'FORBIDDEN', 'You do not have permission to perform this action.');
      return;
    }
    next();
  };
}

// Resource-level case authorization check (deny by default)
export function canAccessCase(
  db: DatabaseSync,
  user: AuthUser,
  caseId: string,
): boolean {
  if (user.role === 'supervisor' || user.role === 'admin') return true;
  if (user.role === 'responder') {
    const row = db
      .prepare('SELECT assigned_responder_id, status FROM cases WHERE id = ?')
      .get(caseId) as { assigned_responder_id: string | null; status: string } | undefined;
    if (!row) return false;
    return row.assigned_responder_id === user.id || row.status === 'submitted' || row.status === 'under_review';
  }
  return false;
}

export function writeAudit(
  db: DatabaseSync,
  entry: {
    actorId: string | null;
    actorLabel: string;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId: string;
    outcome: 'allowed' | 'denied' | 'updated' | 'failed';
    requestId: string;
    metadata?: Record<string, unknown>;
  },
): void {
  try {
    db.prepare(
      `INSERT INTO audit_logs
        (id, actor_id, actor_label, actor_role, action, resource_type, resource_id, outcome, request_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      crypto.randomUUID(),
      entry.actorId,
      entry.actorLabel,
      entry.actorRole,
      entry.action,
      entry.resourceType,
      entry.resourceId,
      entry.outcome,
      entry.requestId,
      JSON.stringify(entry.metadata || {}),
      new Date().toISOString(),
    );
  } catch {
    // Do not break caller if audit write fails unexpectedly
  }
}

export function addCaseEvent(
  db: DatabaseSync,
  event: {
    caseId: string;
    actorId: string | null;
    actorLabel: string;
    eventType: string;
    summary: string;
    relatedResourceType?: string;
    relatedResourceId?: string;
  },
): void {
  db.prepare(
    `INSERT INTO case_events
      (id, case_id, actor_id, actor_label, event_type, summary, related_resource_type, related_resource_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    crypto.randomUUID(),
    event.caseId,
    event.actorId,
    event.actorLabel,
    event.eventType,
    event.summary,
    event.relatedResourceType ?? null,
    event.relatedResourceId ?? null,
    new Date().toISOString(),
  );
}

export function createNotificationsForRoles(
  db: DatabaseSync,
  params: {
    roles: UserRole[];
    type: string;
    title: string;
    message: string;
    resourceType?: string;
    resourceId?: string;
    excludeUserId?: string;
  },
): void {
  if (!params.roles.length) return;
  try {
    const placeholders = params.roles.map(() => '?').join(',');
    const recipients = db
      .prepare(
        `SELECT id FROM profiles WHERE account_status = 'active' AND role IN (${placeholders})`,
      )
      .all(...params.roles) as { id: string }[];
    const stmt = db.prepare(
      `INSERT INTO notifications (id, recipient_id, type, title, message, resource_type, resource_id, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    );
    const ts = new Date().toISOString();
    for (const r of recipients) {
      if (params.excludeUserId && r.id === params.excludeUserId) continue;
      stmt.run(
        crypto.randomUUID(),
        r.id,
        params.type,
        params.title.slice(0, 140),
        params.message.slice(0, 500),
        params.resourceType ?? null,
        params.resourceId ?? null,
        ts,
      );
    }
  } catch {
    // Non-blocking notification fanout
  }
}

// Simple fixed-window in-memory rate limiter for public & auth routes
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function createRateLimiter(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.path}:${req.ip || 'local'}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      sendError(res, 429, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.');
      return;
    }
    next();
  };
}
