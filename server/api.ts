import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import { CONFIG } from './config.ts';
import { getDb, withTransaction } from './db.ts';
import {
  addCaseEvent,
  canAccessCase,
  createNotificationsForRoles,
  createRateLimiter,
  createSession,
  deleteSessionByToken,
  extractBearerToken,
  hashPassword,
  requireAuth,
  requireRoles,
  safeEqualHex,
  sendError,
  sendOk,
  sha256,
  verifyPassword,
  writeAudit,
  type RequestWithAuth,
} from './auth.ts';
import {
  CASE_TRANSITIONS,
  EVIDENCE_TRANSITIONS,
  REFERRAL_TRANSITIONS,
  TASK_TRANSITIONS,
} from './agents/schemas.ts';
import { createProvider, getModelCatalog, ProviderError } from './agents/providers.ts';
import {
  runAgentWorkflow,
  runAttachmentAnalysis,
  runCaseCopilot,
  type AgentRoutingConfig,
  type AgentTrigger,
} from './agents/orchestrator.ts';
import {
  addRealtimeClient,
  getConnectedClientCount,
  publishRealtimeEvent,
  removeRealtimeClient,
} from './realtime.ts';
import {
  normalizePhoneNumber,
  parseContactMethods,
  resolveAuthorizedContactOptions,
} from './contact.ts';
import { OFFICIAL_EMERGENCY_CENTERS, type EmergencyCenterRecord } from './directory.ts';
import {
  findDuplicateMatches,
  scoreVisualCueMatches,
  type DuplicateCandidate,
} from './duplicates.ts';
import {
  callPythonAgents,
  callPythonService,
  getPythonEngineStatus,
} from './pythonBridge.ts';
import {
  OFFICIAL_SOCIAL_CHANNELS,
  buildAnnouncementTemplate,
  evaluateAnnouncementPrivacyChecks,
  isMinorAge,
  isRestrictedCategoryForPublicPost,
  sanitizePublicAnnouncementText,
} from './social.ts';

fs.mkdirSync(CONFIG.privateStorageDir, { recursive: true });

// Audio transcription and TTS require v1beta (module-scope singleton)
const audioAi = CONFIG.ai.gemini.apiKey
  ? new GoogleGenAI({
      apiKey: CONFIG.ai.gemini.apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CONFIG.maxUploadBytes, files: 1 },
});

function detectSafeMime(buffer: Buffer, declaredMime: string): string | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 4 && buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
    return 'application/pdf';
  }
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (declaredMime === 'text/plain' && !buffer.includes(0x00)) {
    return 'text/plain';
  }
  return null;
}

function saveSubjectPhotoFromBase64(
  rawDataUrl: string | undefined,
  declaredMime: string | undefined,
): { storageName: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null {
  if (!rawDataUrl) return null;
  const clean = rawDataUrl.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
  if (clean.length < 40) return null;
  const buf = Buffer.from(clean, 'base64');
  if (buf.length === 0 || buf.length > 4 * 1024 * 1024) {
    throw new Error('Photo must be smaller than 4 MB.');
  }
  const safeMime = detectSafeMime(buf, declaredMime || 'image/jpeg');
  if (safeMime !== 'image/jpeg' && safeMime !== 'image/png' && safeMime !== 'image/webp') {
    throw new Error('Only valid JPG, PNG, or WebP images are supported.');
  }
  const ext = safeMime === 'image/png' ? 'png' : safeMime === 'image/webp' ? 'webp' : 'jpg';
  const storageName = `subject-${crypto.randomUUID()}.${ext}`;
  const fullPath = path.resolve(CONFIG.privateStorageDir, storageName);
  if (!fullPath.startsWith(CONFIG.privateStorageDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  fs.writeFileSync(fullPath, buf);
  return { storageName, mimeType: safeMime };
}

function resolveStoredPhotoFile(photoPath: string | null | undefined): string | null {
  if (!photoPath) return null;
  const resolved = path.resolve(CONFIG.privateStorageDir, path.basename(photoPath));
  if (!resolved.startsWith(CONFIG.privateStorageDir + path.sep)) return null;
  return fs.existsSync(resolved) ? resolved : null;
}

function savePrivateAttachment(
  file: Express.Multer.File,
  meta: {
    caseId?: string | null;
    evidenceId?: string | null;
    reportId?: string | null;
    referralId?: string | null;
    uploadedBy?: string | null;
  },
): { id: string; original_filename: string; mime_type: string; size_bytes: number } | null {
  const verifiedMime = detectSafeMime(file.buffer, file.mimetype);
  if (!verifiedMime || !CONFIG.allowedUploadMimes.has(verifiedMime)) {
    return null;
  }
  const ext =
    verifiedMime === 'image/png'
      ? '.png'
      : verifiedMime === 'image/jpeg'
        ? '.jpg'
        : verifiedMime === 'application/pdf'
          ? '.pdf'
          : '.txt';
  const storedName = `${crypto.randomUUID()}${ext}`;
  const resolved = path.resolve(CONFIG.privateStorageDir, storedName);
  if (!resolved.startsWith(CONFIG.privateStorageDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  fs.writeFileSync(resolved, file.buffer, { mode: 0o600 });

  const id = crypto.randomUUID();
  const safeName = path.basename(file.originalname || `upload${ext}`).slice(0, 120);
  getDb()
    .prepare(
      `INSERT INTO attachments (id, case_id, evidence_id, report_id, referral_id, storage_path, original_filename, mime_type, size_bytes, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      meta.caseId ?? null,
      meta.evidenceId ?? null,
      meta.reportId ?? null,
      meta.referralId ?? null,
      storedName,
      safeName,
      verifiedMime,
      file.buffer.length,
      meta.uploadedBy ?? null,
      new Date().toISOString(),
    );

  return { id, original_filename: safeName, mime_type: verifiedMime, size_bytes: file.buffer.length };
}

function nowIso() {
  return new Date().toISOString();
}

const CASE_CATEGORY_ENUM = z.enum([
  'missing_person',
  'missing_child',
  'missing_elderly',
  'missing_vehicle',
  'missing_belongings',
  'missing_documents',
]);

const REPORT_TYPE_ENUM = z.enum(['missing', 'found']);

const CATEGORY_DETAILS_SCHEMA = z
  .object({
    // Person fields
    gender: z.string().trim().max(40).optional(),
    heightBuild: z.string().trim().max(80).optional(),
    clothingLastWorn: z.string().trim().max(240).optional(),
    footwear: z.string().trim().max(120).optional(),
    medicalCondition: z.string().trim().max(240).optional(),
    schoolOrWorkplace: z.string().trim().max(160).optional(),
    homeCity: z.string().trim().max(120).optional(),
    languagesSpoken: z.string().trim().max(120).optional(),
    companionDetails: z.string().trim().max(200).optional(),
    // Vehicle fields
    vehicleType: z.string().trim().max(60).optional(),
    plateNumber: z.string().trim().max(40).optional(),
    makeModel: z.string().trim().max(120).optional(),
    registrationCity: z.string().trim().max(80).optional(),
    modelYear: z.string().trim().max(20).optional(),
    trackerOrInsuranceStatus: z.string().trim().max(120).optional(),
    vehicleCondition: z.string().trim().max(240).optional(),
    directionHeading: z.string().trim().max(160).optional(),
    chassisNumber: z.string().trim().max(60).optional(),
    engineNumber: z.string().trim().max(60).optional(),
    firReference: z.string().trim().max(120).optional(),
    // Belongings fields
    itemType: z.string().trim().max(60).optional(),
    brandModel: z.string().trim().max(120).optional(),
    estimatedValue: z.string().trim().max(80).optional(),
    serialOrImei: z.string().trim().max(80).optional(),
    exactSpotLost: z.string().trim().max(200).optional(),
    contentsSummary: z.string().trim().max(280).optional(),
    proofOfOwnership: z.string().trim().max(160).optional(),
    rewardNote: z.string().trim().max(160).optional(),
    // Documents fields
    documentType: z.string().trim().max(80).optional(),
    issuingAuthority: z.string().trim().max(80).optional(),
    lastFourRef: z.string().trim().max(12).optional(),
    // Shared visual/identifying details
    color: z.string().trim().max(60).optional(),
    identifyingMark: z.string().trim().max(240).optional(),
  });

const CATEGORY_LABELS: Record<z.infer<typeof CASE_CATEGORY_ENUM>, string> = {
  missing_person: 'Missing Person',
  missing_child: 'Missing Child',
  missing_elderly: 'Missing Elderly',
  missing_vehicle: 'Missing Vehicle',
  missing_belongings: 'Missing Belongings',
  missing_documents: 'Documents & Cards',
};

function parseCategoryDetails(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Strict allowlist for public endpoints — NEVER expose chassisNumber, engineNumber, serialOrImei, or firReference
function sanitizePublicCategoryDetails(raw: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  const publicKeys = [
    'gender',
    'heightBuild',
    'clothingLastWorn',
    'footwear',
    'medicalCondition',
    'schoolOrWorkplace',
    'homeCity',
    'languagesSpoken',
    'companionDetails',
    'vehicleType',
    'plateNumber',
    'makeModel',
    'registrationCity',
    'modelYear',
    'trackerOrInsuranceStatus',
    'vehicleCondition',
    'directionHeading',
    'itemType',
    'brandModel',
    'estimatedValue',
    'exactSpotLost',
    'contentsSummary',
    'proofOfOwnership',
    'rewardNote',
    'documentType',
    'issuingAuthority',
    'color',
    'identifyingMark',
  ];
  for (const key of publicKeys) {
    const val = raw[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      safe[key] = val.trim();
    }
  }
  if (typeof raw.lastFourRef === 'string' && raw.lastFourRef.trim().length > 0) {
    safe.lastFourRef = raw.lastFourRef.trim().slice(-4);
  }
  return safe;
}

function maskPrivateDetailsForOwner(raw: Record<string, string>): Record<string, string> {
  const out = sanitizePublicCategoryDetails(raw);
  const maskVal = (val: string) => {
    const clean = val.trim();
    return clean.length > 4 ? `••••${clean.slice(-4)}` : '••••';
  };
  if (raw.chassisNumber?.trim()) out.chassisNumber = maskVal(raw.chassisNumber);
  if (raw.engineNumber?.trim()) out.engineNumber = maskVal(raw.engineNumber);
  if (raw.serialOrImei?.trim()) out.serialOrImei = maskVal(raw.serialOrImei);
  if (raw.firReference?.trim()) out.firReference = maskVal(raw.firReference);
  return out;
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  const authLimiter = createRateLimiter(30, 60_000);
  const publicLimiter = createRateLimiter(25, 60_000);

  // Health (no secrets or internal topology leaked)
  router.get('/health', (_req, res) => {
    const gemini = createProvider('gemini').healthCheck();
    const deepseek = createProvider('deepseek').healthCheck();
    const adminCount = (
      getDb().prepare("SELECT COUNT(*) as c FROM profiles WHERE role = 'admin'").get() as { c: number }
    ).c;
    sendOk(res, {
      status: 'ok',
      service: 'KHOJ',
      activeProvider: CONFIG.ai.provider,
      providers: [gemini, deepseek],
      modelCatalog: getModelCatalog(),
      fallbackEnabled: Boolean(CONFIG.ai.fallbackEnabled && CONFIG.ai.fallbackProvider),
      demoAccountsEnabled: CONFIG.enableDemoAccounts,
      needsBootstrap: adminCount === 0,
    });
  });

  // Live Python /agents/ & /python_backend/ engine readiness (no secrets exposed)
  router.get('/python/status', async (_req, res) => {
    const status = await getPythonEngineStatus();
    sendOk(res, status);
  });

  // ── AUTHENTICATION ──────────────────────────────────────────────────────────

  router.get('/auth/demo-accounts', (_req, res) => {
    if (!CONFIG.enableDemoAccounts) {
      sendOk(res, []);
      return;
    }
    const rows = getDb()
      .prepare(
        `SELECT p.id, p.email, p.full_name, p.role, o.name as org_name, o.verification_status as org_status
         FROM profiles p
         LEFT JOIN organization_members m ON m.user_id = p.id AND m.status = 'active'
         LEFT JOIN organizations o ON o.id = m.organization_id
         WHERE p.is_demo = 1 AND p.account_status = 'active'
         ORDER BY CASE p.role
           WHEN 'responder' THEN 1
           WHEN 'supervisor' THEN 2
           WHEN 'admin' THEN 3
           WHEN 'partner_user' THEN 4
           ELSE 5 END, p.full_name`,
      )
      .all();
    sendOk(res, rows);
  });

  router.post('/auth/demo-session', authLimiter, (req, res) => {
    if (!CONFIG.enableDemoAccounts) {
      sendError(res, 403, 'DEMO_DISABLED', 'Synthetic demo sessions are disabled in this environment.');
      return;
    }
    const parsed = z.object({ userId: z.string().min(1).max(64) }).safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid demo userId is required.');
      return;
    }
    const db = getDb();
    const user = db
      .prepare('SELECT id, email, full_name, role, account_status, is_demo FROM profiles WHERE id = ? AND is_demo = 1')
      .get(parsed.data.userId) as
      | { id: string; email: string; full_name: string; role: string; account_status: string; is_demo: number }
      | undefined;
    if (!user || user.account_status !== 'active') {
      sendError(res, 404, 'DEMO_USER_NOT_FOUND', 'Requested synthetic demo account was not found.');
      return;
    }
    const session = createSession(db, user.id);
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.full_name,
      actorRole: user.role,
      action: 'Started synthetic demo session',
      resourceType: 'session',
      resourceId: user.id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
    });
    const org = db
      .prepare(
        `SELECT o.id, o.name, o.verification_status
         FROM organization_members m JOIN organizations o ON o.id = m.organization_id
         WHERE m.user_id = ? AND m.status = 'active' LIMIT 1`,
      )
      .get(user.id) as { id: string; name: string; verification_status: string } | undefined;

    sendOk(res, {
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        accountStatus: user.account_status,
        organizationId: org?.id ?? null,
        organizationName: org?.name ?? null,
        organizationStatus: org?.verification_status ?? null,
        isDemo: true,
      },
    });
  });

  router.post('/auth/login', authLimiter, (req, res) => {
    const parsed = z
      .object({
        email: z.string().email().max(180),
        password: z.string().min(6).max(200),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid email and password are required.');
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, email, password_hash, full_name, role, account_status, is_demo FROM profiles WHERE lower(email) = lower(?)')
      .get(parsed.data.email.trim()) as
      | { id: string; email: string; password_hash: string | null; full_name: string; role: string; account_status: string; is_demo: number }
      | undefined;

    if (!row || row.account_status !== 'active' || !verifyPassword(parsed.data.password, row.password_hash)) {
      sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      return;
    }

    const session = createSession(db, row.id);
    const org = db
      .prepare(
        `SELECT o.id, o.name, o.verification_status
         FROM organization_members m JOIN organizations o ON o.id = m.organization_id
         WHERE m.user_id = ? AND m.status = 'active' LIMIT 1`,
      )
      .get(row.id) as { id: string; name: string; verification_status: string } | undefined;

    writeAudit(db, {
      actorId: row.id,
      actorLabel: row.full_name,
      actorRole: row.role,
      action: 'Signed in',
      resourceType: 'session',
      resourceId: row.id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
    });

    sendOk(res, {
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        id: row.id,
        email: row.email,
        fullName: row.full_name,
        role: row.role,
        accountStatus: row.account_status,
        organizationId: org?.id ?? null,
        organizationName: org?.name ?? null,
        organizationStatus: org?.verification_status ?? null,
        isDemo: Boolean(row.is_demo),
      },
    });
  });

  router.post('/auth/register', authLimiter, (req, res) => {
    const parsed = z
      .object({
        fullName: z.string().min(2).max(120),
        email: z.string().email().max(180),
        password: z.string().min(8).max(200),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Name, valid email, and password (min 8 chars) are required.');
      return;
    }
    const db = getDb();
    const exists = db.prepare('SELECT id FROM profiles WHERE lower(email) = lower(?)').get(parsed.data.email.trim());
    if (exists) {
      sendError(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists.');
      return;
    }
    const adminCount = (
      db.prepare("SELECT COUNT(*) as c FROM profiles WHERE role = 'admin'").get() as { c: number }
    ).c;
    const assignedRole = adminCount === 0 ? 'admin' : 'public_user';

    const id = crypto.randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO profiles (id, email, password_hash, full_name, role, account_status, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?)`,
    ).run(id, parsed.data.email.trim().toLowerCase(), hashPassword(parsed.data.password), parsed.data.fullName.trim(), assignedRole, ts, ts);

    const session = createSession(db, id);
    writeAudit(db, {
      actorId: id,
      actorLabel: parsed.data.fullName.trim(),
      actorRole: assignedRole,
      action: assignedRole === 'admin' ? 'Bootstrapped initial admin account' : 'Registered public account',
      resourceType: 'profile',
      resourceId: id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
    });
    sendOk(
      res,
      {
        token: session.token,
        expiresAt: session.expiresAt,
        user: {
          id,
          email: parsed.data.email.trim().toLowerCase(),
          fullName: parsed.data.fullName.trim(),
          role: assignedRole,
          accountStatus: 'active',
          organizationId: null,
          organizationName: null,
          organizationStatus: null,
          isDemo: false,
        },
      },
      201,
    );
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    sendOk(res, { user: (req as RequestWithAuth).user });
  });

  router.post('/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) deleteSessionByToken(getDb(), token);
    sendOk(res, { loggedOut: true });
  });

  // ── SSE REALTIME STREAM (Permission-filtered) ───────────────────────────────

  router.get('/events', requireAuth, (req, res) => {
    const user = (req as RequestWithAuth).user!;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const clientId = crypto.randomUUID();
    addRealtimeClient({
      id: clientId,
      userId: user.id,
      role: user.role,
      organizationId: user.organizationId,
      res,
    });

    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, role: user.role })}\n\n`);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      removeRealtimeClient(clientId);
    });
  });

  // ── PUBLIC / FAMILY PORTAL ENDPOINTS ────────────────────────────────────────

  router.post('/public/reports', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        reporterName: z.string().trim().min(2, 'Enter your full name (at least 2 characters).').max(120),
        reporterContact: z.string().trim().min(3, 'Enter a valid email or phone number (at least 3 characters).').max(160),
        relationship: z.string().trim().min(1).max(80),
        personName: z.string().trim().max(120).optional(),
        approximateAge: z.string().trim().max(60).optional(),
        lastKnownLocationText: z.string().trim().max(300).optional(),
        lastKnownAt: z.string().trim().max(80).optional(),
        originalContent: z.string().trim().min(5, 'Describe the circumstances (at least 5 characters).').max(3000),
        unknowns: z.array(z.string().max(250)).max(20).default([]),
        consentAcknowledged: z.literal(true),
        contactPhone: z.string().max(40).optional(),
        contactMethods: z.array(z.enum(['whatsapp', 'call'])).max(2).default([]),
        directContactConsent: z.boolean().default(false),
        photoBase64: z.string().max(6_000_000).optional(),
        photoMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
        photoPublicConsent: z.boolean().default(true),
        extraPhotos: z
          .array(
            z.object({
              photoBase64: z.string().min(40).max(6_000_000),
              photoMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
              angleLabel: z.string().trim().max(40).optional(),
            }),
          )
          .max(2)
          .optional()
          .default([]),
        category: CASE_CATEGORY_ENUM.default('missing_person'),
        reportType: REPORT_TYPE_ENUM.default('missing'),
        categoryDetails: CATEGORY_DETAILS_SCHEMA.default({}),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message;
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        firstIssue || 'Please complete required fields and privacy acknowledgement.',
        {
          issues: parsed.error.flatten().fieldErrors,
        },
      );
      return;
    }

    let normalizedPhone: string | null = null;
    const contactMethods = Array.from(new Set(parsed.data.contactMethods));
    const hasPhoneInput = Boolean(parsed.data.contactPhone?.trim());
    if (hasPhoneInput || parsed.data.directContactConsent) {
      const check = normalizePhoneNumber(parsed.data.contactPhone);
      if (!check.ok) {
        sendError(res, 400, 'INVALID_PHONE', check.error);
        return;
      }
      normalizedPhone = check.e164;
    }
    if (parsed.data.directContactConsent && contactMethods.length === 0) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Select at least one direct contact method (WhatsApp or SIM Call) when enabling direct contact.');
      return;
    }

    let savedPhoto: { storageName: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null = null;
    if (parsed.data.photoBase64) {
      try {
        savedPhoto = saveSubjectPhotoFromBase64(parsed.data.photoBase64, parsed.data.photoMimeType);
      } catch (err) {
        sendError(res, 400, 'INVALID_PHOTO', err instanceof Error ? err.message : 'Unable to save uploaded photo.');
        return;
      }
    }

    const savedExtraPhotos: { storageName: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; angleLabel: string }[] = [];
    for (const item of parsed.data.extraPhotos || []) {
      try {
        const extra = saveSubjectPhotoFromBase64(item.photoBase64, item.photoMimeType);
        if (extra) {
          savedExtraPhotos.push({
            storageName: extra.storageName,
            mimeType: extra.mimeType,
            angleLabel: item.angleLabel?.trim() || 'Additional angle',
          });
        }
      } catch (err) {
        sendError(res, 400, 'INVALID_PHOTO', err instanceof Error ? err.message : 'Unable to save additional photo.');
        return;
      }
    }

    const db = getDb();
    const id = crypto.randomUUID();
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const publicReference = `KHOJ-RPT-${suffix}`;
    const rawToken = `KT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const tokenHash = sha256(rawToken);
    const ts = nowIso();
    const consentFlag = parsed.data.directContactConsent ? 1 : 0;
    const consentAt = consentFlag ? ts : null;

    const hasValidCoords =
      typeof parsed.data.latitude === 'number' &&
      Number.isFinite(parsed.data.latitude) &&
      typeof parsed.data.longitude === 'number' &&
      Number.isFinite(parsed.data.longitude);
    const reportLat = hasValidCoords ? Number(parsed.data.latitude!.toFixed(5)) : null;
    const reportLng = hasValidCoords ? Number(parsed.data.longitude!.toFixed(5)) : null;
    const reportType = parsed.data.reportType;

    db.prepare(
      `INSERT INTO reports
        (id, public_reference, public_token_hash, reporter_name, reporter_contact, relationship, person_name, approximate_age, last_known_location_text, last_known_at, original_content, unknowns_json, status, public_status_note, consent_acknowledged, contact_phone, contact_methods_json, direct_contact_consent, contact_consent_at, contact_revoked_at, photo_path, photo_mime_type, photo_public_consent, category, report_type, category_details_json, latitude, longitude, is_synthetic, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', 'Report received and queued for authorized responder review.', 1, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      publicReference,
      tokenHash,
      parsed.data.reporterName.trim(),
      parsed.data.reporterContact.trim(),
      parsed.data.relationship.trim(),
      parsed.data.personName?.trim() || null,
      parsed.data.approximateAge?.trim() || 'Unknown',
      parsed.data.lastKnownLocationText?.trim() || 'Unknown',
      parsed.data.lastKnownAt?.trim() || null,
      parsed.data.originalContent.trim(),
      JSON.stringify(parsed.data.unknowns),
      normalizedPhone,
      JSON.stringify(contactMethods),
      consentFlag,
      consentAt,
      savedPhoto?.storageName ?? null,
      savedPhoto?.mimeType ?? null,
      parsed.data.photoPublicConsent ? 1 : 0,
      parsed.data.category,
      reportType,
      JSON.stringify(parsed.data.categoryDetails || {}),
      reportLat,
      reportLng,
      ts,
      ts,
    );

    if (savedExtraPhotos.length > 0) {
      const insertExtra = db.prepare(
        `INSERT INTO report_photos (id, report_id, case_id, storage_name, mime_type, angle_label, sort_order, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
      );
      savedExtraPhotos.forEach((p, idx) => {
        insertExtra.run(crypto.randomUUID(), id, p.storageName, p.mimeType, p.angleLabel, idx + 2, ts);
      });
    }

    const totalPhotoCount = (savedPhoto ? 1 : 0) + savedExtraPhotos.length;
    const categoryLabel = CATEGORY_LABELS[parsed.data.category];
    const typePrefix = reportType === 'found' ? 'FOUND' : 'MISSING';

    writeAudit(db, {
      actorId: null,
      actorLabel: 'Public Reporter',
      actorRole: 'public_user',
      action: `Submitted public ${typePrefix.toLowerCase()} ${categoryLabel.toLowerCase()} report`,
      resourceType: 'report',
      resourceId: publicReference,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
      metadata: {
        category: parsed.data.category,
        reportType,
        hasCoordinates: hasValidCoords,
        directContactConsent: Boolean(consentFlag),
        contactMethods,
        hasPhoto: Boolean(savedPhoto),
        photoPublicConsent: Boolean(savedPhoto && parsed.data.photoPublicConsent),
      },
    });

    createNotificationsForRoles(db, {
      roles: ['responder', 'supervisor', 'admin'],
      type: 'report_received',
      title: `New ${reportType === 'found' ? 'Found' : 'Missing'} ${categoryLabel} report: ${publicReference}`,
      message: `${parsed.data.personName?.trim() || 'Unconfirmed subject'} — ${parsed.data.lastKnownLocationText?.trim() || 'Area unreported'}. Queued for responder review.`,
      resourceType: 'report',
      resourceId: publicReference,
    });

    // Automatic possible-match alert against active cases (plate #, last-4, brand/model, color, city & Missing↔Found)
    let autoMatchCount = 0;
    let crossMatchFound = false;
    try {
      const activeCases = db
        .prepare(
          `SELECT id, case_reference, person_name, approximate_age, last_known_location_text, description, status, category, report_type, category_details_json, created_at
           FROM cases
           WHERE status IN ('submitted','under_review','active','awaiting_information')
           ORDER BY updated_at DESC
           LIMIT 120`,
        )
        .all() as any[];
      const candidates: DuplicateCandidate[] = activeCases.map((c) => ({
        id: c.id,
        reference: c.case_reference,
        personName: c.person_name,
        approximateAge: c.approximate_age,
        locationText: c.last_known_location_text,
        description: c.description || '',
        status: c.status,
        category: c.category || 'missing_person',
        reportType: c.report_type === 'found' ? 'found' : 'missing',
        categoryDetails: parseCategoryDetails(c.category_details_json),
        createdAt: c.created_at,
      }));
      const matches = findDuplicateMatches(
        {
          personName: parsed.data.personName,
          approximateAge: parsed.data.approximateAge,
          locationText: parsed.data.lastKnownLocationText,
          description: parsed.data.originalContent,
          category: parsed.data.category,
          reportType,
          categoryDetails: parsed.data.categoryDetails,
        },
        candidates,
      ).filter((m) => m.score >= 30);
      autoMatchCount = matches.length;
      if (matches.length > 0) {
        const top = matches[0];
        crossMatchFound = matches.some((m) => m.reportType && m.reportType !== reportType);
        const topLabel = crossMatchFound
          ? `Missing ↔ Found match: ${publicReference} ↔ ${top.reference}`
          : `Possible match: ${publicReference} ↔ ${top.reference}`;
        createNotificationsForRoles(db, {
          roles: ['responder', 'supervisor', 'admin'],
          type: 'possible_match',
          title: topLabel,
          message: `${matches.length} active case${matches.length === 1 ? '' : 's'} share details (${top.reasons.slice(0, 3).join(', ') || 'similar profile'}). Human verification required.`,
          resourceType: 'report',
          resourceId: publicReference,
        });
      }
    } catch {
      // Non-blocking auto-match check
    }

    publishRealtimeEvent({
      type: 'report_received',
      roles: ['responder', 'supervisor', 'admin'],
      payload: { reportId: id, publicReference, autoMatchCount, reportType, crossMatchFound },
    });

    sendOk(
      res,
      {
        reportId: id,
        publicReference,
        verificationToken: rawToken, // Shown once only; DB stores SHA-256 hash
        status: 'received',
        directContactConsent: Boolean(consentFlag),
        contactMethods,
        hasPhoto: Boolean(savedPhoto),
        photoCount: totalPhotoCount,
        category: parsed.data.category,
        reportType,
        hasCoordinates: hasValidCoords,
        autoMatchCount,
        crossMatchFound,
      },
      201,
    );
  });

  // Strictly POST body (never query params), hashed token check, limited approved fields only
  router.post('/public/reports/status', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        publicReference: z.string().min(4).max(80),
        verificationToken: z.string().min(4).max(80),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Reference ID and verification token are required.');
      return;
    }

    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, public_reference, public_token_hash, status, public_status_note,
                contact_phone, contact_methods_json, direct_contact_consent, contact_revoked_at,
                photo_path, photo_public_consent, category, report_type, category_details_json, updated_at
         FROM reports WHERE upper(public_reference) = upper(?)`,
      )
      .get(parsed.data.publicReference.trim()) as
      | {
          id: string;
          public_reference: string;
          public_token_hash: string;
          status: string;
          public_status_note: string;
          contact_phone: string | null;
          contact_methods_json: string;
          direct_contact_consent: number;
          contact_revoked_at: string | null;
          photo_path: string | null;
          photo_public_consent: number;
          category: string;
          report_type: string;
          category_details_json: string;
          updated_at: string;
        }
      | undefined;

    if (!row || !safeEqualHex(row.public_token_hash, sha256(parsed.data.verificationToken.trim()))) {
      sendError(res, 404, 'REPORT_NOT_FOUND', 'No report matched that reference ID and verification token.');
      return;
    }

    // Never return raw reporter contact, internal notes, responder identities, AI assessments, or coordinates!
    const linkedCase = db
      .prepare('SELECT public_updates_json, photo_path, photo_public_consent, status FROM cases WHERE report_id = ? LIMIT 1')
      .get(row.id) as { public_updates_json: string; photo_path: string | null; photo_public_consent: number; status: string } | undefined;

    const checkedPhone = normalizePhoneNumber(row.contact_phone);
    const hasPhoto = Boolean(resolveStoredPhotoFile(linkedCase?.photo_path || row.photo_path));
    const photoPublicConsent = Boolean(linkedCase ? linkedCase.photo_public_consent : row.photo_public_consent);

    sendOk(res, {
      reportId: row.id,
      publicReference: row.public_reference,
      status: row.status,
      statusNote: row.public_status_note,
      updatedAt: row.updated_at,
      category: row.category || 'missing_person',
      reportType: row.report_type === 'found' ? 'found' : 'missing',
      linkedCaseStatus: linkedCase?.status || null,
      categoryDetails: maskPrivateDetailsForOwner(parseCategoryDetails(row.category_details_json)),
      approvedUpdates: linkedCase ? JSON.parse(linkedCase.public_updates_json || '[]') : [],
      hasPhoto,
      photoPublicConsent,
      contactPreferences: {
        directContactConsent: Boolean(row.direct_contact_consent) && !row.contact_revoked_at,
        contactRevoked: Boolean(row.contact_revoked_at),
        contactMethods: parseContactMethods(row.contact_methods_json),
        maskedPhone: checkedPhone.ok ? checkedPhone.masked : null,
      },
    });
  });

  // Token-authenticated owner self-closure ("Mil Gaya / Recovered")
  // Immediately hides linked active case from public listings & photo serving.
  router.post('/public/reports/:reportId/mark-recovered', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        verificationToken: z.string().min(4).max(80),
        recoveryNote: z.string().trim().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Verification token is required.');
      return;
    }

    const db = getDb();
    const report = db
      .prepare('SELECT id, public_reference, public_token_hash, status FROM reports WHERE id = ? LIMIT 1')
      .get(req.params.reportId) as
      | { id: string; public_reference: string; public_token_hash: string; status: string }
      | undefined;

    if (!report || !safeEqualHex(report.public_token_hash, sha256(parsed.data.verificationToken.trim()))) {
      sendError(res, 403, 'INVALID_TOKEN', 'Invalid verification token for this report.');
      return;
    }

    const ts = nowIso();
    const noteText = parsed.data.recoveryNote?.trim() || '';
    const statusNote = noteText
      ? `Owner confirmed recovered / safe return: ${noteText}`
      : 'Owner confirmed recovered / safe return.';
    let linkedCaseRef: string | null = null;
    let linkedCaseId: string | null = null;

    withTransaction(db, () => {
      db.prepare(
        `UPDATE reports
         SET status = 'closed', public_status_note = ?, updated_at = ?
         WHERE id = ?`,
      ).run(statusNote, ts, report.id);

      const linkedCase = db
        .prepare('SELECT id, case_reference, public_updates_json FROM cases WHERE report_id = ? LIMIT 1')
        .get(report.id) as { id: string; case_reference: string; public_updates_json: string } | undefined;

      if (linkedCase) {
        linkedCaseId = linkedCase.id;
        linkedCaseRef = linkedCase.case_reference;
        const updates = JSON.parse(linkedCase.public_updates_json || '[]');
        updates.push({
          timestamp: ts,
          message: statusNote,
        });
        db.prepare(
          `UPDATE cases
           SET status = 'resolved', public_updates_json = ?, version = version + 1, updated_at = ?
           WHERE id = ?`,
        ).run(JSON.stringify(updates), ts, linkedCase.id);

        addCaseEvent(db, {
          caseId: linkedCase.id,
          actorId: null,
          actorLabel: 'Report Owner',
          eventType: 'owner_marked_recovered',
          summary: statusNote,
          relatedResourceType: 'report',
          relatedResourceId: report.id,
        });
      }

      writeAudit(db, {
        actorId: null,
        actorLabel: 'Report Owner',
        actorRole: 'public_user',
        action: 'Owner marked report recovered / safe return',
        resourceType: 'report',
        resourceId: report.public_reference,
        outcome: 'allowed',
        requestId: (req as RequestWithAuth).requestId,
        metadata: { linkedCaseRef, hasNote: Boolean(noteText) },
      });

      createNotificationsForRoles(db, {
        roles: ['responder', 'supervisor', 'admin'],
        type: 'status_change',
        title: `Recovered: ${report.public_reference}${linkedCaseRef ? ` (${linkedCaseRef})` : ''}`,
        message: statusNote,
        resourceType: linkedCaseId ? 'case' : 'report',
        resourceId: linkedCaseRef || report.public_reference,
      });
    });

    publishRealtimeEvent({
      type: 'case_updated',
      caseId: linkedCaseId || undefined,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { reportId: report.id, publicReference: report.public_reference, status: 'closed', recovered: true },
    });

    sendOk(res, {
      reportId: report.id,
      publicReference: report.public_reference,
      status: 'closed',
      statusNote,
      linkedCaseStatus: linkedCaseId ? 'resolved' : null,
      updatedAt: ts,
    });
  });

  router.post('/public/reports/:reportId/updates', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        verificationToken: z.string().min(4).max(80),
        updateText: z.string().min(3).max(2000),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Verification token and update text are required.');
      return;
    }
    const db = getDb();
    const report = db
      .prepare('SELECT id, public_reference, public_token_hash FROM reports WHERE id = ?')
      .get(req.params.reportId) as { id: string; public_reference: string; public_token_hash: string } | undefined;

    if (!report || !safeEqualHex(report.public_token_hash, sha256(parsed.data.verificationToken.trim()))) {
      sendError(res, 403, 'INVALID_TOKEN', 'Invalid verification token for this report.');
      return;
    }

    const linkedCase = db.prepare('SELECT id FROM cases WHERE report_id = ? LIMIT 1').get(report.id) as
      | { id: string }
      | undefined;
    const ts = nowIso();
    if (linkedCase) {
      const evId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO evidence (id, case_id, source_type, source_label, title, description, submitted_at, reliability_note, verification_status, location_label, is_synthetic, created_at, updated_at)
         VALUES (?, ?, 'follow_up', 'Public Reporter Follow-Up', 'Family follow-up update', ?, ?, 'Unreviewed family submission', 'unreviewed', 'unknown', 0, ?, ?)`,
      ).run(evId, linkedCase.id, parsed.data.updateText.trim(), ts, ts, ts);

      addCaseEvent(db, {
        caseId: linkedCase.id,
        actorId: null,
        actorLabel: 'Public Reporter',
        eventType: 'follow_up_submitted',
        summary: 'Additional information submitted via secure status link and queued for review.',
        relatedResourceType: 'evidence',
        relatedResourceId: evId,
      });

      publishRealtimeEvent({
        type: 'evidence_updated',
        caseId: linkedCase.id,
        roles: ['responder', 'supervisor', 'admin'],
        payload: { evidenceId: evId },
      });
    } else {
      db.prepare('UPDATE reports SET original_content = original_content || ?, updated_at = ? WHERE id = ?').run(
        `\n\n[Follow-up ${ts}]: ${parsed.data.updateText.trim()}`,
        ts,
        report.id,
      );
    }

    sendOk(res, { accepted: true, reportId: report.id });
  });

  // Family adds/replaces missing-person photo later using private verificationToken (SHA-256 checked)
  router.post('/public/reports/:reportId/photo', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        verificationToken: z.string().min(4).max(80),
        photoBase64: z.string().min(40).max(6_000_000),
        photoMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
        photoPublicConsent: z.boolean().optional().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid verification token and image are required.');
      return;
    }
    const db = getDb();
    const report = db
      .prepare('SELECT id, public_reference, public_token_hash FROM reports WHERE id = ?')
      .get(req.params.reportId) as { id: string; public_reference: string; public_token_hash: string } | undefined;
    if (!report || !safeEqualHex(report.public_token_hash, sha256(parsed.data.verificationToken.trim()))) {
      sendError(res, 403, 'INVALID_TOKEN', 'Invalid verification token for this report.');
      return;
    }
    let saved: { storageName: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null = null;
    try {
      saved = saveSubjectPhotoFromBase64(parsed.data.photoBase64, parsed.data.photoMimeType);
    } catch (err) {
      sendError(res, 400, 'INVALID_PHOTO', err instanceof Error ? err.message : 'Unable to save photo.');
      return;
    }
    if (!saved) {
      sendError(res, 400, 'INVALID_PHOTO', 'Image data was empty or invalid.');
      return;
    }
    const ts = nowIso();
    const consentFlag = parsed.data.photoPublicConsent ? 1 : 0;
    const linkedCase = db.prepare('SELECT id, case_reference FROM cases WHERE report_id = ? LIMIT 1').get(report.id) as
      | { id: string; case_reference: string }
      | undefined;

    withTransaction(db, () => {
      db.prepare('UPDATE reports SET photo_path = ?, photo_mime_type = ?, photo_public_consent = ?, updated_at = ? WHERE id = ?').run(
        saved!.storageName,
        saved!.mimeType,
        consentFlag,
        ts,
        report.id,
      );
      if (linkedCase) {
        db.prepare('UPDATE cases SET photo_path = ?, photo_mime_type = ?, photo_public_consent = ?, updated_at = ? WHERE id = ?').run(
          saved!.storageName,
          saved!.mimeType,
          consentFlag,
          ts,
          linkedCase.id,
        );
        addCaseEvent(db, {
          caseId: linkedCase.id,
          actorId: null,
          actorLabel: 'Public Reporter',
          eventType: 'photo_updated',
          summary: consentFlag
            ? 'Family uploaded an updated subject photo (public display consented).'
            : 'Family uploaded an updated subject photo (staff-only visibility).',
          relatedResourceType: 'case',
          relatedResourceId: linkedCase.id,
        });
      }
      writeAudit(db, {
        actorId: null,
        actorLabel: 'Public Reporter',
        actorRole: 'public_user',
        action: 'Updated subject photo via status lookup token',
        resourceType: 'report',
        resourceId: report.public_reference,
        outcome: 'allowed',
        requestId: (req as RequestWithAuth).requestId,
        metadata: { photoPublicConsent: Boolean(consentFlag), linkedCaseRef: linkedCase?.case_reference || null },
      });
    });

    createNotificationsForRoles(db, {
      roles: ['responder', 'supervisor', 'admin'],
      type: 'photo_updated',
      title: `Photo updated: ${linkedCase?.case_reference || report.public_reference}`,
      message: consentFlag
        ? 'Family added/replaced the subject photo (public consent enabled).'
        : 'Family added/replaced the subject photo (staff only).',
      resourceType: linkedCase ? 'case' : 'report',
      resourceId: linkedCase ? linkedCase.id : report.public_reference,
    });

    publishRealtimeEvent({
      type: linkedCase ? 'case_updated' : 'report_received',
      caseId: linkedCase?.id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { reportId: report.id, hasPhoto: true },
    });

    sendOk(res, { accepted: true, hasPhoto: true, photoPublicConsent: Boolean(consentFlag) });
  });

  // Update or revoke direct-contact permissions (requires reporter SHA-256 verificationToken)
  router.patch('/public/reports/:reportId/contact-preferences', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        verificationToken: z.string().min(4).max(80),
        contactPhone: z.string().max(40).optional(),
        contactMethods: z.array(z.enum(['whatsapp', 'call'])).max(2).optional(),
        directContactConsent: z.boolean().optional(),
        revoke: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid verification token and preference updates are required.');
      return;
    }

    const db = getDb();
    const report = db
      .prepare(
        `SELECT id, public_reference, public_token_hash, contact_phone, contact_methods_json, direct_contact_consent, contact_revoked_at
         FROM reports WHERE id = ?`,
      )
      .get(req.params.reportId) as
      | {
          id: string;
          public_reference: string;
          public_token_hash: string;
          contact_phone: string | null;
          contact_methods_json: string;
          direct_contact_consent: number;
          contact_revoked_at: string | null;
        }
      | undefined;

    if (!report || !safeEqualHex(report.public_token_hash, sha256(parsed.data.verificationToken.trim()))) {
      sendError(res, 403, 'INVALID_TOKEN', 'Invalid verification token for this report.');
      return;
    }

    const ts = nowIso();
    let nextPhone = report.contact_phone;
    if (parsed.data.contactPhone !== undefined) {
      if (parsed.data.contactPhone.trim() === '') {
        nextPhone = null;
      } else {
        const checked = normalizePhoneNumber(parsed.data.contactPhone);
        if (!checked.ok) {
          sendError(res, 400, 'INVALID_PHONE', checked.error);
          return;
        }
        nextPhone = checked.e164;
      }
    }

    const nextMethods =
      parsed.data.contactMethods !== undefined
        ? Array.from(new Set(parsed.data.contactMethods))
        : parseContactMethods(report.contact_methods_json);

    let nextConsent = report.direct_contact_consent;
    let nextRevokedAt = report.contact_revoked_at;
    let nextConsentAt: string | null = null;

    if (parsed.data.revoke === true || parsed.data.directContactConsent === false) {
      nextConsent = 0;
      nextRevokedAt = ts;
    } else if (parsed.data.directContactConsent === true) {
      const checked = normalizePhoneNumber(nextPhone);
      if (!checked.ok) {
        sendError(res, 400, 'INVALID_PHONE', 'Provide a valid phone number before enabling direct contact.');
        return;
      }
      if (nextMethods.length === 0) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Select WhatsApp, SIM Call, or both before enabling direct contact.');
        return;
      }
      nextPhone = checked.e164;
      nextConsent = 1;
      nextRevokedAt = null;
      nextConsentAt = ts;
    }

    db.prepare(
      `UPDATE reports
       SET contact_phone = ?, contact_methods_json = ?, direct_contact_consent = ?,
           contact_consent_at = COALESCE(?, contact_consent_at),
           contact_revoked_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(nextPhone, JSON.stringify(nextMethods), nextConsent, nextConsentAt, nextRevokedAt, ts, report.id);

    const linkedCase = db.prepare('SELECT id FROM cases WHERE report_id = ? LIMIT 1').get(report.id) as
      | { id: string }
      | undefined;
    if (linkedCase) {
      addCaseEvent(db, {
        caseId: linkedCase.id,
        actorId: null,
        actorLabel: 'Public Reporter',
        eventType: nextRevokedAt ? 'contact_consent_revoked' : 'contact_preferences_updated',
        summary: nextRevokedAt
          ? 'Reporter revoked direct-contact permission for new and existing sightings.'
          : `Reporter updated direct-contact preferences (${nextConsent ? nextMethods.join(', ') : 'disabled'}).`,
        relatedResourceType: 'report',
        relatedResourceId: report.public_reference,
      });
    }

    writeAudit(db, {
      actorId: null,
      actorLabel: 'Public Reporter',
      actorRole: 'public_user',
      action: nextRevokedAt ? 'Revoked direct reporter contact permission' : 'Updated direct reporter contact preferences',
      resourceType: 'report',
      resourceId: report.public_reference,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
      metadata: { directContactConsent: Boolean(nextConsent), contactMethods: nextMethods },
    });

    const maskedCheck = normalizePhoneNumber(nextPhone);
    sendOk(res, {
      reportId: report.id,
      directContactConsent: Boolean(nextConsent) && !nextRevokedAt,
      contactRevoked: Boolean(nextRevokedAt),
      contactMethods: nextMethods,
      maskedPhone: maskedCheck.ok ? maskedCheck.masked : null,
      updatedAt: ts,
    });
  });

  // Public minimized missing-person directory for Finder Sightings
  // NEVER returns phone numbers, reporter emails/names, exact coordinates, or internal notes.
  // Returns photoUrl ONLY when reporter/responder allowed public photo display.
  router.get('/public/cases', publicLimiter, (req, res) => {
    const db = getDb();
    const rawCategory = String(req.query.category || '').trim();
    const validCat = CASE_CATEGORY_ENUM.safeParse(rawCategory);
    const rawType = String(req.query.reportType || '').trim();
    const validType = REPORT_TYPE_ENUM.safeParse(rawType);
    const rawCity = String(req.query.city || '').trim().slice(0, 60);
    const rawQuery = String(req.query.q || '').trim().slice(0, 80);

    const extraFilters: string[] = [];
    const params: string[] = [];
    if (validCat.success) {
      extraFilters.push('c.category = ?');
      params.push(validCat.data);
    }
    if (validType.success) {
      extraFilters.push('c.report_type = ?');
      params.push(validType.data);
    }
    if (rawCity && rawCity.toLowerCase() !== 'all') {
      extraFilters.push('(LOWER(COALESCE(c.last_known_location_text, \'\')) LIKE ? OR LOWER(COALESCE(c.category_details_json, \'\')) LIKE ?)');
      const cityPattern = `%${rawCity.toLowerCase()}%`;
      params.push(cityPattern, cityPattern);
    }
    if (rawQuery) {
      extraFilters.push(
        '(LOWER(COALESCE(c.case_reference, \'\')) LIKE ? OR LOWER(COALESCE(c.person_name, \'\')) LIKE ? OR LOWER(COALESCE(c.last_known_location_text, \'\')) LIKE ? OR LOWER(COALESCE(c.category_details_json, \'\')) LIKE ?)',
      );
      const qPattern = `%${rawQuery.toLowerCase()}%`;
      params.push(qPattern, qPattern, qPattern, qPattern);
    }
    const filterSql = extraFilters.length ? `AND ${extraFilters.join(' AND ')}` : '';

    const rows = db
      .prepare(
        `SELECT c.id, c.report_id, c.case_reference, c.person_name, c.approximate_age, c.last_known_location_text,
                c.status, c.updated_at, c.photo_path, c.photo_public_consent,
                c.category, c.report_type, c.category_details_json,
                r.direct_contact_consent, r.contact_revoked_at, r.contact_phone, r.contact_methods_json
         FROM cases c
         LEFT JOIN reports r ON r.id = c.report_id
         WHERE c.status IN ('submitted','under_review','active','awaiting_information') ${filterSql}
         ORDER BY c.updated_at DESC
         LIMIT 60`,
      )
      .all(...params) as any[];

    const extraStmt = db.prepare(
      `SELECT id, storage_name, angle_label
       FROM report_photos
       WHERE (case_id = ? OR (? IS NOT NULL AND report_id = ?))
       ORDER BY sort_order ASC
       LIMIT 3`,
    );

    const sanitized = rows.map((row) => {
      const cat = CASE_CATEGORY_ENUM.safeParse(row.category).success ? row.category : 'missing_person';
      const rType = row.report_type === 'found' ? 'found' : 'missing';
      const isPersonCat = cat === 'missing_person' || cat === 'missing_child' || cat === 'missing_elderly';
      const ageNum = parseInt(String(row.approximate_age || ''), 10);
      const isMinorLikely = cat === 'missing_child' || (isPersonCat && !Number.isNaN(ageNum) && ageNum < 18);
      const methods = parseContactMethods(row.contact_methods_json);
      const phoneOk = normalizePhoneNumber(row.contact_phone).ok;
      const directContactEnabled =
        Boolean(row.direct_contact_consent) && !row.contact_revoked_at && phoneOk && methods.length > 0;
      const publicPhotoOk = Boolean(row.photo_public_consent) && Boolean(resolveStoredPhotoFile(row.photo_path));
      const extraRows = publicPhotoOk
        ? (extraStmt.all(row.id, row.report_id || null, row.report_id || null) as { id: string; storage_name: string; angle_label: string }[])
        : [];
      const extraPhotos = extraRows
        .filter((er) => Boolean(resolveStoredPhotoFile(er.storage_name)))
        .map((er) => ({
          id: er.id,
          angleLabel: er.angle_label,
          url: `/api/v1/public/cases/${encodeURIComponent(row.case_reference)}/photos/${encodeURIComponent(er.id)}`,
        }));
      const rawDetails = parseCategoryDetails(row.category_details_json);
      // Privacy safeguard: strictly allowlist only public-safe category details (strips chassis/engine/IMEI/FIR & NEVER returns lat/lng)
      const safeDetails = sanitizePublicCategoryDetails(rawDetails);

      return {
        id: row.id,
        caseReference: row.case_reference,
        category: cat,
        reportType: rType,
        categoryDetails: safeDetails,
        personLabel: isMinorLikely
          ? 'Protected minor case (details minimized)'
          : row.person_name || (isPersonCat ? 'Unconfirmed subject' : 'Unlabeled item / vehicle'),
        approximateAge: row.approximate_age || 'Unknown',
        generalArea: row.last_known_location_text || 'General area unreported',
        status: row.status,
        updatedAt: row.updated_at,
        isProtectedMinor: isMinorLikely,
        directContactAvailable: directContactEnabled,
        availableContactMethodLabels: directContactEnabled ? methods : [],
        hasPhoto: publicPhotoOk,
        photoUrl: publicPhotoOk ? `/api/v1/public/cases/${encodeURIComponent(row.case_reference)}/photo` : null,
        extraPhotos,
        photoCount: (publicPhotoOk ? 1 : 0) + extraPhotos.length,
      };
    });

    sendOk(res, sanitized);
  });

  // Privacy-safe summary of reunited/resolved cases (never exposes names, photos, or phone numbers)
  router.get('/public/reunited-summary', publicLimiter, (_req, res) => {
    const db = getDb();
    const reunitedRow = db
      .prepare("SELECT COUNT(*) as cnt FROM cases WHERE status IN ('resolved','closed')")
      .get() as { cnt: number };
    const activeRow = db
      .prepare("SELECT COUNT(*) as cnt FROM cases WHERE status IN ('submitted','under_review','active','awaiting_information')")
      .get() as { cnt: number };
    const recent = db
      .prepare(
        `SELECT case_reference, last_known_location_text, updated_at
         FROM cases
         WHERE status IN ('resolved','closed')
         ORDER BY updated_at DESC
         LIMIT 5`,
      )
      .all() as { case_reference: string; last_known_location_text: string | null; updated_at: string }[];

    sendOk(res, {
      reunitedCount: Number(reunitedRow?.cnt || 0),
      activeCount: Number(activeRow?.cnt || 0),
      recentReunited: recent.map((r) => ({
        caseReference: r.case_reference,
        generalArea: r.last_known_location_text || 'General area',
        resolvedAt: r.updated_at,
      })),
    });
  });

  // Serve public case photo ONLY when public display consent is enabled & case is active
  router.get('/public/cases/:caseRefOrId/photo', publicLimiter, (req, res) => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT photo_path, photo_mime_type, photo_public_consent
         FROM cases
         WHERE (id = ? OR case_reference = ?)
           AND status IN ('submitted','under_review','active','awaiting_information')
         LIMIT 1`,
      )
      .get(req.params.caseRefOrId, req.params.caseRefOrId) as
      | { photo_path: string | null; photo_mime_type: string | null; photo_public_consent: number }
      | undefined;
    if (!row || !row.photo_public_consent) {
      sendError(res, 404, 'PHOTO_NOT_AVAILABLE', 'Public photo is not available for this case.');
      return;
    }
    const file = resolveStoredPhotoFile(row.photo_path);
    if (!file) {
      sendError(res, 404, 'FILE_MISSING', 'Photo file is unavailable.');
      return;
    }
    res.setHeader('Content-Type', row.photo_mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(file);
  });

  // Serve additional consented angle photo for active public case
  router.get('/public/cases/:caseRefOrId/photos/:photoId', publicLimiter, (req, res) => {
    const db = getDb();
    const caseRow = db
      .prepare(
        `SELECT id, report_id, photo_public_consent
         FROM cases
         WHERE (id = ? OR case_reference = ?)
           AND status IN ('submitted','under_review','active','awaiting_information')
         LIMIT 1`,
      )
      .get(req.params.caseRefOrId, req.params.caseRefOrId) as
      | { id: string; report_id: string | null; photo_public_consent: number }
      | undefined;
    if (!caseRow || !caseRow.photo_public_consent) {
      sendError(res, 404, 'PHOTO_NOT_AVAILABLE', 'Public photo is not available for this case.');
      return;
    }
    const photoRow = db
      .prepare(
        `SELECT storage_name, mime_type
         FROM report_photos
         WHERE id = ? AND (case_id = ? OR (? IS NOT NULL AND report_id = ?))
         LIMIT 1`,
      )
      .get(req.params.photoId, caseRow.id, caseRow.report_id, caseRow.report_id) as
      | { storage_name: string; mime_type: string }
      | undefined;
    const file = photoRow ? resolveStoredPhotoFile(photoRow.storage_name) : null;
    if (!photoRow || !file) {
      sendError(res, 404, 'FILE_MISSING', 'Additional photo file is unavailable.');
      return;
    }
    res.setHeader('Content-Type', photoRow.mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(file);
  });

  // Public privacy-safe "Search by Picture" endpoint for finders.
  // Uses Gemini non-biometric visual cues when configured + bilingual color/trait matching.
  // NEVER returns phone numbers, reporter emails, private case photos, or protected minor names.
  router.post('/public/cases/photo-search', publicLimiter, async (req, res) => {
    const parsed = z
      .object({
        imageBase64: z.string().min(40).max(6_000_000),
        imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).default('image/jpeg'),
        areaHint: z.string().trim().max(160).optional(),
        extraNotes: z.string().trim().max(500).optional(),
        fallbackColors: z.array(z.string().trim().max(32)).max(6).optional(),
        lang: z.enum(['en', 'ur']).default('en'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Please upload a valid JPG, PNG, or WebP photo.');
      return;
    }

    const cleanBase64 = parsed.data.imageBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
    const isUrdu = parsed.data.lang === 'ur';

    let analysis = {
      usedAi: false,
      model: '' as string | undefined,
      summary: '',
      estimatedAgeBand: null as string | null,
      clothingColors: [...(parsed.data.fallbackColors || [])],
      observableTraits: [] as string[],
      searchKeywords: [] as string[],
      caveat: isUrdu
        ? 'AI وژن فعال نہیں ہے — تصویر کے غالب رنگوں اور اضافی تفصیل کی بنیاد پر کیسز تلاش کیے گئے ہیں۔ حتمی تصدیق انسان ہی کرے گا۔'
        : 'AI vision is not configured; cases were matched using dominant color cues and notes. A human responder must always verify any match.',
    };

    if (audioAi) {
      try {
        const visualSchema = z.object({
          summary: z.string(),
          estimatedAgeBand: z.string().nullable().optional(),
          clothingColors: z.array(z.string()).max(6).default([]),
          observableTraits: z.array(z.string()).max(8).default([]),
          searchKeywords: z.array(z.string()).max(12).default([]),
          caveat: z.string(),
        });
        const systemInstruction =
          'You help Pakistan missing-person finders locate possible active cases from a photo using ONLY cautious, non-biometric visual cues ' +
          '(clothing types and colors, approximate age band like "6-10" or "25-35" or "60+", accessories like glasses/cap/dupatta/backpack, ' +
          'apparent hair/beard style, visible setting cues like transit/market/hospital). ' +
          'Never claim definitive biometric identity matching. ' +
          (isUrdu
            ? 'Write summary and caveat in clear natural Urdu (اردو), and keep clothingColors and searchKeywords in simple lowercase English words for cross-lingual case matching.'
            : 'Write concise clear English.');

        const interaction = await Promise.race([
          audioAi.interactions.create({
            model: 'gemini-helium',
            system_instruction: systemInstruction,
            input: [
              { type: 'image', data: cleanBase64, mime_type: parsed.data.imageMimeType },
              {
                type: 'text',
                text: 'Analyze this photo for non-biometric matching cues against active missing-person descriptions. Return JSON matching the schema.',
              },
            ],
            store: false,
            generation_config: {
              thinking_level: 'minimal',
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  summary: { type: 'string' },
                  estimatedAgeBand: { type: ['string', 'null'] },
                  clothingColors: { type: 'array', items: { type: 'string' } },
                  observableTraits: { type: 'array', items: { type: 'string' } },
                  searchKeywords: { type: 'array', items: { type: 'string' } },
                  caveat: { type: 'string' },
                },
                required: ['summary', 'clothingColors', 'observableTraits', 'searchKeywords', 'caveat'],
              },
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('PHOTO_SEARCH_TIMEOUT')), 9000),
          ),
        ]);
        const rawJson = (interaction.output_text || '{}').trim();
        const parsedAi = visualSchema.safeParse(JSON.parse(rawJson));
        if (parsedAi.success) {
          const mergedColors = Array.from(
            new Set([
              ...parsedAi.data.clothingColors.map((c) => c.toLowerCase().trim()).filter(Boolean),
              ...(parsed.data.fallbackColors || []).map((c) => c.toLowerCase().trim()).filter(Boolean),
            ]),
          ).slice(0, 6);
          analysis = {
            usedAi: true,
            model: 'gemini-helium',
            summary: parsedAi.data.summary,
            estimatedAgeBand: parsedAi.data.estimatedAgeBand ?? null,
            clothingColors: mergedColors,
            observableTraits: parsedAi.data.observableTraits,
            searchKeywords: parsedAi.data.searchKeywords,
            caveat: parsedAi.data.caveat,
          };
        }
      } catch {
        analysis.caveat = isUrdu
          ? 'AI تصویری تجزیہ اس وقت دستیاب نہیں — تصویر کے رنگوں اور آپ کی تفصیل سے تلاش کی گئی ہے۔'
          : 'AI visual extraction was unavailable; cases were matched using dominant image color cues and notes.';
      }
    }

    const db = getDb();
    const rows = db
      .prepare(
        `SELECT c.id, c.case_reference, c.person_name, c.approximate_age, c.last_known_location_text,
                c.description, c.status, c.created_at, c.updated_at, c.photo_path, c.photo_mime_type, c.photo_public_consent,
                c.category, c.report_type, c.category_details_json,
                r.direct_contact_consent, r.contact_revoked_at, r.contact_phone, r.contact_methods_json
         FROM cases c
         LEFT JOIN reports r ON r.id = c.report_id
         WHERE c.status IN ('submitted','under_review','active','awaiting_information')
         ORDER BY c.updated_at DESC
         LIMIT 80`,
      )
      .all() as any[];

    const candidates: DuplicateCandidate[] = rows.map((row) => ({
      id: row.id,
      reference: row.case_reference,
      personName: row.person_name,
      approximateAge: row.approximate_age,
      locationText: row.last_known_location_text,
      description: row.description || '',
      status: row.status,
      createdAt: row.created_at,
    }));

    const scored = scoreVisualCueMatches(
      {
        summary: analysis.summary,
        estimatedAgeBand: analysis.estimatedAgeBand,
        clothingColors: analysis.clothingColors,
        observableTraits: analysis.observableTraits,
        searchKeywords: analysis.searchKeywords,
        areaHint: parsed.data.areaHint,
        extraNotes: parsed.data.extraNotes,
      },
      candidates,
    );

    // Side-by-side Gemini visual comparison against stored public case photos (up to 5 cases)
    const visualComparisons = new Map<string, { score: number; reason: string }>();
    if (audioAi) {
      const withPublicPhoto = rows
        .map((r) => ({ row: r, file: r.photo_public_consent ? resolveStoredPhotoFile(r.photo_path) : null }))
        .filter((x): x is { row: any; file: string } => Boolean(x.file))
        .slice(0, 5);

      if (withPublicPhoto.length > 0) {
        try {
          const blocks: any[] = [
            {
              type: 'text',
              text: 'QUERY PHOTO (person found/spotted):',
            },
            { type: 'image', data: cleanBase64, mime_type: parsed.data.imageMimeType },
          ];
          withPublicPhoto.forEach((entry, idx) => {
            const b64 = fs.readFileSync(entry.file).toString('base64');
            blocks.push({
              type: 'text',
              text: `CANDIDATE ${idx + 1} (ref=${entry.row.case_reference}):`,
            });
            blocks.push({
              type: 'image',
              data: b64,
              mime_type: entry.row.photo_mime_type || 'image/jpeg',
            });
          });
          blocks.push({
            type: 'text',
            text:
              'Compare QUERY PHOTO cautiously against each CANDIDATE photo using ONLY non-biometric visual cues ' +
              '(clothing style/colors, age band, glasses/accessories, hair/beard style). Never claim definitive identity. ' +
              'Return JSON with comparisons array: { caseReference, similarityScore (0-90), reason }.',
          });

          const cmpSchema = z.object({
            comparisons: z
              .array(
                z.object({
                  caseReference: z.string(),
                  similarityScore: z.number().min(0).max(90),
                  reason: z.string(),
                }),
              )
              .default([]),
          });
          const cmpInteraction = await Promise.race([
            audioAi.interactions.create({
              model: 'gemini-helium',
              input: blocks,
              store: false,
              generation_config: { thinking_level: 'minimal' },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    comparisons: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          caseReference: { type: 'string' },
                          similarityScore: { type: 'number' },
                          reason: { type: 'string' },
                        },
                        required: ['caseReference', 'similarityScore', 'reason'],
                      },
                    },
                  },
                  required: ['comparisons'],
                },
              },
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('VISUAL_CMP_TIMEOUT')), 9000),
            ),
          ]);
          const parsedCmp = cmpSchema.safeParse(JSON.parse((cmpInteraction.output_text || '{}').trim()));
          if (parsedCmp.success) {
            for (const c of parsedCmp.data.comparisons) {
              if (c.similarityScore >= 25) {
                visualComparisons.set(c.caseReference, {
                  score: Math.round(c.similarityScore),
                  reason: c.reason,
                });
              }
            }
          }
        } catch {
          // Keep text/color cue ranking if side-by-side comparison times out
        }
      }
    }

    const rowById = new Map(rows.map((r) => [r.id, r]));
    const scoreMap = new Map(scored.map((m) => [m.id, { ...m }]));

    // Merge any side-by-side visual comparisons into final ranked results
    for (const row of rows) {
      const cmp = visualComparisons.get(row.case_reference);
      if (!cmp) continue;
      const existing = scoreMap.get(row.id);
      if (existing) {
        const mergedScore = Math.min(95, Math.max(existing.score, cmp.score, Math.round(existing.score * 0.45 + cmp.score * 0.65)));
        existing.score = mergedScore;
        existing.confidence = mergedScore >= 55 ? 'high' : mergedScore >= 30 ? 'moderate' : 'low';
        existing.reasons = [`Photo comparison: ${cmp.reason}`, ...existing.reasons];
      } else {
        scoreMap.set(row.id, {
          id: row.id,
          score: Math.min(95, cmp.score),
          confidence: cmp.score >= 55 ? 'high' : cmp.score >= 30 ? 'moderate' : 'low',
          reasons: [`Photo comparison: ${cmp.reason}`],
          matchedTraits: [],
        });
      }
    }

    const mergedList = [...scoreMap.values()].sort((a, b) => b.score - a.score).slice(0, 12);

    const matches = mergedList.map((m) => {
      const row = rowById.get(m.id)!;
      const cat = CASE_CATEGORY_ENUM.safeParse(row.category).success ? row.category : 'missing_person';
      const isPersonCat = cat === 'missing_person' || cat === 'missing_child' || cat === 'missing_elderly';
      const ageNum = parseInt(String(row.approximate_age || ''), 10);
      const isMinorLikely = cat === 'missing_child' || (isPersonCat && !Number.isNaN(ageNum) && ageNum < 18);
      const methods = parseContactMethods(row.contact_methods_json);
      const phoneOk = normalizePhoneNumber(row.contact_phone).ok;
      const directContactEnabled =
        Boolean(row.direct_contact_consent) && !row.contact_revoked_at && phoneOk && methods.length > 0;
      const publicPhotoOk = Boolean(row.photo_public_consent) && Boolean(resolveStoredPhotoFile(row.photo_path));

      return {
        id: row.id,
        caseReference: row.case_reference,
        category: cat,
        reportType: row.report_type === 'found' ? 'found' : 'missing',
        categoryDetails: sanitizePublicCategoryDetails(parseCategoryDetails(row.category_details_json)),
        personLabel: isMinorLikely
          ? 'Protected minor case (details minimized)'
          : row.person_name || (isPersonCat ? 'Unconfirmed subject' : 'Unlabeled item / vehicle'),
        approximateAge: row.approximate_age || 'Unknown',
        generalArea: row.last_known_location_text || 'General area unreported',
        status: row.status,
        updatedAt: row.updated_at,
        isProtectedMinor: isMinorLikely,
        directContactAvailable: directContactEnabled,
        availableContactMethodLabels: directContactEnabled ? methods : [],
        hasPhoto: publicPhotoOk,
        photoUrl: publicPhotoOk ? `/api/v1/public/cases/${encodeURIComponent(row.case_reference)}/photo` : null,
        score: m.score,
        confidence: m.confidence,
        reasons: m.reasons,
        matchedTraits: m.matchedTraits,
      };
    });

    sendOk(res, {
      analysis,
      matches,
      comparedPhotosCount: visualComparisons.size,
      totalActiveCasesScanned: rows.length,
      searchedAt: nowIso(),
    });
  });

  // Finder submits "I Spotted This Person" sighting & receives authorized contact deep links
  router.post('/public/cases/:caseRefOrId/sightings', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        finderName: z.string().max(120).optional(),
        finderContact: z.string().max(160).optional(),
        locationText: z.string().min(2).max(240),
        sightingTimeText: z.string().max(120).optional(),
        description: z.string().min(5).max(2000),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        photoBase64: z.string().max(6_000_000).optional(),
        photoMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Provide the spotted location and a brief sighting description.');
      return;
    }

    let savedSightingPhoto: { storageName: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null = null;
    if (parsed.data.photoBase64) {
      try {
        savedSightingPhoto = saveSubjectPhotoFromBase64(parsed.data.photoBase64, parsed.data.photoMimeType);
      } catch (err) {
        sendError(res, 400, 'INVALID_PHOTO', err instanceof Error ? err.message : 'Unable to save sighting photo.');
        return;
      }
    }

    const db = getDb();
    const key = req.params.caseRefOrId.trim();
    const caseRow = db
      .prepare(
        `SELECT id, case_reference, report_id, status
         FROM cases
         WHERE id = ? OR upper(case_reference) = upper(?)
         LIMIT 1`,
      )
      .get(key, key) as
      | { id: string; case_reference: string; report_id: string | null; status: string }
      | undefined;

    if (!caseRow) {
      sendError(res, 404, 'CASE_NOT_FOUND', 'No missing-person case matched that reference.');
      return;
    }
    if (!caseRow.report_id) {
      sendError(res, 404, 'REPORT_NOT_LINKED', 'This case has no linked public reporter record for sighting contact.');
      return;
    }

    const report = db
      .prepare(
        `SELECT id, public_reference, contact_phone, contact_methods_json, direct_contact_consent, contact_revoked_at
         FROM reports WHERE id = ?`,
      )
      .get(caseRow.report_id) as
      | {
          id: string;
          public_reference: string;
          contact_phone: string | null;
          contact_methods_json: string;
          direct_contact_consent: number;
          contact_revoked_at: string | null;
        }
      | undefined;

    if (!report) {
      sendError(res, 404, 'REPORT_NOT_FOUND', 'Linked reporter record was not found.');
      return;
    }

    const id = crypto.randomUUID();
    const rawSightingToken = `KS-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const ts = nowIso();

    const lat = typeof parsed.data.latitude === 'number' ? parsed.data.latitude : null;
    const lng = typeof parsed.data.longitude === 'number' ? parsed.data.longitude : null;
    const hasCoords = lat !== null && lng !== null;

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO sightings
          (id, case_id, report_id, finder_name, finder_contact, location_text, sighting_time_text, description, latitude, longitude, photo_path, photo_mime_type, verification_status, contact_token_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?, ?)`,
      ).run(
        id,
        caseRow.id,
        report.id,
        parsed.data.finderName?.trim() || null,
        parsed.data.finderContact?.trim() || null,
        parsed.data.locationText.trim(),
        parsed.data.sightingTimeText?.trim() || null,
        parsed.data.description.trim(),
        lat,
        lng,
        savedSightingPhoto?.storageName ?? null,
        savedSightingPhoto?.mimeType ?? null,
        sha256(rawSightingToken),
        ts,
        ts,
      );

      // Also record as an unreviewed witness statement evidence item for human responder verification
      const evId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO evidence
          (id, case_id, source_type, source_label, title, description, submitted_at, reliability_note, verification_status, location_label, latitude, longitude, uncertainty_radius_m, is_synthetic, created_at, updated_at)
         VALUES (?, ?, 'witness_statement', 'Public Sighting Submission', ?, ?, ?, 'Unverified public sighting — requires human review', 'unreviewed', ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        evId,
        caseRow.id,
        `Public sighting reported near ${parsed.data.locationText.trim().slice(0, 60)}`,
        `${parsed.data.description.trim()}${parsed.data.sightingTimeText ? ` (Time noted: ${parsed.data.sightingTimeText.trim()})` : ''}`,
        ts,
        hasCoords ? 'approximate' : 'reported',
        lat,
        lng,
        hasCoords ? 250 : 200,
        ts,
        ts,
      );

      addCaseEvent(db, {
        caseId: caseRow.id,
        actorId: null,
        actorLabel: parsed.data.finderName?.trim() || 'Public Finder',
        eventType: 'sighting_submitted',
        summary: `Unverified sighting logged near ${parsed.data.locationText.trim()}${hasCoords ? ' (GPS area attached)' : ''}. Queued for human review.`,
        relatedResourceType: 'sighting',
        relatedResourceId: id,
      });

      writeAudit(db, {
        actorId: null,
        actorLabel: parsed.data.finderName?.trim() || 'Public Finder',
        actorRole: 'public_user',
        action: 'Submitted public sighting report',
        resourceType: 'case',
        resourceId: caseRow.case_reference,
        outcome: 'allowed',
        requestId: (req as RequestWithAuth).requestId,
        metadata: { sightingId: id, hasCoords, hasPhoto: Boolean(savedSightingPhoto) },
      });
    });

    createNotificationsForRoles(db, {
      roles: ['responder', 'supervisor', 'admin'],
      type: 'sighting_submitted',
      title: `New sighting: ${caseRow.case_reference}${savedSightingPhoto ? ' (Photo)' : ''}`,
      message: `Unverified sighting near ${parsed.data.locationText.trim()}${hasCoords ? ' with GPS coordinates' : ''}${savedSightingPhoto ? ' — photo attached for side-by-side review' : ''}. Review in Timeline.`,
      resourceType: 'case',
      resourceId: caseRow.id,
    });

    publishRealtimeEvent({
      type: 'evidence_updated',
      caseId: caseRow.id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { sightingId: id, hasPhoto: Boolean(savedSightingPhoto) },
    });

    const contactOptions = resolveAuthorizedContactOptions(report, {
      reference: caseRow.case_reference,
      generalLocation: parsed.data.locationText,
      sightingSummary: parsed.data.description,
    });

    sendOk(
      res,
      {
        sightingId: id,
        caseReference: caseRow.case_reference,
        sightingToken: rawSightingToken, // Required to initiate contact events; hashed in DB
        verificationStatus: 'unverified',
        hasPhoto: Boolean(savedSightingPhoto),
        unverifiedWarning:
          'This sighting is unverified. Prioritize personal safety and contact official emergency services if the situation is urgent.',
        contactOptions,
      },
      201,
    );
  });

  // Logs & authorizes a contact initiation (WhatsApp or SIM Call) after sighting submission.
  // Re-evaluates live consent & revocation server-side to block revoked or unauthorized attempts.
  router.post('/public/sightings/:sightingId/contact-event', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        sightingToken: z.string().min(4).max(80),
        method: z.enum(['whatsapp', 'call']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid sighting token and contact method are required.');
      return;
    }

    const db = getDb();
    const sighting = db
      .prepare(
        `SELECT s.id, s.case_id, s.report_id, s.location_text, s.description, s.contact_token_hash,
                c.case_reference,
                r.contact_phone, r.contact_methods_json, r.direct_contact_consent, r.contact_revoked_at
         FROM sightings s
         JOIN reports r ON r.id = s.report_id
         LEFT JOIN cases c ON c.id = s.case_id
         WHERE s.id = ?`,
      )
      .get(req.params.sightingId) as
      | {
          id: string;
          case_id: string | null;
          report_id: string;
          location_text: string;
          description: string;
          contact_token_hash: string;
          case_reference: string | null;
          contact_phone: string | null;
          contact_methods_json: string;
          direct_contact_consent: number;
          contact_revoked_at: string | null;
        }
      | undefined;

    if (!sighting || !safeEqualHex(sighting.contact_token_hash, sha256(parsed.data.sightingToken.trim()))) {
      sendError(res, 403, 'UNAUTHORIZED_CONTACT', 'Valid sighting receipt token is required to access contact options.');
      return;
    }

    const options = resolveAuthorizedContactOptions(sighting, {
      reference: sighting.case_reference || sighting.report_id,
      generalLocation: sighting.location_text,
      sightingSummary: sighting.description,
    });

    if (!options.available || !options.allowedMethods.includes(parsed.data.method)) {
      writeAudit(db, {
        actorId: null,
        actorLabel: 'Public Finder',
        actorRole: 'public_user',
        action: `Blocked ${parsed.data.method} contact attempt`,
        resourceType: 'sighting',
        resourceId: sighting.id,
        outcome: 'denied',
        requestId: (req as RequestWithAuth).requestId,
        metadata: { reason: options.reason || 'Method not permitted' },
      });
      sendError(
        res,
        403,
        'CONTACT_NOT_PERMITTED',
        options.reason || `Reporter has not authorized ${parsed.data.method} contact.`,
      );
      return;
    }

    const ts = nowIso();
    if (parsed.data.method === 'whatsapp') {
      db.prepare('UPDATE sightings SET whatsapp_initiated_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, sighting.id);
    } else {
      db.prepare('UPDATE sightings SET call_initiated_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, sighting.id);
    }

    if (sighting.case_id) {
      addCaseEvent(db, {
        caseId: sighting.case_id,
        actorId: null,
        actorLabel: 'Public Finder',
        eventType: 'contact_initiated',
        summary: `Finder initiated ${parsed.data.method === 'whatsapp' ? 'WhatsApp' : 'SIM call'} contact for sighting ${sighting.id.slice(0, 8)}.`,
        relatedResourceType: 'sighting',
        relatedResourceId: sighting.id,
      });
    }

    writeAudit(db, {
      actorId: null,
      actorLabel: 'Public Finder',
      actorRole: 'public_user',
      action: `Initiated ${parsed.data.method} sighting contact`,
      resourceType: 'sighting',
      resourceId: sighting.id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
    });

    sendOk(res, {
      sightingId: sighting.id,
      method: parsed.data.method,
      redirectUrl: parsed.data.method === 'whatsapp' ? options.whatsappUrl : options.telUrl,
      initiatedAt: ts,
    });
  });

  // Public partner institution application
  router.post('/organizations/apply', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(160),
        organizationType: z.enum(['hospital', 'shelter', 'transit', 'ngo', 'other']),
        city: z.string().min(2).max(80),
        contactEmail: z.string().email().max(180),
        contactPhone: z.string().max(40).optional(),
        address: z.string().max(240).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Please provide organization name, type, city, and valid contact email.');
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const ts = nowIso();
    try {
      db.prepare(
        `INSERT INTO organizations (id, name, organization_type, city, contact_email, contact_phone, address, verification_status, is_synthetic, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
      ).run(
        id,
        parsed.data.name.trim(),
        parsed.data.organizationType,
        parsed.data.city.trim(),
        parsed.data.contactEmail.trim(),
        parsed.data.contactPhone?.trim() || '',
        parsed.data.address?.trim() || '',
        ts,
        ts,
      );
    } catch {
      sendError(res, 409, 'ORG_EXISTS', 'An organization with that name is already registered.');
      return;
    }
    sendOk(res, { id, name: parsed.data.name.trim(), verificationStatus: 'pending' }, 201);
  });

  // ── DASHBOARD & INTAKE QUEUE (Responder / Supervisor / Admin) ───────────────

  router.get('/dashboard/summary', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();

    const assignedFilter =
      user.role === 'responder'
        ? { sql: 'WHERE assigned_responder_id = ? OR status IN (\'submitted\',\'under_review\')', params: [user.id] }
        : { sql: '', params: [] as string[] };

    const assignedCases = (
      db.prepare(`SELECT COUNT(*) as c FROM cases ${assignedFilter.sql}`).get(...assignedFilter.params) as { c: number }
    ).c;
    const reportsAwaiting = (
      db.prepare(`SELECT COUNT(*) as c FROM reports WHERE status IN ('received','additional_information_requested')`).get() as { c: number }
    ).c;
    const evidenceAwaiting = (
      db.prepare(`SELECT COUNT(*) as c FROM evidence WHERE verification_status IN ('unreviewed','unverified','under_verification')`).get() as { c: number }
    ).c;
    const referralsAwaiting = (
      db.prepare(`SELECT COUNT(*) as c FROM referrals WHERE status IN ('submitted','under_review')`).get() as { c: number }
    ).c;
    const tasksInProgress = (
      db.prepare(`SELECT COUNT(*) as c FROM verification_tasks WHERE status IN ('assigned','in_progress','proposed')`).get() as { c: number }
    ).c;
    const pendingApprovals = (
      db.prepare(`SELECT COUNT(*) as c FROM approval_requests WHERE status = 'pending'`).get() as { c: number }
    ).c;

    sendOk(res, {
      assignedCases,
      reportsAwaiting,
      evidenceAwaiting,
      referralsAwaiting,
      tasksInProgress,
      pendingApprovals,
    });
  });

  router.get('/reports', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (_req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT r.id, r.public_reference, r.reporter_name, r.relationship, r.person_name, r.approximate_age,
                r.last_known_location_text, r.last_known_at, r.original_content, r.unknowns_json, r.status,
                r.photo_path, r.photo_public_consent, r.category, r.report_type, r.category_details_json,
                r.latitude, r.longitude,
                r.created_at, r.updated_at, c.id as linked_case_id, c.case_reference as linked_case_reference
         FROM reports r
         LEFT JOIN cases c ON c.report_id = r.id
         ORDER BY r.created_at DESC`,
      )
      .all()
      .map((r: any) => ({
        ...r,
        category: r.category || 'missing_person',
        report_type: r.report_type === 'found' ? 'found' : 'missing',
        category_details: parseCategoryDetails(r.category_details_json),
        has_photo: Boolean(resolveStoredPhotoFile(r.photo_path)),
        photo_public_consent: Boolean(r.photo_public_consent),
        unknowns: JSON.parse(r.unknowns_json || '[]'),
      }));
    sendOk(res, rows);
  });

  router.get('/reports/:reportId/photo', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const row = getDb()
      .prepare('SELECT photo_path, photo_mime_type FROM reports WHERE id = ? LIMIT 1')
      .get(req.params.reportId) as { photo_path: string | null; photo_mime_type: string | null } | undefined;
    const file = resolveStoredPhotoFile(row?.photo_path);
    if (!file) {
      sendError(res, 404, 'FILE_MISSING', 'Report photo not found.');
      return;
    }
    res.setHeader('Content-Type', row?.photo_mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.sendFile(file);
  });

  // ── CASES ───────────────────────────────────────────────────────────────────

  router.get('/cases', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const search = String(req.query.search || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim();
    const uncertainty = String(req.query.uncertainty || '').trim();
    const category = String(req.query.category || '').trim();

    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (user.role === 'responder') {
      conditions.push(`(c.assigned_responder_id = ? OR c.status IN ('submitted','under_review'))`);
      params.push(user.id);
    }
    if (status && status !== 'all') {
      conditions.push('c.status = ?');
      params.push(status);
    }
    if (uncertainty && uncertainty !== 'all') {
      conditions.push('c.uncertainty_level = ?');
      params.push(uncertainty);
    }
    if (category && category !== 'all' && CASE_CATEGORY_ENUM.safeParse(category).success) {
      conditions.push('c.category = ?');
      params.push(category);
    }
    if (search) {
      conditions.push(`(lower(c.case_reference) LIKE ? OR lower(coalesce(c.person_name,'')) LIKE ? OR lower(coalesce(c.last_known_location_text,'')) LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT c.*, p.full_name as assigned_responder_name
         FROM cases c
         LEFT JOIN profiles p ON p.id = c.assigned_responder_id
         ${where}
         ORDER BY c.updated_at DESC`,
      )
      .all(...params)
      .map((c: any) => ({
        ...c,
        category: c.category || 'missing_person',
        report_type: c.report_type === 'found' ? 'found' : 'missing',
        category_details: parseCategoryDetails(c.category_details_json),
        has_photo: Boolean(resolveStoredPhotoFile(c.photo_path)),
        photo_public_consent: Boolean(c.photo_public_consent),
        unknowns: JSON.parse(c.unknowns_json || '[]'),
        public_updates: JSON.parse(c.public_updates_json || '[]'),
      }));

    sendOk(res, rows);
  });

  router.post('/cases', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z
      .object({
        reportId: z.string().optional(),
        personName: z.string().max(120).optional(),
        approximateAge: z.string().max(60).optional(),
        description: z.string().min(5).max(3000),
        lastKnownLocationText: z.string().max(300).optional(),
        locationLabel: z.enum(['reported', 'approximate', 'verified', 'unknown']).default('reported'),
        lastKnownAt: z.string().max(80).optional(),
        unknowns: z.array(z.string().max(250)).default([]),
        category: CASE_CATEGORY_ENUM.optional(),
        reportType: REPORT_TYPE_ENUM.optional(),
        categoryDetails: CATEGORY_DETAILS_SCHEMA.optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid case payload.');
      return;
    }

    const db = getDb();
    if (parsed.data.reportId) {
      const existing = db
        .prepare('SELECT id, case_reference FROM cases WHERE report_id = ? LIMIT 1')
        .get(parsed.data.reportId) as { id: string; case_reference: string } | undefined;
      if (existing) {
        sendError(
          res,
          409,
          'CASE_ALREADY_EXISTS',
          `This report is already linked to active case ${existing.case_reference}.`,
          { existingCaseId: existing.id, existingCaseReference: existing.case_reference },
        );
        return;
      }
    }
    const id = crypto.randomUUID();
    const ref = `KHOJ-CASE-2026-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const ts = nowIso();

    let inheritedPhoto: {
      photo_path: string | null;
      photo_mime_type: string | null;
      photo_public_consent: number;
      category: string;
      report_type: string;
      category_details_json: string;
      latitude: number | null;
      longitude: number | null;
    } = {
      photo_path: null,
      photo_mime_type: null,
      photo_public_consent: 1,
      category: 'missing_person',
      report_type: 'missing',
      category_details_json: '{}',
      latitude: null,
      longitude: null,
    };
    if (parsed.data.reportId) {
      const rptMeta = db
        .prepare(
          'SELECT photo_path, photo_mime_type, photo_public_consent, category, report_type, category_details_json, latitude, longitude FROM reports WHERE id = ? LIMIT 1',
        )
        .get(parsed.data.reportId) as typeof inheritedPhoto | undefined;
      if (rptMeta) inheritedPhoto = rptMeta;
    }
    const finalCategory = parsed.data.category || (CASE_CATEGORY_ENUM.safeParse(inheritedPhoto.category).success ? inheritedPhoto.category : 'missing_person');
    const finalReportType =
      parsed.data.reportType || (inheritedPhoto.report_type === 'found' ? 'found' : 'missing');
    const finalDetailsJson =
      parsed.data.categoryDetails && Object.keys(parsed.data.categoryDetails).length > 0
        ? JSON.stringify(parsed.data.categoryDetails)
        : inheritedPhoto.category_details_json || '{}';
    const hasInheritedCoords =
      typeof inheritedPhoto.latitude === 'number' && typeof inheritedPhoto.longitude === 'number';
    const finalLocationLabel =
      hasInheritedCoords && parsed.data.locationLabel === 'reported' ? 'approximate' : parsed.data.locationLabel;

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO cases
          (id, case_reference, report_id, person_name, approximate_age, description, last_known_location_text, location_label, latitude, longitude, last_known_at, unknowns_json, public_updates_json, uncertainty_level, status, assigned_responder_id, created_by, version, photo_path, photo_mime_type, photo_public_consent, category, report_type, category_details_json, is_synthetic, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'under_review', ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        id,
        ref,
        parsed.data.reportId || null,
        parsed.data.personName?.trim() || 'Unknown subject',
        parsed.data.approximateAge?.trim() || 'Unknown',
        parsed.data.description.trim(),
        parsed.data.lastKnownLocationText?.trim() || 'Unknown',
        finalLocationLabel,
        hasInheritedCoords ? inheritedPhoto.latitude : null,
        hasInheritedCoords ? inheritedPhoto.longitude : null,
        parsed.data.lastKnownAt || null,
        JSON.stringify(parsed.data.unknowns),
        JSON.stringify([{ timestamp: ts, message: 'Report promoted to an active coordinated case.' }]),
        parsed.data.unknowns.length >= 2 ? 'high' : 'moderate',
        user.id,
        user.id,
        inheritedPhoto.photo_path,
        inheritedPhoto.photo_mime_type,
        inheritedPhoto.photo_public_consent,
        finalCategory,
        finalReportType,
        finalDetailsJson,
        ts,
        ts,
      );

      if (parsed.data.reportId) {
        db.prepare(`UPDATE reports SET status = 'under_review', updated_at = ? WHERE id = ?`).run(ts, parsed.data.reportId);
      }

      addCaseEvent(db, {
        caseId: id,
        actorId: user.id,
        actorLabel: user.fullName,
        eventType: 'case_created',
        summary: `Case ${ref} created${parsed.data.reportId ? ' from intake report' : ''}${inheritedPhoto.photo_path ? ' (with subject photo)' : ''}.`,
        relatedResourceType: 'case',
        relatedResourceId: id,
      });

      writeAudit(db, {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: 'Created case',
        resourceType: 'case',
        resourceId: ref,
        outcome: 'allowed',
        requestId: (req as RequestWithAuth).requestId,
      });
    });

    publishRealtimeEvent({
      type: 'case_updated',
      caseId: id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { caseId: id, caseReference: ref },
    });

    sendOk(res, { id, case_reference: ref }, 201);
  });

  // Authorized case subject photo fetch / upload / visibility toggle
  router.get('/cases/:caseId/photo', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const row = db
      .prepare('SELECT photo_path, photo_mime_type FROM cases WHERE id = ? LIMIT 1')
      .get(req.params.caseId) as { photo_path: string | null; photo_mime_type: string | null } | undefined;
    const file = resolveStoredPhotoFile(row?.photo_path);
    if (!file) {
      sendError(res, 404, 'FILE_MISSING', 'No photo attached to this case.');
      return;
    }
    res.setHeader('Content-Type', row?.photo_mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.sendFile(file);
  });

  router.post('/cases/:caseId/photo', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const parsed = z
      .object({
        photoBase64: z.string().min(40).max(6_000_000),
        photoMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).default('image/jpeg'),
        photoPublicConsent: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Please upload a valid JPG, PNG, or WebP photo.');
      return;
    }
    let saved: { storageName: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null = null;
    try {
      saved = saveSubjectPhotoFromBase64(parsed.data.photoBase64, parsed.data.photoMimeType);
    } catch (err) {
      sendError(res, 400, 'INVALID_PHOTO', err instanceof Error ? err.message : 'Unable to save photo.');
      return;
    }
    if (!saved) {
      sendError(res, 400, 'INVALID_PHOTO', 'Empty photo payload.');
      return;
    }
    const ts = nowIso();
    const consentClause = typeof parsed.data.photoPublicConsent === 'boolean' ? ', photo_public_consent = ?' : '';
    const args: (string | number)[] = [saved.storageName, saved.mimeType];
    if (typeof parsed.data.photoPublicConsent === 'boolean') {
      args.push(parsed.data.photoPublicConsent ? 1 : 0);
    }
    args.push(ts, req.params.caseId);
    db.prepare(`UPDATE cases SET photo_path = ?, photo_mime_type = ?${consentClause}, updated_at = ? WHERE id = ?`).run(...args);

    addCaseEvent(db, {
      caseId: req.params.caseId,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'photo_updated',
      summary: 'Subject photo attached/updated for visual coordination.',
      relatedResourceType: 'case',
      relatedResourceId: req.params.caseId,
    });
    sendOk(res, { hasPhoto: true, photoPublicConsent: parsed.data.photoPublicConsent ?? true, updatedAt: ts });
  });

  router.patch('/cases/:caseId/photo-consent', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const parsed = z.object({ photoPublicConsent: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Boolean photoPublicConsent is required.');
      return;
    }
    db.prepare('UPDATE cases SET photo_public_consent = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.photoPublicConsent ? 1 : 0,
      nowIso(),
      req.params.caseId,
    );
    sendOk(res, { photoPublicConsent: parsed.data.photoPublicConsent });
  });

  router.get('/cases/:caseId', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'You are not authorized to access this case.');
      return;
    }
    const row = db
      .prepare(
        `SELECT c.*, p.full_name as assigned_responder_name
         FROM cases c LEFT JOIN profiles p ON p.id = c.assigned_responder_id
         WHERE c.id = ?`,
      )
      .get(req.params.caseId) as any;
    if (!row) {
      sendError(res, 404, 'NOT_FOUND', 'Case not found.');
      return;
    }
    sendOk(res, {
      ...row,
      category: row.category || 'missing_person',
      report_type: row.report_type === 'found' ? 'found' : 'missing',
      category_details: parseCategoryDetails(row.category_details_json),
      has_photo: Boolean(resolveStoredPhotoFile(row.photo_path)),
      photo_public_consent: Boolean(row.photo_public_consent),
      unknowns: JSON.parse(row.unknowns_json || '[]'),
      public_updates: JSON.parse(row.public_updates_json || '[]'),
    });
  });

  router.patch('/cases/:caseId', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'You are not authorized to modify this case.');
      return;
    }
    const parsed = z
      .object({
        status: z.enum(['submitted', 'under_review', 'active', 'awaiting_information', 'resolved', 'closed']).optional(),
        description: z.string().min(5).max(3000).optional(),
        lastKnownLocationText: z.string().min(1).max(300).optional(),
        locationLabel: z.enum(['reported', 'approximate', 'verified', 'unknown']).optional(),
        uncertaintyLevel: z.enum(['low', 'moderate', 'high']).optional(),
        unknowns: z.array(z.string().max(250)).max(30).optional(),
        expectedVersion: z.number().int().positive().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid case update.');
      return;
    }
    const current = db.prepare('SELECT id, status, version, case_reference FROM cases WHERE id = ?').get(req.params.caseId) as
      | { id: string; status: string; version: number; case_reference: string }
      | undefined;
    if (!current) {
      sendError(res, 404, 'NOT_FOUND', 'Case not found.');
      return;
    }
    if (parsed.data.expectedVersion && parsed.data.expectedVersion !== current.version) {
      sendError(res, 409, 'VERSION_CONFLICT', 'This case was updated by another user. Please refresh.');
      return;
    }
    if (parsed.data.status && parsed.data.status !== current.status) {
      const allowed = CASE_TRANSITIONS[current.status] || [];
      if (!allowed.includes(parsed.data.status)) {
        sendError(res, 400, 'INVALID_TRANSITION', `Cannot transition case from ${current.status} to ${parsed.data.status}.`);
        return;
      }
      if ((parsed.data.status === 'resolved' || parsed.data.status === 'closed') && user.role === 'responder') {
        sendError(res, 403, 'SUPERVISOR_REQUIRED', 'Only a supervisor or administrator can resolve or close a case.');
        return;
      }
    }

    const ts = nowIso();
    const sets: string[] = ['updated_at = ?', 'version = version + 1'];
    const vals: (string | number)[] = [ts];
    if (parsed.data.status) {
      sets.push('status = ?');
      vals.push(parsed.data.status);
    }
    if (parsed.data.description !== undefined) {
      sets.push('description = ?');
      vals.push(parsed.data.description.trim());
    }
    if (parsed.data.lastKnownLocationText !== undefined) {
      sets.push('last_known_location_text = ?');
      vals.push(parsed.data.lastKnownLocationText.trim());
    }
    if (parsed.data.locationLabel) {
      sets.push('location_label = ?');
      vals.push(parsed.data.locationLabel);
    }
    if (parsed.data.uncertaintyLevel) {
      sets.push('uncertainty_level = ?');
      vals.push(parsed.data.uncertaintyLevel);
    }
    if (parsed.data.unknowns) {
      sets.push('unknowns_json = ?');
      vals.push(JSON.stringify(parsed.data.unknowns));
    }
    vals.push(current.id);
    db.prepare(`UPDATE cases SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

    addCaseEvent(db, {
      caseId: current.id,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'case_updated',
      summary: parsed.data.status
        ? `Case status transitioned from ${current.status} to ${parsed.data.status}.`
        : 'Case details updated.',
      relatedResourceType: 'case',
      relatedResourceId: current.id,
    });

    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: 'Updated case',
      resourceType: 'case',
      resourceId: current.case_reference,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
    });

    publishRealtimeEvent({
      type: 'case_updated',
      caseId: current.id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { caseId: current.id, status: parsed.data.status || current.status },
    });

    sendOk(res, { id: current.id, updated: true });
  });

  // ── Structured Case Resolution / Closure (Supervisor / Admin Only) ────────
  router.post('/cases/:caseId/close', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        outcome: z.enum(['resolved', 'closed']).default('closed'),
        closureReason: z.string().min(5).max(1000),
        verificationSummary: z.string().max(1500).optional(),
        publicUpdateNote: z.string().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Provide a clear closure reason (minimum 5 characters).');
      return;
    }

    const current = db
      .prepare(
        'SELECT id, case_reference, report_id, status, assigned_responder_id, public_updates_json, category FROM cases WHERE id = ?',
      )
      .get(req.params.caseId) as
      | {
          id: string;
          case_reference: string;
          report_id: string | null;
          status: string;
          assigned_responder_id: string | null;
          public_updates_json: string;
          category: string;
        }
      | undefined;

    if (!current) {
      sendError(res, 404, 'NOT_FOUND', 'Case not found.');
      return;
    }
    if (current.status === 'closed' && parsed.data.outcome === 'closed') {
      sendError(res, 409, 'ALREADY_CLOSED', 'This case is already closed.');
      return;
    }
    if (parsed.data.outcome === 'resolved' && current.status === 'closed') {
      sendError(res, 400, 'INVALID_TRANSITION', 'Reopen a closed case before marking it resolved.');
      return;
    }

    const ts = nowIso();
    const cleanReason = parsed.data.closureReason.trim();
    const cleanVerify = (parsed.data.verificationSummary || '').trim() || null;
    const isPerson = !String(current.category || '').includes('vehicle') &&
      !String(current.category || '').includes('property') &&
      !String(current.category || '').includes('document');
    const defaultPublicNote =
      parsed.data.outcome === 'resolved'
        ? isPerson
          ? 'Case Update: The person reported in your case has been verified as found. Your case has been marked as resolved.'
          : 'Case Update: Your case has been verified and marked as resolved.'
        : 'Case Update: Your case has been formally closed following authorized review.';
    const safePublicNote = sanitizePublicAnnouncementText(
      parsed.data.publicUpdateNote?.trim() || defaultPublicNote,
    ).text;

    const existingUpdates = (() => {
      try {
        const arr = JSON.parse(current.public_updates_json || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    })();
    existingUpdates.push({ timestamp: ts, message: safePublicNote });

    withTransaction(db, () => {
      db.prepare(
        `UPDATE cases
         SET status = ?,
             closure_reason = ?,
             verification_summary = COALESCE(?, verification_summary),
             resolved_at = CASE WHEN ? = 'resolved' THEN COALESCE(resolved_at, ?) ELSE resolved_at END,
             closed_at = CASE WHEN ? = 'closed' THEN ? ELSE closed_at END,
             closed_by = ?,
             public_updates_json = ?,
             photo_public_consent = 0,
             updated_at = ?,
             version = version + 1
         WHERE id = ?`,
      ).run(
        parsed.data.outcome,
        cleanReason,
        cleanVerify,
        parsed.data.outcome,
        ts,
        parsed.data.outcome,
        ts,
        user.id,
        JSON.stringify(existingUpdates),
        ts,
        current.id,
      );

      if (current.report_id) {
        db.prepare(
          `UPDATE reports
           SET status = ?,
               public_status_note = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(
          parsed.data.outcome === 'closed' ? 'closed' : 'under_review',
          safePublicNote,
          ts,
          current.report_id,
        );
      }

      addCaseEvent(db, {
        caseId: current.id,
        actorId: user.id,
        actorLabel: user.fullName,
        eventType: parsed.data.outcome === 'resolved' ? 'case_resolved' : 'case_closed',
        summary: `${parsed.data.outcome === 'resolved' ? 'Case marked resolved' : 'Case closed'} by ${user.fullName}. Reason: ${cleanReason}`,
        relatedResourceType: 'case',
        relatedResourceId: current.id,
      });

      writeAudit(db, {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: parsed.data.outcome === 'resolved' ? 'Resolved case' : 'Closed case',
        resourceType: 'case',
        resourceId: current.case_reference,
        outcome: 'updated',
        requestId: (req as RequestWithAuth).requestId,
        metadata: { outcome: parsed.data.outcome, closureReason: cleanReason },
      });
    });

    const notifTitle =
      parsed.data.outcome === 'resolved'
        ? `Case Resolved: ${current.case_reference}`
        : `Case Closed: ${current.case_reference}`;
    const notifBody = `${safePublicNote} (Action by ${user.fullName})`;

    if (current.assigned_responder_id && current.assigned_responder_id !== user.id) {
      db.prepare(
        `INSERT INTO notifications (id, recipient_id, type, title, message, resource_type, resource_id, created_at)
         VALUES (?, ?, 'case_lifecycle', ?, ?, 'case', ?, ?)`,
      ).run(crypto.randomUUID(), current.assigned_responder_id, notifTitle, notifBody, current.id, ts);
    }
    createNotificationsForRoles(db, {
      roles: ['supervisor', 'admin'],
      type: 'case_lifecycle',
      title: notifTitle,
      message: notifBody,
      resourceType: 'case',
      resourceId: current.id,
      excludeUserId: user.id,
    });

    publishRealtimeEvent({
      type: 'case_updated',
      caseId: current.id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { caseId: current.id, status: parsed.data.outcome },
    });

    sendOk(res, {
      id: current.id,
      caseReference: current.case_reference,
      status: parsed.data.outcome,
      closureReason: cleanReason,
      verificationSummary: cleanVerify,
      publicUpdateNote: safePublicNote,
      closedAt: parsed.data.outcome === 'closed' ? ts : null,
      resolvedAt: parsed.data.outcome === 'resolved' ? ts : null,
    });
  });

  // ── Audited Case Reopen (Supervisor / Admin Only) ─────────────────────────
  router.post('/cases/:caseId/reopen', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        reopenReason: z.string().min(5).max(1000),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Provide a reason to reopen this case (minimum 5 characters).');
      return;
    }

    const current = db
      .prepare('SELECT id, case_reference, report_id, status, assigned_responder_id, public_updates_json FROM cases WHERE id = ?')
      .get(req.params.caseId) as
      | {
          id: string;
          case_reference: string;
          report_id: string | null;
          status: string;
          assigned_responder_id: string | null;
          public_updates_json: string;
        }
      | undefined;

    if (!current) {
      sendError(res, 404, 'NOT_FOUND', 'Case not found.');
      return;
    }
    if (current.status !== 'closed' && current.status !== 'resolved') {
      sendError(res, 400, 'INVALID_TRANSITION', 'Only resolved or closed cases can be reopened.');
      return;
    }

    const ts = nowIso();
    const reason = parsed.data.reopenReason.trim();
    const safePublicNote = 'Case Update: This case has been reopened for further authorized review.';
    const existingUpdates = (() => {
      try {
        const arr = JSON.parse(current.public_updates_json || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    })();
    existingUpdates.push({ timestamp: ts, message: safePublicNote });

    withTransaction(db, () => {
      db.prepare(
        `UPDATE cases
         SET status = 'active',
             reopened_at = ?,
             reopened_by = ?,
             reopen_reason = ?,
             public_updates_json = ?,
             updated_at = ?,
             version = version + 1
         WHERE id = ?`,
      ).run(ts, user.id, reason, JSON.stringify(existingUpdates), ts, current.id);

      if (current.report_id) {
        db.prepare(
          `UPDATE reports SET status = 'under_review', public_status_note = ?, updated_at = ? WHERE id = ?`,
        ).run(safePublicNote, ts, current.report_id);
      }

      addCaseEvent(db, {
        caseId: current.id,
        actorId: user.id,
        actorLabel: user.fullName,
        eventType: 'case_reopened',
        summary: `Case reopened by ${user.fullName}. Reason: ${reason}`,
        relatedResourceType: 'case',
        relatedResourceId: current.id,
      });

      writeAudit(db, {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: 'Reopened case',
        resourceType: 'case',
        resourceId: current.case_reference,
        outcome: 'updated',
        requestId: (req as RequestWithAuth).requestId,
        metadata: { previousStatus: current.status, reopenReason: reason },
      });
    });

    if (current.assigned_responder_id && current.assigned_responder_id !== user.id) {
      db.prepare(
        `INSERT INTO notifications (id, recipient_id, type, title, message, resource_type, resource_id, created_at)
         VALUES (?, ?, 'case_lifecycle', ?, ?, 'case', ?, ?)`,
      ).run(
        crypto.randomUUID(),
        current.assigned_responder_id,
        `Case Reopened: ${current.case_reference}`,
        `Reopened by ${user.fullName}: ${reason}`,
        current.id,
        ts,
      );
    }

    publishRealtimeEvent({
      type: 'case_updated',
      caseId: current.id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { caseId: current.id, status: 'active' },
    });

    sendOk(res, { id: current.id, status: 'active', reopenedAt: ts, reopenReason: reason });
  });

  router.get('/cases/:caseId/timeline', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const rows = db
      .prepare('SELECT * FROM case_events WHERE case_id = ? ORDER BY created_at DESC')
      .all(req.params.caseId);
    sendOk(res, rows);
  });

  router.get('/cases/:caseId/sightings', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const rows = db
      .prepare(
        `SELECT s.id, s.case_id, s.report_id, s.finder_name, s.finder_contact, s.location_text, s.sighting_time_text,
                s.description, s.latitude, s.longitude, s.photo_path, s.verification_status, s.review_notes, s.reviewed_at,
                p.full_name as reviewed_by_name,
                s.whatsapp_initiated_at, s.call_initiated_at, s.created_at, s.updated_at
         FROM sightings s
         LEFT JOIN profiles p ON p.id = s.reviewed_by
         WHERE s.case_id = ?
         ORDER BY s.created_at DESC`,
      )
      .all(req.params.caseId) as any[];
    sendOk(
      res,
      rows.map(({ photo_path, ...rest }) => ({
        ...rest,
        has_photo: Boolean(resolveStoredPhotoFile(photo_path)),
      })),
    );
  });

  // Authenticated sighting photo fetch (responder/supervisor/admin with case access check)
  router.get('/sightings/:sightingId/photo', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const row = db
      .prepare('SELECT case_id, photo_path, photo_mime_type FROM sightings WHERE id = ? LIMIT 1')
      .get(req.params.sightingId) as
      | { case_id: string; photo_path: string | null; photo_mime_type: string | null }
      | undefined;
    if (!row) {
      sendError(res, 404, 'NOT_FOUND', 'Sighting not found.');
      return;
    }
    if (!canAccessCase(db, user, row.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const file = resolveStoredPhotoFile(row.photo_path);
    if (!file) {
      sendError(res, 404, 'PHOTO_NOT_FOUND', 'No sighting photo attached.');
      return;
    }
    res.setHeader('Content-Type', row.photo_mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.sendFile(file);
  });

  // Responder / Supervisor triage for public sightings
  router.patch('/sightings/:sightingId/review', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const sighting = db
      .prepare('SELECT id, case_id, location_text, verification_status FROM sightings WHERE id = ?')
      .get(req.params.sightingId) as
      | { id: string; case_id: string | null; location_text: string; verification_status: string }
      | undefined;
    if (!sighting) {
      sendError(res, 404, 'NOT_FOUND', 'Sighting not found.');
      return;
    }
    if (sighting.case_id && !canAccessCase(db, user, sighting.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const parsed = z
      .object({
        verificationStatus: z.enum(['unverified', 'under_review', 'verified', 'dismissed']),
        reviewNotes: z.string().max(600).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid verification status is required.');
      return;
    }
    const ts = nowIso();
    db.prepare(
      `UPDATE sightings
       SET verification_status = ?, review_notes = coalesce(?, review_notes), reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(parsed.data.verificationStatus, parsed.data.reviewNotes?.trim() || null, user.id, ts, ts, sighting.id);

    if (sighting.case_id) {
      addCaseEvent(db, {
        caseId: sighting.case_id,
        actorId: user.id,
        actorLabel: user.fullName,
        eventType: 'sighting_reviewed',
        summary: `Sighting near ${sighting.location_text} marked "${parsed.data.verificationStatus.replace(/_/g, ' ')}" by ${user.fullName}.`,
        relatedResourceType: 'sighting',
        relatedResourceId: sighting.id,
      });
      publishRealtimeEvent({
        type: 'evidence_updated',
        caseId: sighting.case_id,
        roles: ['responder', 'supervisor', 'admin'],
        payload: { sightingId: sighting.id, status: parsed.data.verificationStatus },
      });
    }

    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: `Reviewed public sighting (${parsed.data.verificationStatus})`,
      resourceType: 'sighting',
      resourceId: sighting.id,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
    });

    sendOk(res, { id: sighting.id, verification_status: parsed.data.verificationStatus });
  });

  // ── EVIDENCE & PRIVATE ATTACHMENTS ──────────────────────────────────────────

  router.get('/cases/:caseId/evidence', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const items = db
      .prepare(
        `SELECT e.*, p.full_name as reviewed_by_name
         FROM evidence e LEFT JOIN profiles p ON p.id = e.reviewed_by
         WHERE e.case_id = ? ORDER BY e.submitted_at DESC`,
      )
      .all(req.params.caseId) as any[];

    const attachmentsStmt = db.prepare(
      'SELECT id, original_filename, mime_type, size_bytes, created_at FROM attachments WHERE evidence_id = ?',
    );
    const enriched = items.map((e) => ({
      ...e,
      attachments: attachmentsStmt.all(e.id),
    }));
    sendOk(res, enriched);
  });

  router.post(
    '/cases/:caseId/evidence',
    requireAuth,
    requireRoles('responder', 'supervisor', 'admin'),
    upload.single('file'),
    (req, res) => {
      const user = (req as RequestWithAuth).user!;
      const db = getDb();
      if (!canAccessCase(db, user, req.params.caseId)) {
        sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
        return;
      }
      const parsed = z
        .object({
          sourceType: z.enum(['family_report', 'witness_statement', 'hospital_log', 'transit_receipt', 'shelter_check', 'partner_referral', 'follow_up']),
          sourceLabel: z.string().min(2).max(160),
          title: z.string().min(2).max(200),
          description: z.string().min(3).max(2000),
          observationAt: z.string().max(80).optional(),
          reliabilityNote: z.string().max(120).optional(),
          locationLabel: z.enum(['reported', 'approximate', 'verified', 'unknown']).default('reported'),
          latitude: z.coerce.number().min(-90).max(90).optional(),
          longitude: z.coerce.number().min(-180).max(180).optional(),
          uncertaintyRadiusM: z.coerce.number().int().min(10).max(25000).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Invalid evidence fields.');
        return;
      }

      const id = crypto.randomUUID();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO evidence
          (id, case_id, source_type, source_label, source_user_id, title, description, observation_at, submitted_at, reliability_note, verification_status, location_label, latitude, longitude, uncertainty_radius_m, is_synthetic, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        id,
        req.params.caseId,
        parsed.data.sourceType,
        parsed.data.sourceLabel.trim(),
        user.id,
        parsed.data.title.trim(),
        parsed.data.description.trim(),
        parsed.data.observationAt || null,
        ts,
        parsed.data.reliabilityNote?.trim() || 'Unassessed',
        parsed.data.locationLabel,
        parsed.data.latitude ?? null,
        parsed.data.longitude ?? null,
        parsed.data.uncertaintyRadiusM ?? 200,
        ts,
        ts,
      );

      let savedAttachment = null;
      if (req.file) {
        savedAttachment = savePrivateAttachment(req.file, {
          caseId: req.params.caseId,
          evidenceId: id,
          uploadedBy: user.id,
        });
        if (!savedAttachment) {
          sendError(res, 400, 'INVALID_FILE_TYPE', 'Only verified PNG, JPEG, PDF, or plain-text files are permitted.');
          return;
        }
      }

      addCaseEvent(db, {
        caseId: req.params.caseId,
        actorId: user.id,
        actorLabel: user.fullName,
        eventType: 'evidence_submitted',
        summary: `Evidence added: ${parsed.data.title.trim()} (${parsed.data.sourceLabel.trim()}).`,
        relatedResourceType: 'evidence',
        relatedResourceId: id,
      });

      writeAudit(db, {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: 'Submitted evidence record',
        resourceType: 'evidence',
        resourceId: id,
        outcome: 'allowed',
        requestId: (req as RequestWithAuth).requestId,
      });

      publishRealtimeEvent({
        type: 'evidence_updated',
        caseId: req.params.caseId,
        roles: ['responder', 'supervisor', 'admin'],
        payload: { evidenceId: id },
      });

      sendOk(res, { id, attachment: savedAttachment }, 201);
    },
  );

  router.post('/evidence/:evidenceId/review', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const ev = db.prepare('SELECT id, case_id, title, verification_status FROM evidence WHERE id = ?').get(req.params.evidenceId) as
      | { id: string; case_id: string; title: string; verification_status: string }
      | undefined;
    if (!ev) {
      sendError(res, 404, 'NOT_FOUND', 'Evidence record not found.');
      return;
    }
    if (!canAccessCase(db, user, ev.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const parsed = z
      .object({
        verificationStatus: z.enum(['unreviewed', 'unverified', 'under_verification', 'verified', 'contradicted', 'rejected']),
        reviewNotes: z.string().max(1000).optional(),
        reliabilityNote: z.string().max(120).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid evidence review.');
      return;
    }
    if (parsed.data.verificationStatus !== ev.verification_status) {
      const allowed = EVIDENCE_TRANSITIONS[ev.verification_status] || [];
      if (!allowed.includes(parsed.data.verificationStatus)) {
        sendError(res, 400, 'INVALID_TRANSITION', `Cannot change evidence status from ${ev.verification_status} to ${parsed.data.verificationStatus}.`);
        return;
      }
    }

    const ts = nowIso();
    db.prepare(
      `UPDATE evidence
       SET verification_status = ?, review_notes = ?, reliability_note = coalesce(?, reliability_note),
           reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      parsed.data.verificationStatus,
      parsed.data.reviewNotes?.trim() || '',
      parsed.data.reliabilityNote?.trim() || null,
      user.id,
      ts,
      ts,
      ev.id,
    );

    addCaseEvent(db, {
      caseId: ev.case_id,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'evidence_reviewed',
      summary: `Evidence "${ev.title}" marked ${parsed.data.verificationStatus}.`,
      relatedResourceType: 'evidence',
      relatedResourceId: ev.id,
    });

    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: `Reviewed evidence (${parsed.data.verificationStatus})`,
      resourceType: 'evidence',
      resourceId: ev.id,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
    });

    publishRealtimeEvent({
      type: 'evidence_updated',
      caseId: ev.case_id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { evidenceId: ev.id, status: parsed.data.verificationStatus },
    });

    sendOk(res, { id: ev.id, verification_status: parsed.data.verificationStatus });
  });

  // Protected private file download (checks auth + path confinement + case access)
  router.get('/attachments/:attachmentId', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const row = db
      .prepare('SELECT id, case_id, storage_path, original_filename, mime_type FROM attachments WHERE id = ?')
      .get(req.params.attachmentId) as
      | { id: string; case_id: string | null; storage_path: string; original_filename: string; mime_type: string }
      | undefined;
    if (!row) {
      sendError(res, 404, 'NOT_FOUND', 'Attachment not found.');
      return;
    }
    if (row.case_id && !canAccessCase(db, user, row.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const resolved = path.resolve(CONFIG.privateStorageDir, path.basename(row.storage_path));
    if (!resolved.startsWith(CONFIG.privateStorageDir + path.sep) || !fs.existsSync(resolved)) {
      sendError(res, 404, 'FILE_MISSING', 'Attachment file unavailable.');
      return;
    }
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: 'Downloaded private attachment',
      resourceType: 'attachment',
      resourceId: row.id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
    });
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${row.original_filename.replace(/"/g, '')}"`);
    res.sendFile(resolved);
  });

  // ── REFERRALS (Cross-organization isolation enforced) ───────────────────────

  router.get('/referrals', requireAuth, requireRoles('responder', 'supervisor', 'admin', 'partner_user'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (user.role === 'partner_user') {
      if (!user.organizationId) {
        sendOk(res, []);
        return;
      }
      // Partners ONLY see their own org's referrals and approved status notes (+ consent-gated case photo flag)
      const rows = db
        .prepare(
          `SELECT r.id, r.organization_id, o.name as organization_name, r.related_case_reference,
                  r.direction, r.category, r.department, r.description, r.relevance_explanation,
                  r.observation_at, r.institution_location, r.status, r.approved_status_note,
                  r.created_at, r.updated_at,
                  c.status as case_status, c.photo_path as case_photo_path, c.photo_public_consent as case_photo_consent
           FROM referrals r
           JOIN organizations o ON o.id = r.organization_id
           LEFT JOIN cases c ON c.id = r.case_id OR (r.related_case_reference IS NOT NULL AND upper(c.case_reference) = upper(r.related_case_reference))
           WHERE r.organization_id = ?
           ORDER BY r.updated_at DESC`,
        )
        .all(user.organizationId) as any[];
      const activeStatuses = new Set(['submitted', 'under_review', 'active', 'awaiting_information']);
      sendOk(
        res,
        rows.map(({ case_status, case_photo_path, case_photo_consent, ...rest }) => ({
          ...rest,
          has_case_photo:
            activeStatuses.has(String(case_status || '')) &&
            Boolean(case_photo_consent) &&
            Boolean(resolveStoredPhotoFile(case_photo_path)),
        })),
      );
      return;
    }

    const caseId = String(req.query.caseId || '').trim();
    const rows = caseId
      ? db
          .prepare(
            `SELECT r.*, o.name as organization_name, o.verification_status as org_status
             FROM referrals r JOIN organizations o ON o.id = r.organization_id
             WHERE r.case_id = ? ORDER BY r.updated_at DESC`,
          )
          .all(caseId)
      : db
          .prepare(
            `SELECT r.*, o.name as organization_name, o.verification_status as org_status
             FROM referrals r JOIN organizations o ON o.id = r.organization_id
             ORDER BY r.updated_at DESC`,
          )
          .all();
    sendOk(res, rows);
  });

  // Consent-gated referral case photo endpoint (strictly org-scoped for partner_user)
  router.get('/referrals/:referralId/photo', requireAuth, requireRoles('responder', 'supervisor', 'admin', 'partner_user'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const row = db
      .prepare(
        `SELECT r.organization_id, c.id as case_id, c.status as case_status,
                c.photo_path, c.photo_mime_type, c.photo_public_consent
         FROM referrals r
         LEFT JOIN cases c ON c.id = r.case_id OR (r.related_case_reference IS NOT NULL AND upper(c.case_reference) = upper(r.related_case_reference))
         WHERE r.id = ?
         LIMIT 1`,
      )
      .get(req.params.referralId) as
      | {
          organization_id: string;
          case_id: string | null;
          case_status: string | null;
          photo_path: string | null;
          photo_mime_type: string | null;
          photo_public_consent: number | null;
        }
      | undefined;

    if (!row || !row.case_id) {
      sendError(res, 404, 'PHOTO_NOT_AVAILABLE', 'No case photo linked to this referral.');
      return;
    }
    if (user.role === 'partner_user') {
      const activeStatuses = new Set(['submitted', 'under_review', 'active', 'awaiting_information']);
      if (row.organization_id !== user.organizationId) {
        sendError(res, 403, 'FORBIDDEN', 'Unauthorized organization access.');
        return;
      }
      if (!row.photo_public_consent || !activeStatuses.has(String(row.case_status || ''))) {
        sendError(res, 403, 'PHOTO_RESTRICTED', 'Subject photo is not authorized for external partner display.');
        return;
      }
    } else if (!canAccessCase(db, user, row.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const file = resolveStoredPhotoFile(row.photo_path);
    if (!file) {
      sendError(res, 404, 'PHOTO_NOT_FOUND', 'Photo file is unavailable.');
      return;
    }
    res.setHeader('Content-Type', row.photo_mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.sendFile(file);
  });

  router.get('/referrals/:referralId', requireAuth, requireRoles('responder', 'supervisor', 'admin', 'partner_user'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const row = db
      .prepare(
        `SELECT r.*, o.name as organization_name,
                c.status as case_status, c.photo_path as case_photo_path, c.photo_public_consent as case_photo_consent
         FROM referrals r
         JOIN organizations o ON o.id = r.organization_id
         LEFT JOIN cases c ON c.id = r.case_id OR (r.related_case_reference IS NOT NULL AND upper(c.case_reference) = upper(r.related_case_reference))
         WHERE r.id = ?`,
      )
      .get(req.params.referralId) as any;
    if (!row) {
      sendError(res, 404, 'NOT_FOUND', 'Referral not found.');
      return;
    }
    if (user.role === 'partner_user' && row.organization_id !== user.organizationId) {
      writeAudit(db, {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: 'Blocked cross-organization referral access',
        resourceType: 'referral',
        resourceId: req.params.referralId,
        outcome: 'denied',
        requestId: (req as RequestWithAuth).requestId,
      });
      sendError(res, 403, 'FORBIDDEN', 'You may only access referrals belonging to your own verified institution.');
      return;
    }
    if (user.role === 'partner_user') {
      const activeStatuses = new Set(['submitted', 'under_review', 'active', 'awaiting_information']);
      sendOk(res, {
        id: row.id,
        organization_id: row.organization_id,
        organization_name: row.organization_name,
        related_case_reference: row.related_case_reference,
        direction: row.direction,
        category: row.category,
        description: row.description,
        institution_location: row.institution_location,
        status: row.status,
        approved_status_note: row.approved_status_note,
        updated_at: row.updated_at,
        has_case_photo:
          activeStatuses.has(String(row.case_status || '')) &&
          Boolean(row.case_photo_consent) &&
          Boolean(resolveStoredPhotoFile(row.case_photo_path)),
      });
      return;
    }
    sendOk(res, row);
  });

  router.post('/referrals', requireAuth, requireRoles('responder', 'supervisor', 'admin', 'partner_user'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();

    const parsed = z
      .object({
        organizationId: z.string().optional(),
        caseId: z.string().optional(),
        relatedCaseReference: z.string().max(80).optional(),
        category: z.string().min(2).max(100),
        department: z.string().max(120).optional(),
        authorizedContact: z.string().max(160).optional(),
        description: z.string().min(5).max(2000),
        relevanceExplanation: z.string().max(800).optional(),
        observationAt: z.string().max(80).optional(),
        institutionLocation: z.string().min(2).max(240),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid referral submission.');
      return;
    }

    // Never trust browser-supplied org ID for partner users
    const orgId = user.role === 'partner_user' ? user.organizationId : parsed.data.organizationId;
    if (!orgId) {
      sendError(res, 400, 'ORG_REQUIRED', 'An organization must be specified.');
      return;
    }
    const org = db
      .prepare('SELECT id, name, verification_status FROM organizations WHERE id = ?')
      .get(orgId) as { id: string; name: string; verification_status: string } | undefined;
    if (!org) {
      sendError(res, 404, 'ORG_NOT_FOUND', 'Organization not found.');
      return;
    }
    if (org.verification_status !== 'verified') {
      writeAudit(db, {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: 'Blocked referral from unverified institution',
        resourceType: 'organization',
        resourceId: org.id,
        outcome: 'denied',
        requestId: (req as RequestWithAuth).requestId,
      });
      sendError(res, 403, 'ORG_NOT_VERIFIED', `Institution "${org.name}" is ${org.verification_status} and cannot submit referrals until verified by a supervisor.`);
      return;
    }

    const direction = user.role === 'partner_user' ? 'inbound' : 'outbound';
    let linkedCaseId = user.role === 'partner_user' ? null : parsed.data.caseId || null;
    if (user.role === 'partner_user' && parsed.data.relatedCaseReference) {
      const found = db
        .prepare('SELECT id FROM cases WHERE upper(case_reference) = upper(?)')
        .get(parsed.data.relatedCaseReference.trim()) as { id: string } | undefined;
      linkedCaseId = found?.id ?? null;
    }

    const id = crypto.randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO referrals
        (id, organization_id, submitted_by, case_id, related_case_reference, direction, category, department, authorized_contact, description, relevance_explanation, observation_at, institution_location, status, approved_status_note, is_synthetic, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', 'Submitted and queued for authorized responder review.', 0, ?, ?)`,
    ).run(
      id,
      org.id,
      user.id,
      linkedCaseId,
      parsed.data.relatedCaseReference?.trim() || null,
      direction,
      parsed.data.category.trim(),
      parsed.data.department?.trim() || '',
      parsed.data.authorizedContact?.trim() || user.email,
      parsed.data.description.trim(),
      parsed.data.relevanceExplanation?.trim() || '',
      parsed.data.observationAt || null,
      parsed.data.institutionLocation.trim(),
      ts,
      ts,
    );

    if (linkedCaseId) {
      addCaseEvent(db, {
        caseId: linkedCaseId,
        actorId: user.id,
        actorLabel: org.name,
        eventType: 'referral_created',
        summary: `${direction === 'inbound' ? 'Inbound' : 'Outbound'} referral (${parsed.data.category}) logged with ${org.name}.`,
        relatedResourceType: 'referral',
        relatedResourceId: id,
      });
    }

    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: `Created ${direction} referral`,
      resourceType: 'referral',
      resourceId: id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
    });

    publishRealtimeEvent({
      type: 'referral_updated',
      caseId: linkedCaseId ?? undefined,
      organizationId: org.id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { referralId: id, status: 'submitted' },
    });

    sendOk(res, { id, status: 'submitted' }, 201);
  });

  router.post('/referrals/:referralId/review', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const ref = db.prepare('SELECT id, organization_id, case_id, status FROM referrals WHERE id = ?').get(req.params.referralId) as
      | { id: string; organization_id: string; case_id: string | null; status: string }
      | undefined;
    if (!ref) {
      sendError(res, 404, 'NOT_FOUND', 'Referral not found.');
      return;
    }
    const parsed = z
      .object({
        status: z.enum(['submitted', 'under_review', 'more_information_requested', 'accepted_for_verification', 'rejected', 'closed']),
        reviewNotes: z.string().max(1000).optional(),
        approvedStatusNote: z.string().max(400).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid referral review.');
      return;
    }
    if (parsed.data.status !== ref.status && !(REFERRAL_TRANSITIONS[ref.status] || []).includes(parsed.data.status)) {
      sendError(res, 400, 'INVALID_TRANSITION', `Cannot transition referral from ${ref.status} to ${parsed.data.status}.`);
      return;
    }
    const ts = nowIso();
    db.prepare(
      `UPDATE referrals SET status = ?, review_notes = ?, approved_status_note = coalesce(?, approved_status_note),
              reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
    ).run(
      parsed.data.status,
      parsed.data.reviewNotes?.trim() || '',
      parsed.data.approvedStatusNote?.trim() || `Status updated to ${parsed.data.status.replace(/_/g, ' ')}.`,
      user.id,
      ts,
      ts,
      ref.id,
    );

    publishRealtimeEvent({
      type: 'referral_updated',
      caseId: ref.case_id ?? undefined,
      organizationId: ref.organization_id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { referralId: ref.id, status: parsed.data.status },
    });

    sendOk(res, { id: ref.id, status: parsed.data.status });
  });

  // ── TASKS ───────────────────────────────────────────────────────────────────

  router.get('/tasks', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const db = getDb();
    const caseId = String(req.query.caseId || '').trim();
    const rows = (
      caseId
        ? db
            .prepare(
              `SELECT t.*, p.full_name as assigned_to_name
               FROM verification_tasks t LEFT JOIN profiles p ON p.id = t.assigned_to
               WHERE t.case_id = ? ORDER BY t.created_at DESC`,
            )
            .all(caseId)
        : db
            .prepare(
              `SELECT t.*, p.full_name as assigned_to_name
               FROM verification_tasks t LEFT JOIN profiles p ON p.id = t.assigned_to
               ORDER BY t.created_at DESC`,
            )
            .all()
    ).map((t: any) => ({
      ...t,
      supporting_evidence_ids: JSON.parse(t.supporting_evidence_ids_json || '[]'),
    }));
    sendOk(res, rows);
  });

  router.post('/tasks', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        caseId: z.string().min(1),
        title: z.string().min(2).max(200),
        description: z.string().max(1000).default(''),
        priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
        priorityReason: z.string().max(400).default('Queued during responder review.'),
        supportingEvidenceIds: z.array(z.string()).default([]),
        approvalLevel: z.enum(['none', 'supervisor', 'two_person']).default('none'),
        completionCriteria: z.string().max(400).default(''),
        sourceAgentRunId: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid task payload.');
      return;
    }
    if (!canAccessCase(db, user, parsed.data.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const id = crypto.randomUUID();
    const ts = nowIso();
    const initialStatus = parsed.data.approvalLevel === 'none' ? 'assigned' : 'pending_approval';
    db.prepare(
      `INSERT INTO verification_tasks
        (id, case_id, title, description, priority, priority_reason, supporting_evidence_ids_json, required_role, approval_level, completion_criteria, status, assigned_to, created_by, source_agent_run_id, is_synthetic, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'responder', ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      parsed.data.caseId,
      parsed.data.title.trim(),
      parsed.data.description.trim(),
      parsed.data.priority,
      parsed.data.priorityReason.trim(),
      JSON.stringify(parsed.data.supportingEvidenceIds),
      parsed.data.approvalLevel,
      parsed.data.completionCriteria.trim(),
      initialStatus,
      user.id,
      user.id,
      parsed.data.sourceAgentRunId ?? null,
      ts,
      ts,
    );

    addCaseEvent(db, {
      caseId: parsed.data.caseId,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'task_created',
      summary: `Verification task added: ${parsed.data.title.trim()} (${parsed.data.priority}).`,
      relatedResourceType: 'task',
      relatedResourceId: id,
    });

    publishRealtimeEvent({
      type: 'task_updated',
      caseId: parsed.data.caseId,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { taskId: id, status: initialStatus },
    });

    sendOk(res, { id, status: initialStatus }, 201);
  });

  router.patch('/tasks/:taskId', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const task = db.prepare('SELECT id, case_id, title, status, approval_level FROM verification_tasks WHERE id = ?').get(req.params.taskId) as
      | { id: string; case_id: string; title: string; status: string; approval_level: string }
      | undefined;
    if (!task) {
      sendError(res, 404, 'NOT_FOUND', 'Task not found.');
      return;
    }
    const parsed = z
      .object({
        status: z.enum(['proposed', 'pending_approval', 'approved', 'assigned', 'in_progress', 'completed', 'rejected', 'cancelled', 'blocked']).optional(),
        completionNotes: z.string().max(1000).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid task update.');
      return;
    }
    if (parsed.data.status && parsed.data.status !== task.status) {
      if (!(TASK_TRANSITIONS[task.status] || []).includes(parsed.data.status)) {
        sendError(res, 400, 'INVALID_TRANSITION', `Cannot move task from ${task.status} to ${parsed.data.status}.`);
        return;
      }
      if (parsed.data.status === 'approved' && task.approval_level !== 'none' && user.role === 'responder') {
        sendError(res, 403, 'APPROVAL_REQUIRED', 'Tasks requiring approval must be approved through the Supervisor queue.');
        return;
      }
    }

    const ts = nowIso();
    db.prepare(
      `UPDATE verification_tasks SET status = coalesce(?, status), completion_notes = coalesce(?, completion_notes),
              completed_by = CASE WHEN ? = 'completed' THEN ? ELSE completed_by END,
              completed_at = CASE WHEN ? = 'completed' THEN ? ELSE completed_at END,
              updated_at = ?
       WHERE id = ?`,
    ).run(
      parsed.data.status ?? null,
      parsed.data.completionNotes ?? null,
      parsed.data.status ?? null,
      user.id,
      parsed.data.status ?? null,
      ts,
      ts,
      task.id,
    );

    if (parsed.data.status) {
      addCaseEvent(db, {
        caseId: task.case_id,
        actorId: user.id,
        actorLabel: user.fullName,
        eventType: 'task_updated',
        summary: `Task "${task.title}" moved to ${parsed.data.status.replace(/_/g, ' ')}.`,
        relatedResourceType: 'task',
        relatedResourceId: task.id,
      });
    }

    publishRealtimeEvent({
      type: 'task_updated',
      caseId: task.case_id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { taskId: task.id, status: parsed.data.status || task.status },
    });

    sendOk(res, { id: task.id, status: parsed.data.status || task.status });
  });

  // ── APPROVALS (Transactional Two-Person Separation of Duties) ───────────────

  router.get('/approvals', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const db = getDb();
    const caseId = String(req.query.caseId || '').trim();
    const rows = (
      caseId
        ? db
            .prepare(
              `SELECT a.*, p.full_name as requested_by_name, c.case_reference
               FROM approval_requests a
               LEFT JOIN profiles p ON p.id = a.requested_by
               LEFT JOIN cases c ON c.id = a.case_id
               WHERE a.case_id = ?
               ORDER BY a.created_at DESC`,
            )
            .all(caseId)
        : db
            .prepare(
              `SELECT a.*, p.full_name as requested_by_name, c.case_reference
               FROM approval_requests a
               LEFT JOIN profiles p ON p.id = a.requested_by
               LEFT JOIN cases c ON c.id = a.case_id
               ORDER BY a.created_at DESC`,
            )
            .all()
    ) as any[];

    const decStmt = db.prepare(
      `SELECT d.*, p.full_name as approver_name, p.role as approver_role
       FROM approval_decisions d JOIN profiles p ON p.id = d.approver_id
       WHERE d.approval_request_id = ? ORDER BY d.decided_at ASC`,
    );

    sendOk(
      res,
      rows.map((a) => ({
        ...a,
        evidence_references: JSON.parse(a.evidence_references_json || '[]'),
        decisions: decStmt.all(a.id),
      })),
    );
  });

  router.post('/approvals', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        caseId: z.string().min(1),
        resourceType: z.enum(['task', 'case_action', 'public_advisory', 'referral_share', 'case_closure', 'evidence_escalation']),
        resourceId: z.string().min(1),
        requestedAction: z.string().min(3).max(200),
        reason: z.string().min(3).max(1000),
        evidenceReferences: z.array(z.string()).default([]),
        sensitivityLevel: z.enum(['moderate', 'high', 'critical']).default('high'),
        requiredApprovals: z.union([z.literal(1), z.literal(2)]).default(2),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid approval request.');
      return;
    }
    const id = crypto.randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO approval_requests
        (id, case_id, resource_type, resource_id, requested_action, reason, evidence_references_json, sensitivity_level, required_approvals, status, version, requested_by, is_synthetic, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, 0, ?, ?)`,
    ).run(
      id,
      parsed.data.caseId,
      parsed.data.resourceType,
      parsed.data.resourceId,
      parsed.data.requestedAction.trim(),
      parsed.data.reason.trim(),
      JSON.stringify(parsed.data.evidenceReferences),
      parsed.data.sensitivityLevel,
      parsed.data.requiredApprovals,
      user.id,
      ts,
      ts,
    );

    addCaseEvent(db, {
      caseId: parsed.data.caseId,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'approval_requested',
      summary: `Approval requested: ${parsed.data.requestedAction.trim()} (${parsed.data.requiredApprovals} distinct signature(s) required).`,
      relatedResourceType: 'approval_request',
      relatedResourceId: id,
    });

    createNotificationsForRoles(db, {
      roles: ['supervisor', 'admin'],
      type: 'approval_requested',
      title: `Approval requested: ${parsed.data.resourceType.replace(/_/g, ' ')}`,
      message: `${user.fullName} requested "${parsed.data.requestedAction.trim()}" (${parsed.data.requiredApprovals} distinct approval(s) required).`,
      resourceType: 'approval_request',
      resourceId: id,
      excludeUserId: user.id,
    });

    publishRealtimeEvent({
      type: 'approval_updated',
      caseId: parsed.data.caseId,
      roles: ['supervisor', 'admin', 'responder'],
      payload: { approvalId: id, status: 'pending' },
    });

    sendOk(res, { id, status: 'pending' }, 201);
  });

  router.post('/approvals/:approvalId/decisions', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        decision: z.enum(['approved', 'rejected', 'changes_requested']),
        reason: z.string().min(3).max(1000),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Decision and rationale (min 3 characters) are required.');
      return;
    }

    try {
      const outcome = withTransaction(db, () => {
        const app = db
          .prepare('SELECT * FROM approval_requests WHERE id = ?')
          .get(req.params.approvalId) as any;
        if (!app) {
          return { error: [404, 'NOT_FOUND', 'Approval request not found.'] as const };
        }
        if (app.status !== 'pending') {
          return { error: [409, 'ALREADY_DECIDED', `This request is already ${app.status} and cannot be altered.`] as const };
        }
        // Separation of duties check 1: requester cannot approve own request
        if (app.requested_by === user.id) {
          writeAudit(db, {
            actorId: user.id,
            actorLabel: user.fullName,
            actorRole: user.role,
            action: 'Blocked self-approval attempt',
            resourceType: 'approval_request',
            resourceId: app.id,
            outcome: 'denied',
            requestId: (req as RequestWithAuth).requestId,
          });
          return { error: [403, 'SELF_APPROVAL_BLOCKED', 'Separation of duties violation: the requester cannot approve their own request.'] as const };
        }
        // Separation of duties check 2: same approver cannot occupy both slots
        const existingDec = db
          .prepare('SELECT id FROM approval_decisions WHERE approval_request_id = ? AND approver_id = ?')
          .get(app.id, user.id);
        if (existingDec) {
          writeAudit(db, {
            actorId: user.id,
            actorLabel: user.fullName,
            actorRole: user.role,
            action: 'Blocked duplicate approver attempt (two-person rule)',
            resourceType: 'approval_request',
            resourceId: app.id,
            outcome: 'denied',
            requestId: (req as RequestWithAuth).requestId,
          });
          return { error: [409, 'DUPLICATE_APPROVER', 'Two-person approval requires a second distinct supervisor. You have already recorded a decision on this request.'] as const };
        }

        const ts = nowIso();
        db.prepare(
          `INSERT INTO approval_decisions (id, approval_request_id, approver_id, decision, reason, decided_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(crypto.randomUUID(), app.id, user.id, parsed.data.decision, parsed.data.reason.trim(), ts);

        const approvedCount = (
          db.prepare(`SELECT COUNT(*) as c FROM approval_decisions WHERE approval_request_id = ? AND decision = 'approved'`).get(app.id) as { c: number }
        ).c;

        const nextStatus =
          parsed.data.decision === 'rejected'
            ? 'rejected'
            : parsed.data.decision === 'changes_requested'
              ? 'changes_requested'
              : approvedCount >= app.required_approvals
                ? 'approved'
                : 'pending';

        db.prepare('UPDATE approval_requests SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, ts, app.id);

        // Close the loop: approved public advisories append a sanitized update visible on family status lookup
        if (nextStatus === 'approved' && app.resource_type === 'public_advisory' && app.case_id) {
          const caseRow = db
            .prepare('SELECT public_updates_json FROM cases WHERE id = ?')
            .get(app.case_id) as { public_updates_json: string } | undefined;
          if (caseRow) {
            const updates = JSON.parse(caseRow.public_updates_json || '[]') as { timestamp: string; message: string }[];
            updates.push({
              timestamp: ts,
              message: `Supervisor-approved update: ${app.requested_action}`,
            });
            db.prepare('UPDATE cases SET public_updates_json = ?, updated_at = ? WHERE id = ?').run(
              JSON.stringify(updates.slice(-20)),
              ts,
              app.case_id,
            );
          }
        }

        if (app.case_id) {
          addCaseEvent(db, {
            caseId: app.case_id,
            actorId: user.id,
            actorLabel: user.fullName,
            eventType: 'approval_decision',
            summary: `${user.fullName} recorded "${parsed.data.decision}" (${approvedCount}/${app.required_approvals} approvals). Status: ${nextStatus}.`,
            relatedResourceType: 'approval_request',
            relatedResourceId: app.id,
          });
        }

        writeAudit(db, {
          actorId: user.id,
          actorLabel: user.fullName,
          actorRole: user.role,
          action: `Recorded approval decision (${parsed.data.decision}, ${approvedCount}/${app.required_approvals})`,
          resourceType: 'approval_request',
          resourceId: app.id,
          outcome: 'allowed',
          requestId: (req as RequestWithAuth).requestId,
        });

        return { id: app.id, status: nextStatus, approvedCount, requiredApprovals: app.required_approvals, caseId: app.case_id };
      });

      if ('error' in outcome && outcome.error) {
        const [status, code, msg] = outcome.error;
        sendError(res, status, code, msg);
        return;
      }

      publishRealtimeEvent({
        type: 'approval_updated',
        caseId: outcome.caseId ?? undefined,
        roles: ['supervisor', 'admin', 'responder'],
        payload: { approvalId: outcome.id, status: outcome.status, approvedCount: outcome.approvedCount },
      });

      sendOk(res, outcome);
    } catch {
      sendError(res, 500, 'TRANSACTION_ERROR', 'Failed to record approval decision.');
    }
  });

  // ── AGENTIC AI ORCHESTRATION ────────────────────────────────────────────────

  router.post('/cases/:caseId/agent-runs', requireAuth, requireRoles('responder', 'supervisor', 'admin'), async (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const routeNodeSchema = z
      .object({
        provider: z.enum(['gemini', 'deepseek']).optional(),
        model: z.string().max(80).optional(),
      })
      .optional();

    const parsed = z
      .object({
        triggerType: z.enum(['new_report', 'new_evidence', 'new_referral', 'task_outcome', 'manual_reassessment']).default('manual_reassessment'),
        provider: z.enum(['gemini', 'deepseek']).optional(),
        model: z.string().max(80).optional(),
        consensusMode: z.boolean().optional(),
        engine: z.enum(['node', 'python']).optional(),
        agentRouting: z
          .object({
            intake: routeNodeSchema,
            evidence: routeNodeSchema,
            planning: routeNodeSchema,
          })
          .optional(),
      })
      .safeParse(req.body || {});
    const triggerType: AgentTrigger = parsed.success ? parsed.data.triggerType : 'manual_reassessment';
    const usePython =
      (parsed.success && parsed.data.engine === 'python') ||
      (process.env.USE_PYTHON_AGENTS === 'true' && !(parsed.success && parsed.data.engine === 'node'));

    try {
      const result = usePython
        ? await callPythonAgents<any>({
            action: 'run_workflow',
            databasePath: CONFIG.databasePath,
            caseId: req.params.caseId,
            triggerType,
            actor: user,
            requestId: (req as RequestWithAuth).requestId,
            preferredProvider: parsed.success ? parsed.data.provider : undefined,
            preferredModel: parsed.success ? parsed.data.model : undefined,
            consensusMode: parsed.success ? Boolean(parsed.data.consensusMode) : false,
            agentRouting: parsed.success ? parsed.data.agentRouting : undefined,
          }).then((pyRes) => {
            if (!pyRes.ok || !pyRes.data) {
              throw new ProviderError('python', pyRes.error?.code || 'PYTHON_AGENT_ERROR', pyRes.error?.message || 'Python agent workflow failed.');
            }
            return pyRes.data;
          })
        : await runAgentWorkflow(db, {
            caseId: req.params.caseId,
            triggerType,
            actor: user,
            requestId: (req as RequestWithAuth).requestId,
            preferredProvider: parsed.success ? parsed.data.provider : undefined,
            preferredModel: parsed.success ? parsed.data.model : undefined,
            consensusMode: parsed.success ? Boolean(parsed.data.consensusMode) : false,
            agentRouting: parsed.success ? (parsed.data.agentRouting as AgentRoutingConfig | undefined) : undefined,
          });

      if (result.status === 'failed') {
        sendError(
          res,
          result.errorCode === 'PROVIDER_NOT_CONFIGURED' ? 503 : 502,
          result.errorCode || 'AGENT_RUN_FAILED',
          result.errorSummary || 'Multi-agent reassessment failed.',
          { runId: result.runId, provider: result.provider, model: result.model, stepTrace: result.stepTrace },
        );
        return;
      }

      sendOk(res, result, 201);
    } catch {
      sendError(res, 500, 'AGENT_RUN_ERROR', 'Multi-agent reassessment failed unexpectedly.');
    }
  });

  router.get('/cases/:caseId/agent-runs', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const runs = db
      .prepare('SELECT * FROM agent_runs WHERE case_id = ? ORDER BY started_at DESC LIMIT 20')
      .all(req.params.caseId) as any[];
    const assessStmt = db.prepare('SELECT * FROM agent_assessments WHERE agent_run_id = ? ORDER BY created_at ASC');
    sendOk(
      res,
      runs.map((r) => ({
        ...r,
        assessments: (assessStmt.all(r.id) as any[]).map((a) => ({
          ...a,
          result: JSON.parse(a.result_json),
        })),
      })),
    );
  });

  router.get('/agent-runs/:runId', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const db = getDb();
    const run = db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(req.params.runId) as any;
    if (!run) {
      sendError(res, 404, 'NOT_FOUND', 'Agent run not found.');
      return;
    }
    if (!canAccessCase(db, (req as RequestWithAuth).user!, run.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const assessments = (db.prepare('SELECT * FROM agent_assessments WHERE agent_run_id = ?').all(run.id) as any[]).map((a) => ({
      ...a,
      result: JSON.parse(a.result_json),
    }));
    sendOk(res, { ...run, assessments });
  });

  router.post('/agent-runs/:runId/retry', requireAuth, requireRoles('responder', 'supervisor', 'admin'), async (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const prev = db.prepare('SELECT id, case_id FROM agent_runs WHERE id = ?').get(req.params.runId) as
      | { id: string; case_id: string }
      | undefined;
    if (!prev) {
      sendError(res, 404, 'NOT_FOUND', 'Agent run not found.');
      return;
    }
    if (!canAccessCase(db, user, prev.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    try {
      const result = await runAgentWorkflow(db, {
        caseId: prev.case_id,
        triggerType: 'retry',
        actor: user,
        requestId: (req as RequestWithAuth).requestId,
      });
      if (result.status === 'failed') {
        sendError(
          res,
          result.errorCode === 'PROVIDER_NOT_CONFIGURED' ? 503 : 502,
          result.errorCode || 'RETRY_FAILED',
          result.errorSummary || 'Retry failed.',
          { runId: result.runId },
        );
        return;
      }
      sendOk(res, result, 201);
    } catch {
      sendError(res, 500, 'RETRY_ERROR', 'Agent run retry failed unexpectedly.');
    }
  });

  // Human review disposition on an advisory AI assessment (separates AI suggestion from accepted review)
  router.post('/agent-assessments/:assessmentId/review', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        status: z.enum(['accepted', 'rejected', 'needs_revision', 'pending_review']),
        note: z.string().max(600).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid review status is required.');
      return;
    }
    const row = db
      .prepare('SELECT id, case_id, agent_name FROM agent_assessments WHERE id = ?')
      .get(req.params.assessmentId) as { id: string; case_id: string; agent_name: string } | undefined;
    if (!row) {
      sendError(res, 404, 'NOT_FOUND', 'Assessment not found.');
      return;
    }
    if (!canAccessCase(db, user, row.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    db.prepare('UPDATE agent_assessments SET human_review_status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
      parsed.data.status,
      user.id,
      nowIso(),
      row.id,
    );
    addCaseEvent(db, {
      caseId: row.case_id,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'assessment_reviewed',
      summary: `${user.fullName} marked ${row.agent_name} advisory output as "${parsed.data.status}"${parsed.data.note ? `: ${parsed.data.note.trim()}` : '.'}`,
      relatedResourceType: 'agent_assessment',
      relatedResourceId: row.id,
    });
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: `Reviewed AI assessment (${parsed.data.status})`,
      resourceType: 'agent_assessment',
      resourceId: row.id,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
    });
    publishRealtimeEvent({
      type: 'agent_run_updated',
      caseId: row.case_id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { assessmentId: row.id, status: parsed.data.status },
    });
    sendOk(res, { id: row.id, human_review_status: parsed.data.status });
  });

  // Grounded multi-turn Case Copilot (strictly scoped to authorized minimized case context)
  router.post('/cases/:caseId/agent-ask', requireAuth, requireRoles('responder', 'supervisor', 'admin'), async (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const parsed = z
      .object({
        question: z.string().min(3).max(1200),
        history: z
          .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(1500) }))
          .max(10)
          .optional(),
        provider: z.enum(['gemini', 'deepseek']).optional(),
        model: z.string().max(80).optional(),
        engine: z.enum(['node', 'python']).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid question (3–1200 characters).');
      return;
    }
    const usePython =
      parsed.data.engine === 'python' ||
      (process.env.USE_PYTHON_AGENTS === 'true' && parsed.data.engine !== 'node');
    try {
      const result = usePython
        ? await callPythonAgents<any>({
            action: 'case_copilot',
            databasePath: CONFIG.databasePath,
            caseId: req.params.caseId,
            question: parsed.data.question.trim(),
            history: parsed.data.history,
            preferredProvider: parsed.data.provider,
            preferredModel: parsed.data.model,
            actor: user,
            requestId: (req as RequestWithAuth).requestId,
          }).then((pyRes) => {
            if (!pyRes.ok || !pyRes.data) {
              throw new ProviderError(pyRes.error?.provider || 'python', pyRes.error?.code || 'COPILOT_FAILED', pyRes.error?.message || 'Python case copilot failed.');
            }
            return pyRes.data;
          })
        : await runCaseCopilot(db, {
            caseId: req.params.caseId,
            question: parsed.data.question.trim(),
            history: parsed.data.history,
            preferredProvider: parsed.data.provider,
            preferredModel: parsed.data.model,
            actor: user,
            requestId: (req as RequestWithAuth).requestId,
          });
      sendOk(res, result);
    } catch (err) {
      const code = err instanceof ProviderError ? err.code : 'COPILOT_FAILED';
      const status = code === 'PROVIDER_NOT_CONFIGURED' ? 503 : 502;
      const msg = err instanceof ProviderError ? err.message : 'Case copilot request failed.';
      sendError(res, status, code, msg);
    }
  });

  // Multimodal private evidence attachment inspector (Gemini image/PDF/text analysis)
  router.post(
    '/evidence/:evidenceId/attachments/:attachmentId/analyze',
    requireAuth,
    requireRoles('responder', 'supervisor', 'admin'),
    async (req, res) => {
      const user = (req as RequestWithAuth).user!;
      const db = getDb();
      const ev = db.prepare('SELECT id, case_id FROM evidence WHERE id = ?').get(req.params.evidenceId) as
        | { id: string; case_id: string }
        | undefined;
      if (!ev) {
        sendError(res, 404, 'NOT_FOUND', 'Evidence record not found.');
        return;
      }
      if (!canAccessCase(db, user, ev.case_id)) {
        sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
        return;
      }
      try {
        const result = await runAttachmentAnalysis(db, {
          evidenceId: req.params.evidenceId,
          attachmentId: req.params.attachmentId,
          actor: user,
          requestId: (req as RequestWithAuth).requestId,
        });
        if (result.status === 'failed') {
          sendError(
            res,
            result.errorCode === 'PROVIDER_NOT_CONFIGURED' ? 503 : 502,
            result.errorCode || 'ANALYSIS_FAILED',
            result.errorSummary || 'Attachment analysis failed.',
            { runId: result.runId },
          );
          return;
        }
        sendOk(res, result, 201);
      } catch (err) {
        sendError(res, 404, 'ATTACHMENT_UNAVAILABLE', err instanceof Error ? err.message : 'Attachment unavailable.');
      }
    },
  );

  // ── NOTIFICATIONS ───────────────────────────────────────────────────────────

  router.get('/notifications', requireAuth, (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const rows = getDb()
      .prepare('SELECT * FROM notifications WHERE recipient_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(user.id) as any[];
    sendOk(
      res,
      rows.map((r) => ({
        ...r,
        body: r.message ?? '',
        is_read: r.read_at ? 1 : 0,
        severity: r.type?.includes('sighting') ? 'warning' : r.type?.includes('approval') ? 'warning' : 'info',
      })),
    );
  });

  router.post('/notifications/:id/read', requireAuth, (req, res) => {
    const user = (req as RequestWithAuth).user!;
    getDb()
      .prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND recipient_id = ?')
      .run(nowIso(), req.params.id, user.id);
    sendOk(res, { read: true });
  });

  // ── ADMIN & SUPERVISOR GOVERNANCE ───────────────────────────────────────────

  router.get('/admin/users', requireAuth, requireRoles('admin', 'supervisor'), (_req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT p.id, p.email, p.full_name, p.role, p.account_status, p.is_demo, p.created_at,
                o.name as organization_name
         FROM profiles p
         LEFT JOIN organization_members m ON m.user_id = p.id AND m.status = 'active'
         LEFT JOIN organizations o ON o.id = m.organization_id
         ORDER BY p.created_at DESC`,
      )
      .all();
    sendOk(res, rows);
  });

  router.patch('/admin/users/:userId', requireAuth, requireRoles('admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z
      .object({
        role: z.enum(['public_user', 'responder', 'supervisor', 'admin', 'partner_user']).optional(),
        accountStatus: z.enum(['active', 'suspended', 'invited']).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid user update.');
      return;
    }
    const db = getDb();
    const ts = nowIso();
    db.prepare(
      `UPDATE profiles SET role = coalesce(?, role), account_status = coalesce(?, account_status), updated_at = ? WHERE id = ?`,
    ).run(parsed.data.role ?? null, parsed.data.accountStatus ?? null, ts, req.params.userId);

    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: 'Updated user role/status',
      resourceType: 'profile',
      resourceId: req.params.userId,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
    });
    sendOk(res, { id: req.params.userId, updated: true });
  });

  router.get('/admin/organizations', requireAuth, requireRoles('supervisor', 'admin', 'responder'), (_req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT o.*, p.full_name as reviewed_by_name
         FROM organizations o LEFT JOIN profiles p ON p.id = o.reviewed_by
         ORDER BY o.created_at DESC`,
      )
      .all();
    sendOk(res, rows);
  });

  router.post('/admin/organizations/:orgId/verify', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z
      .object({
        status: z.enum(['verified', 'rejected', 'more_information_requested', 'suspended', 'pending']),
        notes: z.string().min(2).max(500).default('Reviewed by supervisor.'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid status and review notes are required.');
      return;
    }
    const db = getDb();
    const org = db.prepare('SELECT id, name FROM organizations WHERE id = ?').get(req.params.orgId) as
      | { id: string; name: string }
      | undefined;
    if (!org) {
      sendError(res, 404, 'NOT_FOUND', 'Organization not found.');
      return;
    }
    const ts = nowIso();
    db.prepare(
      `UPDATE organizations SET verification_status = ?, verification_notes = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(parsed.data.status, parsed.data.notes.trim(), user.id, ts, ts, org.id);

    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: `Set organization status to ${parsed.data.status}`,
      resourceType: 'organization',
      resourceId: org.name,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
    });
    sendOk(res, { id: org.id, verification_status: parsed.data.status });
  });

  router.get('/admin/audit-logs', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const outcome = String(req.query.outcome || '').trim();
    const q = String(req.query.search || '').trim().toLowerCase();
    const db = getDb();
    const conds: string[] = [];
    const params: string[] = [];
    if (outcome && outcome !== 'all') {
      conds.push('outcome = ?');
      params.push(outcome);
    }
    if (q) {
      conds.push('(lower(actor_label) LIKE ? OR lower(action) LIKE ? OR lower(resource_id) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT 200`).all(...params);
    sendOk(res, rows);
  });

  router.get('/admin/agent-runs', requireAuth, requireRoles('supervisor', 'admin'), (_req, res) => {
    const rows = getDb()
      .prepare(
        `SELECT ar.*, c.case_reference, p.full_name as started_by_name
         FROM agent_runs ar
         LEFT JOIN cases c ON c.id = ar.case_id
         LEFT JOIN profiles p ON p.id = ar.started_by
         ORDER BY ar.started_at DESC LIMIT 50`,
      )
      .all();
    sendOk(res, rows);
  });

  router.get('/admin/system-health', requireAuth, requireRoles('supervisor', 'admin'), (_req, res) => {
    const db = getDb();
    const counts = {
      cases: (db.prepare('SELECT COUNT(*) as c FROM cases').get() as { c: number }).c,
      evidence: (db.prepare('SELECT COUNT(*) as c FROM evidence').get() as { c: number }).c,
      auditLogs: (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c,
      agentRuns: (db.prepare('SELECT COUNT(*) as c FROM agent_runs').get() as { c: number }).c,
      sseClients: getConnectedClientCount(),
    };
    sendOk(res, {
      database: 'sqlite_wal_connected',
      activeProvider: CONFIG.ai.provider,
      fallbackEnabled: Boolean(CONFIG.ai.fallbackEnabled && CONFIG.ai.fallbackProvider),
      providers: [createProvider('gemini').healthCheck(), createProvider('deepseek').healthCheck()],
      modelCatalog: getModelCatalog(),
      counts,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  // ── EMERGENCY & HOSPITAL DIRECTORY ──────────────────────────────────────────

  router.get('/directory', (req, res) => {
    const cityFilter = String(req.query.city || '').trim().toLowerCase();
    const categoryFilter = String(req.query.category || '').trim().toLowerCase();
    const q = String(req.query.search || '').trim().toLowerCase();

    const db = getDb();
    const customRows = db
      .prepare('SELECT * FROM emergency_centers ORDER BY created_at DESC')
      .all() as any[];

    const customCenters: EmergencyCenterRecord[] = customRows.map((r) => ({
      id: r.id,
      name: r.name,
      nameUr: r.name_ur || r.name,
      category: r.category,
      city: r.city,
      phone: r.phone,
      whatsapp: r.whatsapp || undefined,
      address: r.address || '',
      hours: r.hours || '24/7',
      verified: Boolean(r.verified),
      source: 'custom',
      lat: typeof r.latitude === 'number' ? r.latitude : undefined,
      lng: typeof r.longitude === 'number' ? r.longitude : undefined,
    }));

    const all = [...OFFICIAL_EMERGENCY_CENTERS, ...customCenters];
    const cities = Array.from(new Set(all.map((c) => c.city))).sort((a, b) =>
      a === 'National' ? -1 : b === 'National' ? 1 : a.localeCompare(b),
    );

    const filtered = all.filter((c) => {
      if (cityFilter && cityFilter !== 'all') {
        if (cityFilter === 'national') {
          if (c.city.toLowerCase() !== 'national') return false;
        } else if (c.city.toLowerCase() !== cityFilter && !c.isNational) {
          return false;
        }
      }
      if (categoryFilter && categoryFilter !== 'all' && c.category !== categoryFilter) {
        return false;
      }
      if (q) {
        const hay = `${c.name} ${c.nameUr} ${c.city} ${c.address} ${c.phone} ${c.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    sendOk(res, { centers: filtered, cities, total: all.length });
  });

  router.post('/directory', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(160),
        nameUr: z.string().trim().max(160).optional(),
        category: z.enum(['police', 'rescue', 'hospital', 'welfare', 'child_protection', 'ngo', 'shelter', 'transit']),
        city: z.string().trim().min(2).max(80),
        phone: z.string().trim().min(2).max(40),
        whatsapp: z.string().trim().max(40).optional(),
        address: z.string().trim().max(240).optional(),
        hours: z.string().trim().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid center details.');
      return;
    }
    const id = `ctr-${crypto.randomUUID()}`;
    const ts = nowIso();
    const db = getDb();
    db.prepare(
      `INSERT INTO emergency_centers (id, name, name_ur, category, city, phone, whatsapp, address, hours, verified, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      parsed.data.name,
      parsed.data.nameUr || parsed.data.name,
      parsed.data.category,
      parsed.data.city,
      parsed.data.phone,
      parsed.data.whatsapp || null,
      parsed.data.address || '',
      parsed.data.hours || '24/7',
      user.id,
      ts,
    );
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: `Added emergency center: ${parsed.data.name}`,
      resourceType: 'emergency_center',
      resourceId: id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
    });
    sendOk(res, { id, name: parsed.data.name, city: parsed.data.city }, 201);
  });

  router.delete('/directory/:id', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const existing = db.prepare('SELECT id, name FROM emergency_centers WHERE id = ?').get(req.params.id) as
      | { id: string; name: string }
      | undefined;
    if (!existing) {
      sendError(res, 404, 'NOT_FOUND', 'Custom directory entry not found.');
      return;
    }
    db.prepare('DELETE FROM emergency_centers WHERE id = ?').run(existing.id);
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: `Removed emergency center: ${existing.name}`,
      resourceType: 'emergency_center',
      resourceId: existing.id,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
    });
    sendOk(res, { deleted: true });
  });

  // ── DUPLICATE CASE & PHOTO MATCH DETECTION ──────────────────────────────────

  router.post('/public/reports/check-duplicates', publicLimiter, async (req, res) => {
    const parsed = z
      .object({
        personName: z.string().trim().max(120).optional(),
        approximateAge: z.string().trim().max(60).optional(),
        locationText: z.string().trim().max(180).optional(),
        description: z.string().trim().max(1200).optional(),
        category: CASE_CATEGORY_ENUM.optional(),
        reportType: REPORT_TYPE_ENUM.optional(),
        categoryDetails: CATEGORY_DETAILS_SCHEMA.optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid duplicate check query.');
      return;
    }
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, case_reference, person_name, approximate_age, last_known_location_text, description, status, category, report_type, category_details_json, created_at
         FROM cases
         WHERE status IN ('submitted','under_review','active','awaiting_information')
         ORDER BY created_at DESC LIMIT 200`,
      )
      .all() as any[];

    const metaByRef = new Map<string, { category: string; reportType: 'missing' | 'found' }>(
      rows.map((r) => [
        r.case_reference,
        { category: r.category || 'missing_person', reportType: r.report_type === 'found' ? 'found' : 'missing' },
      ]),
    );
    const candidates: DuplicateCandidate[] = rows.map((r) => ({
      id: r.id,
      reference: r.case_reference,
      personName: r.person_name,
      approximateAge: r.approximate_age,
      locationText: r.last_known_location_text,
      description: r.description || '',
      status: r.status,
      category: r.category || 'missing_person',
      reportType: r.report_type === 'found' ? 'found' : 'missing',
      categoryDetails: parseCategoryDetails(r.category_details_json),
      createdAt: r.created_at,
    }));

    const pyResult = await callPythonService<ReturnType<typeof findDuplicateMatches>>({
      action: 'check_duplicates',
      input: parsed.data,
      candidates,
    });
    const matches = pyResult.ok && Array.isArray(pyResult.data)
      ? pyResult.data
      : findDuplicateMatches(parsed.data, candidates);
    const matchingEngine = pyResult.ok && Array.isArray(pyResult.data) ? 'python' : 'node_fallback';

    // Privacy-minimized output: never expose names of minors, reporter contacts, coordinates, or private IDs
    const minimized = matches.map((m) => {
      const meta = metaByRef.get(m.reference) || { category: 'missing_person', reportType: 'missing' as const };
      const cat = meta.category;
      const isPersonCat = cat === 'missing_person' || cat === 'missing_child' || cat === 'missing_elderly';
      const numAge = Number((m.approximateAge || '').match(/\d{1,3}/)?.[0]);
      const isMinor = cat === 'missing_child' || (isPersonCat && Number.isFinite(numAge) && numAge > 0 && numAge < 18);
      return {
        reference: m.reference,
        category: cat,
        reportType: meta.reportType,
        area: m.locationText || 'Area undisclosed',
        ageRange: m.approximateAge || 'Unknown',
        score: m.score,
        confidence: m.confidence,
        minorProtected: isMinor,
        reasons: m.reasons.filter((r) => !isMinor || !r.toLowerCase().includes('name')),
      };
    });

    sendOk(res, {
      hasPossibleMatch: minimized.length > 0,
      count: minimized.length,
      engine: matchingEngine,
      matches: minimized,
    });
  });

  router.post(
    '/cases/check-duplicates',
    requireAuth,
    requireRoles('responder', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = z
        .object({
          personName: z.string().trim().max(120).optional(),
          approximateAge: z.string().trim().max(60).optional(),
          locationText: z.string().trim().max(180).optional(),
          description: z.string().trim().max(2000).optional(),
          excludeId: z.string().trim().max(64).optional(),
          imageBase64: z.string().max(4_000_000).optional(),
          imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Invalid duplicate check payload.');
        return;
      }

      const db = getDb();
      const caseRows = db
        .prepare(
          `SELECT id, case_reference, person_name, approximate_age, last_known_location_text, description, status, created_at
           FROM cases ORDER BY created_at DESC LIMIT 250`,
        )
        .all() as any[];
      const reportRows = db
        .prepare(
          `SELECT r.id, r.public_reference, r.person_name, r.approximate_age, r.last_known_location_text, r.original_content, r.status, r.created_at
           FROM reports r
           LEFT JOIN cases c ON c.report_id = r.id
           WHERE c.id IS NULL
           ORDER BY r.created_at DESC LIMIT 200`,
        )
        .all() as any[];

      const caseCandidates: DuplicateCandidate[] = caseRows.map((r) => ({
        id: r.id,
        reference: r.case_reference,
        personName: r.person_name,
        approximateAge: r.approximate_age,
        locationText: r.last_known_location_text,
        description: r.description || '',
        status: r.status,
        createdAt: r.created_at,
      }));
      const reportCandidates: DuplicateCandidate[] = reportRows.map((r) => ({
        id: r.id,
        reference: r.public_reference,
        personName: r.person_name,
        approximateAge: r.approximate_age,
        locationText: r.last_known_location_text,
        description: r.original_content || '',
        status: r.status,
        createdAt: r.created_at,
      }));

      // Extract AI visual cues FIRST so they enrich the matching score across all cases & reports
      let aiPhotoAnalysis: {
        used: boolean;
        model?: string;
        summary?: string;
        observableTraits?: string[];
        estimatedAgeBand?: string | null;
        clothingColors?: string[];
        caveat?: string;
      } = { used: false };

      if (parsed.data.imageBase64 && parsed.data.imageMimeType) {
        const provider = createProvider('gemini');
        if (provider.isConfigured()) {
          try {
            const cleanBase64 = parsed.data.imageBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
            const photoSchema = z.object({
              summary: z.string(),
              estimatedAgeBand: z.string().nullable().optional(),
              clothingColors: z.array(z.string()).max(6).default([]),
              observableTraits: z.array(z.string()).max(8),
              caveat: z.string(),
            });
            const aiOut = await provider.generateStructuredOutput({
              agentName: 'photo_match_helper',
              thinkingLevel: 'minimal',
              systemInstruction:
                'You assist human missing-person responders with non-identifying, cautious photo description cues (clothing colors, approximate age band, visible accessories, lighting/quality notes). Never claim definitive biometric identity matching.',
              prompt:
                'Summarize visible non-biometric attributes from this uploaded image that can help responders match against case descriptions. Return JSON matching the schema.',
              schema: photoSchema,
              jsonSchema: {
                type: 'object',
                properties: {
                  summary: { type: 'string' },
                  estimatedAgeBand: { type: ['string', 'null'] },
                  clothingColors: { type: 'array', items: { type: 'string' } },
                  observableTraits: { type: 'array', items: { type: 'string' } },
                  caveat: { type: 'string' },
                },
                required: ['summary', 'observableTraits', 'caveat'],
              },
              attachments: [
                {
                  mimeType: parsed.data.imageMimeType,
                  base64Data: cleanBase64,
                  filename: 'comparison.jpg',
                },
              ],
            });
            aiPhotoAnalysis = {
              used: true,
              model: provider.modelName,
              summary: aiOut.summary,
              estimatedAgeBand: aiOut.estimatedAgeBand ?? null,
              clothingColors: aiOut.clothingColors,
              observableTraits: aiOut.observableTraits,
              caveat: aiOut.caveat,
            };
          } catch {
            aiPhotoAnalysis = {
              used: false,
              caveat: 'Photo cue extraction unavailable right now; deterministic text matching was still completed.',
            };
          }
        } else {
          aiPhotoAnalysis = {
            used: false,
            caveat: 'AI vision is not configured; deterministic text matching was completed.',
          };
        }
      }

      const enrichedInput = {
        ...parsed.data,
        approximateAge: parsed.data.approximateAge || aiPhotoAnalysis.estimatedAgeBand || undefined,
        description: [
          parsed.data.description || '',
          aiPhotoAnalysis.summary || '',
          ...(aiPhotoAnalysis.clothingColors || []),
          ...(aiPhotoAnalysis.observableTraits || []),
        ]
          .filter(Boolean)
          .join(' '),
      };

      const caseMatches = findDuplicateMatches(enrichedInput, caseCandidates);
      const reportMatches = findDuplicateMatches(enrichedInput, reportCandidates);

      sendOk(res, {
        caseMatches,
        reportMatches,
        totalMatches: caseMatches.length + reportMatches.length,
        aiPhotoAnalysis,
        checkedAt: nowIso(),
      });
    },
  );

  // ── ANALYTICS & HOTSPOT INTELLIGENCE ────────────────────────────────────────

  router.get('/analytics', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (_req, res) => {
    const db = getDb();
    const cases = db
      .prepare('SELECT id, case_reference, status, uncertainty_level, last_known_location_text, latitude, longitude, report_id, created_at, updated_at FROM cases')
      .all() as any[];
    const reports = db
      .prepare('SELECT r.id, r.public_reference, r.status, r.last_known_location_text, r.created_at, r.updated_at, c.id as linked_case_id, c.created_at as case_created_at FROM reports r LEFT JOIN cases c ON c.report_id = r.id')
      .all() as any[];
    const sightings = db
      .prepare('SELECT id, location_text, verification_status, latitude, longitude, created_at FROM sightings')
      .all() as any[];
    const evidence = db
      .prepare('SELECT id, location_label, verification_status, latitude, longitude, created_at FROM evidence')
      .all() as any[];

    const nowMs = Date.now();
    const activeStatuses = new Set(['submitted', 'under_review', 'active', 'awaiting_information']);

    let slaWarningCount = 0;
    let slaOverdueCount = 0;
    for (const c of cases) {
      if (!activeStatuses.has(c.status)) continue;
      const hrs = (nowMs - new Date(c.updated_at || c.created_at).getTime()) / 3_600_000;
      if (hrs >= 48) slaOverdueCount += 1;
      else if (hrs >= 24) slaWarningCount += 1;
    }
    for (const r of reports) {
      if (r.linked_case_id || r.status === 'closed') continue;
      const hrs = (nowMs - new Date(r.created_at).getTime()) / 3_600_000;
      if (hrs >= 48) slaOverdueCount += 1;
      else if (hrs >= 24) slaWarningCount += 1;
    }

    // Average hours from report intake to case promotion
    const triageDiffs: number[] = [];
    for (const r of reports) {
      if (r.case_created_at && r.created_at) {
        const diff = (new Date(r.case_created_at).getTime() - new Date(r.created_at).getTime()) / 3_600_000;
        if (diff >= 0 && Number.isFinite(diff)) triageDiffs.push(diff);
      }
    }
    const avgHoursToCase = triageDiffs.length
      ? Number((triageDiffs.reduce((a, b) => a + b, 0) / triageDiffs.length).toFixed(1))
      : 0;

    // Status & uncertainty counts
    const byStatus: Record<string, number> = {};
    const byUncertainty: Record<string, number> = { low: 0, moderate: 0, high: 0 };
    for (const c of cases) {
      byStatus[c.status] = (byStatus[c.status] || 0) + 1;
      if (c.uncertainty_level in byUncertainty) byUncertainty[c.uncertainty_level] += 1;
    }

    // 14-day daily intake trend
    const dailyMap = new Map<string, { date: string; reports: number; cases: number; sightings: number }>();
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(nowMs - i * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      dailyMap.set(key, { date: key, reports: 0, cases: 0, sightings: 0 });
    }
    for (const r of reports) {
      const key = String(r.created_at || '').slice(0, 10);
      const slot = dailyMap.get(key);
      if (slot) slot.reports += 1;
    }
    for (const c of cases) {
      const key = String(c.created_at || '').slice(0, 10);
      const slot = dailyMap.get(key);
      if (slot) slot.cases += 1;
    }
    for (const s of sightings) {
      const key = String(s.created_at || '').slice(0, 10);
      const slot = dailyMap.get(key);
      if (slot) slot.sightings += 1;
    }

    // Area hotspots (combining cases + reports + sightings)
    const areaMap = new Map<string, { area: string; count: number; cases: number; reports: number; sightings: number; lastSeenAt: string }>();
    const bumpArea = (raw: string | null | undefined, kind: 'cases' | 'reports' | 'sightings', ts: string) => {
      const cleaned = (raw || '').trim();
      if (!cleaned || cleaned.toLowerCase() === 'unknown') return;
      const key = cleaned.toLowerCase();
      const existing = areaMap.get(key) || { area: cleaned, count: 0, cases: 0, reports: 0, sightings: 0, lastSeenAt: ts };
      existing.count += 1;
      existing[kind] += 1;
      if (ts > existing.lastSeenAt) existing.lastSeenAt = ts;
      areaMap.set(key, existing);
    };
    cases.forEach((c) => bumpArea(c.last_known_location_text, 'cases', c.created_at));
    reports.forEach((r) => {
      if (!r.linked_case_id) bumpArea(r.last_known_location_text, 'reports', r.created_at);
    });
    sightings.forEach((s) => bumpArea(s.location_text, 'sightings', s.created_at));

    const areaHotspots = Array.from(areaMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    const geoPoints = [
      ...cases
        .filter((c) => typeof c.latitude === 'number' && typeof c.longitude === 'number')
        .map((c) => ({
          id: `case-${c.id}`,
          kind: 'case' as const,
          label: c.last_known_location_text || c.case_reference,
          status: c.status,
          lat: c.latitude as number,
          lng: c.longitude as number,
        })),
      ...sightings
        .filter((s) => typeof s.latitude === 'number' && typeof s.longitude === 'number')
        .map((s) => ({
          id: `sighting-${s.id}`,
          kind: 'sighting' as const,
          label: s.location_text || 'Reported sighting',
          status: s.verification_status,
          lat: s.latitude as number,
          lng: s.longitude as number,
        })),
      ...evidence
        .filter((e) => typeof e.latitude === 'number' && typeof e.longitude === 'number')
        .map((e) => ({
          id: `ev-${e.id}`,
          kind: 'evidence' as const,
          label: e.location_label || 'Evidence point',
          status: e.verification_status,
          lat: e.latitude as number,
          lng: e.longitude as number,
        })),
    ];

    const pendingApprovals = (
      db.prepare("SELECT COUNT(*) as c FROM approval_requests WHERE status = 'pending'").get() as { c: number }
    ).c;
    const openTasks = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM verification_tasks WHERE status NOT IN ('completed','rejected','cancelled')",
        )
        .get() as { c: number }
    ).c;

    sendOk(res, {
      kpis: {
        totalCases: cases.length,
        activeCases: cases.filter((c) => activeStatuses.has(c.status)).length,
        resolvedCases: cases.filter((c) => c.status === 'resolved' || c.status === 'closed').length,
        pendingReports: reports.filter((r) => !r.linked_case_id && r.status !== 'closed').length,
        totalReports: reports.length,
        totalSightings: sightings.length,
        verifiedSightings: sightings.filter((s) => s.verification_status === 'verified').length,
        totalEvidence: evidence.length,
        avgHoursToCase,
        slaWarningCount,
        slaOverdueCount,
        pendingApprovals,
        openTasks,
      },
      byStatus,
      byUncertainty,
      dailyIntake: Array.from(dailyMap.values()),
      areaHotspots,
      geoPoints,
      generatedAt: nowIso(),
    });
  });

  // ── SLA & FOLLOW-UP REMINDERS ───────────────────────────────────────────────

  router.get('/sla/overview', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (_req, res) => {
    const db = getDb();
    const nowMs = Date.now();
    const lastReminderRows = db
      .prepare(
        `SELECT resource_type, resource_id, MAX(created_at) as last_sent_at, COUNT(*) as send_count
         FROM sla_reminders GROUP BY resource_type, resource_id`,
      )
      .all() as { resource_type: string; resource_id: string; last_sent_at: string; send_count: number }[];
    const reminderMap = new Map(lastReminderRows.map((r) => [`${r.resource_type}:${r.resource_id}`, r]));

    const openReports = db
      .prepare(
        `SELECT r.id, r.public_reference, r.person_name, r.last_known_location_text, r.status, r.created_at, r.updated_at
         FROM reports r LEFT JOIN cases c ON c.report_id = r.id
         WHERE c.id IS NULL AND r.status != 'closed'
         ORDER BY r.created_at ASC LIMIT 100`,
      )
      .all() as any[];

    const openCases = db
      .prepare(
        `SELECT id, case_reference, person_name, last_known_location_text, status, uncertainty_level, created_at, updated_at
         FROM cases
         WHERE status IN ('submitted','under_review','active','awaiting_information')
         ORDER BY updated_at ASC LIMIT 100`,
      )
      .all() as any[];

    const items = [
      ...openReports.map((r) => {
        const hoursElapsed = Math.round(((nowMs - new Date(r.created_at).getTime()) / 3_600_000) * 10) / 10;
        const severity = hoursElapsed >= 48 ? 'overdue' : hoursElapsed >= 24 ? 'warning' : 'ok';
        const rem = reminderMap.get(`report:${r.id}`);
        return {
          resourceType: 'report' as const,
          resourceId: r.id,
          reference: r.public_reference,
          label: r.person_name || 'Unnamed report',
          area: r.last_known_location_text || 'Unknown area',
          status: r.status,
          hoursElapsed,
          severity,
          lastReminderAt: rem?.last_sent_at || null,
          reminderCount: rem?.send_count || 0,
        };
      }),
      ...openCases.map((c) => {
        const hoursElapsed = Math.round(((nowMs - new Date(c.updated_at || c.created_at).getTime()) / 3_600_000) * 10) / 10;
        const severity = hoursElapsed >= 48 ? 'overdue' : hoursElapsed >= 24 ? 'warning' : 'ok';
        const rem = reminderMap.get(`case:${c.id}`);
        return {
          resourceType: 'case' as const,
          resourceId: c.id,
          reference: c.case_reference,
          label: c.person_name || 'Unnamed case',
          area: c.last_known_location_text || 'Unknown area',
          status: c.status,
          hoursElapsed,
          severity,
          lastReminderAt: rem?.last_sent_at || null,
          reminderCount: rem?.send_count || 0,
        };
      }),
    ].sort((a, b) => b.hoursElapsed - a.hoursElapsed);

    sendOk(res, {
      thresholds: { warningHours: 24, overdueHours: 48 },
      summary: {
        totalOpen: items.length,
        overdue: items.filter((i) => i.severity === 'overdue').length,
        warning: items.filter((i) => i.severity === 'warning').length,
        onTrack: items.filter((i) => i.severity === 'ok').length,
      },
      items,
    });
  });

  router.post(
    '/sla/send-reminders',
    requireAuth,
    requireRoles('responder', 'supervisor', 'admin'),
    (req, res) => {
      const user = (req as RequestWithAuth).user!;
      const parsed = z
        .object({
          resourceType: z.enum(['case', 'report']),
          resourceId: z.string().min(1).max(64),
          severity: z.enum(['warning', 'overdue']).default('warning'),
          message: z.string().trim().min(4).max(400).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Valid reminder target is required.');
        return;
      }

      const db = getDb();
      const ts = nowIso();
      let refCode = parsed.data.resourceId;
      if (parsed.data.resourceType === 'case') {
        const c = db.prepare('SELECT id, case_reference FROM cases WHERE id = ?').get(parsed.data.resourceId) as
          | { id: string; case_reference: string }
          | undefined;
        if (!c) {
          sendError(res, 404, 'NOT_FOUND', 'Case not found.');
          return;
        }
        refCode = c.case_reference;
      } else {
        const r = db.prepare('SELECT id, public_reference FROM reports WHERE id = ?').get(parsed.data.resourceId) as
          | { id: string; public_reference: string }
          | undefined;
        if (!r) {
          sendError(res, 404, 'NOT_FOUND', 'Report not found.');
          return;
        }
        refCode = r.public_reference;
      }

      const note =
        parsed.data.message ||
        `Follow-up required for ${refCode} (${parsed.data.severity === 'overdue' ? '48h+ overdue' : '24h+ pending'}).`;
      const id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO sla_reminders (id, resource_type, resource_id, severity, message, sent_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, parsed.data.resourceType, parsed.data.resourceId, parsed.data.severity, note, user.id, ts);

      createNotificationsForRoles(db, {
        roles: ['responder', 'supervisor', 'admin'],
        type: 'sla_reminder',
        title: parsed.data.severity === 'overdue' ? `Overdue SLA alert: ${refCode}` : `Follow-up reminder: ${refCode}`,
        message: note,
        resourceType: parsed.data.resourceType,
        resourceId: parsed.data.resourceId,
      });

      if (parsed.data.resourceType === 'case') {
        addCaseEvent(db, {
          caseId: parsed.data.resourceId,
          actorId: user.id,
          actorLabel: user.fullName,
          eventType: 'sla_reminder',
          summary: note,
          relatedResourceType: 'sla_reminder',
          relatedResourceId: id,
        });
      }

      writeAudit(db, {
        actorId: user.id,
        actorLabel: user.fullName,
        actorRole: user.role,
        action: `Sent SLA follow-up reminder for ${refCode}`,
        resourceType: parsed.data.resourceType,
        resourceId: refCode,
        outcome: 'allowed',
        requestId: (req as RequestWithAuth).requestId,
      });

      publishRealtimeEvent({
        type: 'notification',
        roles: ['responder', 'supervisor', 'admin'],
        caseId: parsed.data.resourceType === 'case' ? parsed.data.resourceId : undefined,
        payload: { resourceType: parsed.data.resourceType, resourceId: parsed.data.resourceId, reference: refCode },
      });
      sendOk(res, { id, reference: refCode, sentAt: ts }, 201);
    },
  );

  // ── BILINGUAL URDU / ENGLISH VOICE (TTS & TRANSCRIBE) ───────────────────────

  const ttsCache = new Map<string, { audioBase64: string; mimeType: string; model: string }>();
  let ttsNeuralCooldownUntil = 0;

  function splitSpeechChunks(input: string, maxLen = 175): string[] {
    const cleaned = input.replace(/\s+/g, ' ').trim();
    if (cleaned.length <= maxLen) return cleaned ? [cleaned] : [];
    const chunks: string[] = [];
    const parts = cleaned.split(/(?<=[.!?؟۔,:;])\s+/);
    let current = '';
    for (const part of parts) {
      if (!part) continue;
      if ((current + (current ? ' ' : '') + part).length <= maxLen) {
        current = current ? `${current} ${part}` : part;
      } else {
        if (current) chunks.push(current);
        if (part.length <= maxLen) {
          current = part;
        } else {
          const words = part.split(' ');
          current = '';
          for (const w of words) {
            if ((current + (current ? ' ' : '') + w).length <= maxLen) {
              current = current ? `${current} ${w}` : w;
            } else {
              if (current) chunks.push(current);
              current = w.slice(0, maxLen);
            }
          }
        }
      }
    }
    if (current) chunks.push(current);
    return chunks.slice(0, 5);
  }

  async function fetchInstantTtsMp3(text: string, lang: 'ur' | 'en'): Promise<string> {
    const chunks = splitSpeechChunks(text, 175);
    const buffers = await Promise.all(
      chunks.map(async (chunk) => {
        const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encodeURIComponent(chunk)}`;
        const resp = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(3500),
        });
        if (!resp.ok) throw new Error(`Backup TTS returned HTTP ${resp.status}`);
        return Buffer.from(await resp.arrayBuffer());
      }),
    );
    const nonEmpty = buffers.filter((b) => b.length > 0);
    if (nonEmpty.length === 0) throw new Error('Backup TTS returned empty audio.');
    return Buffer.concat(nonEmpty).toString('base64');
  }

  router.post('/voice/tts', publicLimiter, async (req, res) => {
    const parsed = z
      .object({
        text: z.string().trim().min(1).max(600),
        lang: z.enum(['ur', 'en']).default('ur'),
        fast: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid text is required for speech synthesis.');
      return;
    }
    const modeTag = parsed.data.fast ? 'fast' : 'neural';
    const cacheKey = `${parsed.data.lang}:${modeTag}:${parsed.data.text}`;
    const fallbackCacheKey = `${parsed.data.lang}:fast:${parsed.data.text}`;
    const cached = ttsCache.get(cacheKey) || (parsed.data.fast ? ttsCache.get(`${parsed.data.lang}:neural:${parsed.data.text}`) : undefined) || ttsCache.get(fallbackCacheKey);
    if (cached && (parsed.data.fast || cached.model === 'gemini-3.8-flash-lite-tts' || Date.now() < ttsNeuralCooldownUntil)) {
      sendOk(res, cached);
      return;
    }

    const remember = (key: string, entry: { audioBase64: string; mimeType: string; model: string }) => {
      if (ttsCache.size >= 160) {
        const firstKey = ttsCache.keys().next().value;
        if (firstKey) ttsCache.delete(firstKey);
      }
      ttsCache.set(key, entry);
      return entry;
    };

    // 1. Try Gemini Neural TTS when requested, configured & not in quota cooldown (tight 2.2s guard)
    if (!parsed.data.fast && audioAi && Date.now() >= ttsNeuralCooldownUntil) {
      try {
        const style =
          parsed.data.lang === 'ur'
            ? 'Warm, clear, concise Pakistani Urdu helper voice at a brisk natural pace'
            : 'Clear, calm, empathetic Pakistani English assistant voice at a brisk natural pace';
        const interaction = await Promise.race([
          audioAi.interactions.create({
            model: 'gemini-3.8-flash-lite-tts',
            input: [
              {
                type: 'text',
                text: parsed.data.text,
                annotations: [{ type: 'speech_metadata', style }],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: parsed.data.lang === 'ur' ? 'ur-PK' : 'en-US',
                  voice: 'Kore',
                },
              ],
            },
            store: false,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('TTS_TIMEOUT')), 2200),
          ),
        ]);
        const audio = interaction.output_audio;
        if (audio?.data) {
          sendOk(
            res,
            remember(cacheKey, {
              audioBase64: audio.data,
              mimeType: 'audio/wav',
              model: 'gemini-3.8-flash-lite-tts',
            }),
          );
          return;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/429|rate limit|quota|timeout/i.test(msg)) {
          ttsNeuralCooldownUntil = Date.now() + 15 * 60 * 1000;
        }
      }
    }

    // 2. Fast parallel Urdu & English MP3 TTS (no daily quota wall)
    try {
      const mp3Base64 = await fetchInstantTtsMp3(parsed.data.text, parsed.data.lang);
      sendOk(
        res,
        remember(fallbackCacheKey, {
          audioBase64: mp3Base64,
          mimeType: 'audio/mpeg',
          model: 'khoj-tts-standard',
        }),
      );
    } catch (err) {
      sendError(
        res,
        502,
        'TTS_FAILED',
        err instanceof Error ? err.message : 'Unable to synthesize speech right now.',
      );
    }
  });

  let transcribeCooldownUntil = 0;

  router.post('/voice/transcribe', publicLimiter, async (req, res) => {
    const parsed = z
      .object({
        audioBase64: z.string().min(20).max(8_000_000),
        mimeType: z.string().trim().min(5).max(80).default('audio/webm'),
        lang: z.enum(['ur', 'en']).default('ur'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid audio recording is required.');
      return;
    }
    if (!audioAi) {
      sendError(res, 503, 'TRANSCRIBE_UNAVAILABLE', 'Server-side audio transcription is not configured.');
      return;
    }
    if (Date.now() < transcribeCooldownUntil) {
      sendError(
        res,
        503,
        'TRANSCRIBE_BILLING_REQUIRED',
        'Server-side HD transcription requires a billing-enabled Gemini API key in Settings > Secrets. Live browser dictation is used instead.',
      );
      return;
    }
    try {
      const cleanBase64 = parsed.data.audioBase64.replace(/^data:audio\/[^;]+;base64,/i, '');
      const cleanMime = parsed.data.mimeType.split(';')[0].trim() || 'audio/webm';
      const prompt =
        parsed.data.lang === 'ur'
          ? 'Transcribe this spoken audio accurately. Return ONLY the transcript text with no quotes or explanation. If spoken in Urdu, Hindi, or Roman Urdu, write clearly in Urdu script (اردو). Keep natural English words as spoken.'
          : 'Transcribe this spoken audio accurately. Return ONLY the transcript text with no quotes or explanation.';
      const interaction = await Promise.race([
        audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            { type: 'audio', data: cleanBase64, mime_type: cleanMime },
            { type: 'text', text: prompt },
          ],
          store: false,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('TRANSCRIBE_TIMEOUT')), 20000),
        ),
      ]);
      const transcript = (interaction.output_text || '').trim();
      sendOk(res, { transcript, model: 'gemini-3.5-transcribe' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to transcribe audio recording.';
      const isBillingOrAuth =
        /403|401|429|free tier|billing|PERMISSION_DENIED|API_KEY_INVALID|RESOURCE_EXHAUSTED/i.test(msg);
      if (isBillingOrAuth) {
        transcribeCooldownUntil = Date.now() + 15 * 60 * 1000;
        sendError(res, 503, 'TRANSCRIBE_BILLING_REQUIRED', msg);
        return;
      }
      sendError(res, 502, 'TRANSCRIBE_FAILED', msg);
    }
  });

  router.post('/voice/chat', publicLimiter, async (req, res) => {
    const parsed = z
      .object({
        message: z.string().trim().min(1).max(800),
        lang: z.enum(['ur', 'en']).default('en'),
        history: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant']),
              text: z.string().max(600),
            }),
          )
          .max(10)
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid chat message is required.');
      return;
    }
    if (!audioAi) {
      sendError(res, 503, 'CHAT_UNAVAILABLE', 'Voice chat AI is not configured.');
      return;
    }

    const recentHistory = (parsed.data.history || [])
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'User' : 'KHOJ'}: ${m.text.trim()}`)
      .join('\n');

    const systemInstruction =
      'You are the KHOJ Voice Assistant, a calm, helpful bilingual missing-person coordination assistant for Pakistan. ' +
      'Always reply in the exact language/script style of the user\'s latest message (English, Urdu script اردو, or Roman Urdu). ' +
      'Keep replies very concise, natural, and spoken-friendly: 1 to 2 short sentences maximum, no markdown bullets, no emojis. ' +
      'Maintain continuous context across turns and ask a brief helpful follow-up question when appropriate. ' +
      'Guide users to KHOJ features when relevant (report form, spotted someone, status lookup, hospital/rescue directory, emergency helplines). ' +
      'For urgent danger, mention official numbers: Police 15, Rescue 1122, Edhi 115, Chhipa 1020, Zainab Alert 1099, Child Welfare 1121. ' +
      'Never invent private case data, case counts, or claim to dispatch authorities automatically.';

    const prompt = recentHistory
      ? `Conversation so far:\n${recentHistory}\nUser: ${parsed.data.message}\nKHOJ:`
      : `Preferred language: ${parsed.data.lang === 'ur' ? 'Urdu' : 'English'}\nUser: ${parsed.data.message}\nKHOJ:`;

    try {
      const interaction = await Promise.race([
        audioAi.interactions.create({
          model: 'gemini-helium',
          system_instruction: systemInstruction,
          input: prompt,
          store: false,
          generation_config: {
            thinking_level: 'minimal',
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('VOICE_CHAT_TIMEOUT')), 6500),
        ),
      ]);
      const replyText = (interaction.output_text || '')
        .replace(/[*_`#]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!replyText) {
        sendError(res, 502, 'CHAT_EMPTY', 'No reply generated.');
        return;
      }
      sendOk(res, { reply: replyText, model: 'gemini-helium' });
    } catch (err) {
      sendError(
        res,
        502,
        'CHAT_FAILED',
        err instanceof Error ? err.message : 'Unable to generate voice reply right now.',
      );
    }
  });

  // AI City-Targeted Social Media Alert Kit (Instagram Feed, Story, WhatsApp, Facebook)
  // Generates privacy-safe bilingual captions, hyper-local city hashtags, and suggested local civic accounts.
  // Never publishes automatically without human review & official platform authorization.
  const PAKISTAN_CITY_UR: Record<string, string> = {
    lahore: 'لاہور',
    karachi: 'کراچی',
    islamabad: 'اسلام آباد',
    rawalpindi: 'راولپنڈی',
    faisalabad: 'فیصل آباد',
    multan: 'ملتان',
    peshawar: 'پشاور',
    quetta: 'کوئٹہ',
    sialkot: 'سیالکوٹ',
    gujranwala: 'گوجرانوالہ',
    hyderabad: 'حیدرآباد',
    bahawalpur: 'بہاولپور',
    sargodha: 'سرگودھا',
    sukkur: 'سکھر',
    abbottabad: 'ایبٹ آباد',
  };

  function detectPakistanCity(rawCity?: string, locationText?: string): { city: string; cityUr: string } {
    const combined = `${rawCity || ''} ${locationText || ''}`.toLowerCase();
    for (const [slug, ur] of Object.entries(PAKISTAN_CITY_UR)) {
      if (combined.includes(slug) || combined.includes(ur)) {
        return { city: slug.charAt(0).toUpperCase() + slug.slice(1), cityUr: ur };
      }
    }
    const clean = (rawCity || locationText || '').split(/[,·-]/)[0].trim();
    if (clean && clean.length >= 2 && clean.length <= 40 && !/unknown/i.test(clean)) {
      return { city: clean, cityUr: clean };
    }
    return { city: 'Pakistan', cityUr: 'پاکستان' };
  }

  function stripPrivatePhones(text: string): string {
    return text.replace(/(\+92|0)?\s*3\d{2}[-\s]?\d{7}/g, '[removed for privacy]');
  }

  router.post('/social/generate-alert', publicLimiter, async (req, res) => {
    const parsed = z
      .object({
        caseReference: z.string().min(2).max(80),
        displayName: z.string().max(120).optional(),
        protectMinor: z.boolean().optional().default(false),
        approximateAge: z.string().max(60).optional(),
        city: z.string().max(80).optional(),
        locationText: z.string().max(240).optional(),
        lastSeenDate: z.string().max(80).optional(),
        description: z.string().max(1200).optional(),
        platform: z.enum(['instagram_post', 'instagram_story', 'whatsapp', 'facebook']).default('instagram_post'),
        lang: z.enum(['both', 'ur', 'en']).default('both'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Provide valid case reference and alert details.');
      return;
    }

    const d = parsed.data;
    const { city, cityUr } = detectPakistanCity(d.city, d.locationText);
    const cityTag = city.replace(/[^a-zA-Z0-9]/g, '');
    const areaClean = stripPrivatePhones((d.locationText || city).trim()).slice(0, 140);
    const descClean = stripPrivatePhones((d.description || '').trim()).slice(0, 260);
    const safeSubject = d.protectMinor
      ? 'Missing Minor (Identity Protected)'
      : stripPrivatePhones((d.displayName || 'Missing Person').trim()).slice(0, 80);

    const baseHashtags = [
      `#MissingIn${cityTag}`,
      `#${cityTag}Alert`,
      `#${cityTag}`,
      '#MissingPersonPakistan',
      '#FindThemPakistan',
      '#KHOJAlert',
      '#PakistanRescue',
      '#ShareToHelp',
      ...(d.protectMinor ? ['#ZainabAlert1099', '#ProtectOurChildren'] : []),
    ];

    const suggestedTags = [
      `@${cityTag.toLowerCase()}updates`,
      '@edhi_foundation',
      '@rescue1122official',
      ...(d.protectMinor ? ['@zainabalertpakistan'] : []),
      '@khoj.pakistan',
    ];

    const fallbackCaptionEn =
      d.platform === 'instagram_story'
        ? `🚨 ${city.toUpperCase()} ALERT — PLEASE REPOST\n${safeSubject} (Age: ${d.approximateAge || 'Unknown'})\n📍 Last seen: ${areaClean}\n🆔 Ref: ${d.caseReference}\n☎️ Police 15 · Rescue 1122 · Edhi 115 · Zainab Alert 1099`
        : `🚨 URGENT ${city.toUpperCase()} MISSING PERSON ALERT\n\nPlease help locate ${safeSubject} (Approx. age: ${d.approximateAge || 'Unknown'}).${d.lastSeenDate ? `\n📅 Last seen date: ${d.lastSeenDate}` : ''}\n📍 Last seen area: ${areaClean}${descClean ? `\n📝 Details: ${descClean}` : ''}\n🆔 Case Ref: ${d.caseReference}\n\n⚠️ Privacy & Safety: Do not share personal phone numbers publicly. Report verified sightings directly through KHOJ or official helplines:\n☎️ Police: 15 | Rescue: 1122 | Edhi: 115 | Chhipa: 1020 | Zainab Alert: 1099\n\nPlease share this post in ${city} groups and stories to help bring them home safely.`;

    const fallbackCaptionUr =
      d.platform === 'instagram_story'
        ? `🚨 ${cityUr} الرٹ — برائے مہربانی شیئر کریں\n${safeSubject} (عمر: ${d.approximateAge || 'نامعلوم'})\n📍 آخری مقام: ${areaClean}\n🆔 ریفرنس: ${d.caseReference}\n☎️ پولیس 15 · ریسکیو 1122 · ایدھی 115 · زینب الرٹ 1099`
        : `🚨 ہنگامی گمشدہ فرد الرٹ — ${cityUr}\n\nبرائے مہربانی ${safeSubject} (تقریباً عمر: ${d.approximateAge || 'نامعلوم'}) کی تلاش میں مدد کریں۔\n📍 آخری مقام: ${areaClean}${descClean ? `\n📝 تفصیل: ${descClean}` : ''}\n🆔 کیس ریفرنس: ${d.caseReference}\n\n⚠️ ذاتی فون نمبر کمنٹس میں شیئر نہ کریں۔ کسی بھی مصدقہ اطلاع کے لیے کھوج یا سرکاری ہیلپ لائن پر رابطہ کریں:\n☎️ پولیس 15 | ریسکیو 1122 | ایدھی 115 | زینب الرٹ 1099`;

    const fallbackCaption =
      d.lang === 'ur'
        ? fallbackCaptionUr
        : d.lang === 'en'
          ? fallbackCaptionEn
          : `${fallbackCaptionEn}\n\n${fallbackCaptionUr}`;

    if (audioAi) {
      try {
        const prompt = `Create a concise, urgent, compassionate, privacy-safe social media alert caption for ${d.platform.replace('_', ' ')} targeting the city of ${city} (${cityUr}), Pakistan.
Language: ${d.lang === 'ur' ? 'Urdu script' : d.lang === 'en' ? 'English' : 'Bilingual English + short Urdu summary'}.
Rules: NEVER include any personal phone numbers, emails, or blame/accusations. Keep under 160 words. Emphasize official helplines (Police 15, Rescue 1122, Edhi 115, Zainab Alert 1099) and Case Ref ${d.caseReference}.
Details:
- Subject label: ${safeSubject}
- Approx age: ${d.approximateAge || 'Unknown'}
- Last seen area: ${areaClean}
- Last seen date: ${d.lastSeenDate || 'Unconfirmed'}
- Summary: ${descClean || 'Help locate and share responsibly.'}

Return ONLY valid JSON:
{"caption":"...","hashtags":["#..."],"suggestedTags":["@..."]}`;

        const interaction = await Promise.race([
          audioAi.interactions.create({
            model: 'gemini-helium',
            input: prompt,
            store: false,
            generation_config: { thinking_level: 'minimal' },
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('SOCIAL_AI_TIMEOUT')), 7000)),
        ]);

        const raw = (interaction.output_text || '').trim();
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsedJson = JSON.parse(jsonMatch[0]) as {
            caption?: string;
            hashtags?: string[];
            suggestedTags?: string[];
          };
          if (parsedJson.caption && parsedJson.caption.trim().length > 15) {
            sendOk(res, {
              usedAi: true,
              model: 'gemini-helium',
              city,
              cityUr,
              platform: d.platform,
              caption: stripPrivatePhones(parsedJson.caption.trim()),
              hashtags: Array.isArray(parsedJson.hashtags) && parsedJson.hashtags.length > 0
                ? parsedJson.hashtags.slice(0, 12).map((h) => (String(h).startsWith('#') ? String(h) : `#${h}`))
                : baseHashtags,
              suggestedTags: Array.isArray(parsedJson.suggestedTags) && parsedJson.suggestedTags.length > 0
                ? parsedJson.suggestedTags.slice(0, 6).map((h) => (String(h).startsWith('@') ? String(h) : `@${h}`))
                : suggestedTags,
              safetyNote: 'Review carefully before publishing. Auto-posting to Instagram requires an authorized Meta Business connection.',
            });
            return;
          }
        }
      } catch {
        // Graceful fallback to deterministic city-targeted template
      }
    }

    sendOk(res, {
      usedAi: false,
      city,
      cityUr,
      platform: d.platform,
      caption: fallbackCaption,
      hashtags: baseHashtags,
      suggestedTags,
      safetyNote: 'Review carefully before publishing. Auto-posting to Instagram requires an authorized Meta Business connection.',
    });
  });

  // ── First 24-Hour Golden Hour Playbook ────────────────────────────────────
  const GOLDEN_HOUR_TEMPLATE: {
    phase: 'hour_1' | 'hour_6' | 'hour_24';
    title: string;
    guidance: string;
  }[] = [
    { phase: 'hour_1', title: 'Alert Police (15) & file initial entry', guidance: 'Share case reference, last seen location, and confirmed description with the nearest station.' },
    { phase: 'hour_1', title: 'Notify Rescue 1122 & Edhi 115', guidance: 'Log reference numbers and request ambulance/welfare desk cross-check for unidentified arrivals.' },
    { phase: 'hour_1', title: 'Secure clear recent photo & clothing details', guidance: 'Attach subject photo, confirm public-display consent, and list exact unknowns without guessing.' },
    { phase: 'hour_1', title: 'Immediate radius sweep around last-seen spot', guidance: 'Check adjacent streets, shops, mosques, parks, and ask local guards for sightings.' },
    { phase: 'hour_6', title: 'Check nearby hospital ER & triage desks', guidance: 'Create structured referrals for verified partner hospitals covering the local district.' },
    { phase: 'hour_6', title: 'Check bus stands, metro & railway hubs', guidance: 'Coordinate with transit authorities and post QR flyers responsibly.' },
    { phase: 'hour_6', title: 'Preserve nearby CCTV footage before overwrite', guidance: 'Log camera owners and request authorized law-enforcement review of relevant time windows.' },
    { phase: 'hour_6', title: 'Generate city-targeted poster & social alert', guidance: 'Use the Instagram/WhatsApp Poster Studio with minor protection enabled if under 18.' },
    { phase: 'hour_24', title: 'Cross-check verified shelters & welfare homes', guidance: 'Submit referrals to Edhi, Chhipa, and local shelter networks.' },
    { phase: 'hour_24', title: 'Minor escalation (Zainab Alert 1099 / CPWB 1121)', guidance: 'If subject is under 18, verify formal alert filing and supervisor escalation.' },
    { phase: 'hour_24', title: 'Share approved status update with family', guidance: 'Post a clear, honest progress note to the reporter lookup link (exclude unverified rumors).' },
    { phase: 'hour_24', title: 'Supervisor 24-hour uncertainty & lead review', guidance: 'Reassess all conflicts, sightings, and open tasks; assign next-day search zones.' },
  ];

  router.get('/cases/:caseId/playbook', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const existing = db
      .prepare('SELECT COUNT(*) as cnt FROM case_playbook_items WHERE case_id = ?')
      .get(req.params.caseId) as { cnt: number };
    if (Number(existing?.cnt || 0) === 0) {
      const ts = nowIso();
      withTransaction(db, () => {
        const currentCount = db
          .prepare('SELECT COUNT(*) as cnt FROM case_playbook_items WHERE case_id = ?')
          .get(req.params.caseId) as { cnt: number };
        if (Number(currentCount?.cnt || 0) === 0) {
          const insert = db.prepare(
            `INSERT INTO case_playbook_items (id, case_id, phase, title, guidance, sort_order, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          );
          GOLDEN_HOUR_TEMPLATE.forEach((tpl, idx) => {
            insert.run(crypto.randomUUID(), req.params.caseId, tpl.phase, tpl.title, tpl.guidance, idx + 1, ts);
          });
        }
      });
    }
    const rows = db
      .prepare(
        `SELECT i.id, i.phase, i.title, i.guidance, i.completed_at, p.full_name as completed_by_name, i.sort_order
         FROM case_playbook_items i
         LEFT JOIN profiles p ON p.id = i.completed_by
         WHERE i.case_id = ?
         ORDER BY i.sort_order ASC`,
      )
      .all(req.params.caseId);
    sendOk(res, rows);
  });

  router.patch('/cases/:caseId/playbook/:itemId', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z.object({ completed: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'completed boolean required.');
      return;
    }
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const ts = parsed.data.completed ? nowIso() : null;
    const by = parsed.data.completed ? user.id : null;
    const result = db
      .prepare('UPDATE case_playbook_items SET completed_at = ?, completed_by = ? WHERE id = ? AND case_id = ?')
      .run(ts, by, req.params.itemId, req.params.caseId);
    if (result.changes === 0) {
      sendError(res, 404, 'NOT_FOUND', 'Playbook step not found.');
      return;
    }
    const updated = db
      .prepare(
        `SELECT i.id, i.phase, i.title, i.guidance, i.completed_at, p.full_name as completed_by_name, i.sort_order
         FROM case_playbook_items i
         LEFT JOIN profiles p ON p.id = i.completed_by
         WHERE i.id = ?`,
      )
      .get(req.params.itemId);
    sendOk(res, updated);
  });

  // ── Field Search Zones ─────────────────────────────────────────────────────
  router.get('/cases/:caseId/search-zones', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const rows = db
      .prepare('SELECT id, label, area_description, assigned_team, status, notes, updated_at FROM search_zones WHERE case_id = ? ORDER BY updated_at DESC')
      .all(req.params.caseId);
    sendOk(res, rows);
  });

  router.post('/cases/:caseId/search-zones', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z
      .object({
        label: z.string().trim().min(2).max(120),
        areaDescription: z.string().trim().max(400).optional().default(''),
        assignedTeam: z.string().trim().max(120).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Provide a valid search zone label.');
      return;
    }
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const id = crypto.randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO search_zones (id, case_id, label, area_description, assigned_team, status, notes, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'planned', '', ?, ?, ?)`,
    ).run(id, req.params.caseId, parsed.data.label, parsed.data.areaDescription, parsed.data.assignedTeam, user.id, ts, ts);
    const created = db
      .prepare('SELECT id, label, area_description, assigned_team, status, notes, updated_at FROM search_zones WHERE id = ?')
      .get(id);
    sendOk(res, created, 201);
  });

  router.patch('/search-zones/:zoneId', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z
      .object({
        status: z.enum(['planned', 'in_progress', 'searched', 'needs_follow_up']).optional(),
        notes: z.string().max(500).optional(),
        assignedTeam: z.string().max(120).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid zone update.');
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT id, case_id, status, notes, assigned_team FROM search_zones WHERE id = ?').get(req.params.zoneId) as
      | { id: string; case_id: string; status: string; notes: string; assigned_team: string }
      | undefined;
    if (!existing) {
      sendError(res, 404, 'NOT_FOUND', 'Search zone not found.');
      return;
    }
    if (!canAccessCase(db, user, existing.case_id)) {
      sendError(res, 403, 'FORBIDDEN', 'Unauthorized.');
      return;
    }
    const ts = nowIso();
    db.prepare('UPDATE search_zones SET status = ?, notes = ?, assigned_team = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.status ?? existing.status,
      parsed.data.notes ?? existing.notes,
      parsed.data.assignedTeam ?? existing.assigned_team,
      user.id,
      ts,
      req.params.zoneId,
    );
    const updated = db
      .prepare('SELECT id, label, area_description, assigned_team, status, notes, updated_at FROM search_zones WHERE id = ?')
      .get(req.params.zoneId);
    sendOk(res, updated);
  });

  // ── Community Volunteer Network ────────────────────────────────────────────
  router.post('/public/volunteers/register', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        fullName: z.string().trim().min(2).max(120),
        city: z.string().trim().min(2).max(80),
        area: z.string().trim().max(120).optional().default(''),
        phone: z.string().trim().min(7).max(40),
        skills: z.string().trim().max(240).optional().default(''),
        availability: z.string().trim().max(40).optional().default('flexible'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Name, city, and valid phone are required.');
      return;
    }
    const digitsOnly = parsed.data.phone.replace(/\D/g, '');
    if (digitsOnly.length < 7 || digitsOnly.length > 15) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid phone number (7–15 digits).');
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO volunteers (id, full_name, city, area, phone, skills, availability, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(id, parsed.data.fullName, parsed.data.city, parsed.data.area, parsed.data.phone, parsed.data.skills, parsed.data.availability, ts, ts);
    createNotificationsForRoles(db, {
      roles: ['supervisor', 'admin'],
      type: 'volunteer_registered',
      title: `New volunteer: ${parsed.data.city}`,
      message: `${parsed.data.fullName} registered to assist in ${parsed.data.area || parsed.data.city}. Pending verification.`,
      resourceType: 'volunteer',
      resourceId: id,
    });
    sendOk(res, { id, status: 'pending' }, 201);
  });

  router.get('/volunteers', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const db = getDb();
    const city = String(req.query.city || '').trim();
    const rows = city
      ? db.prepare('SELECT id, full_name, city, area, phone, skills, availability, status, created_at FROM volunteers WHERE lower(city) = lower(?) ORDER BY created_at DESC').all(city)
      : db.prepare('SELECT id, full_name, city, area, phone, skills, availability, status, created_at FROM volunteers ORDER BY created_at DESC LIMIT 200').all();
    sendOk(res, rows);
  });

  router.patch('/volunteers/:volunteerId', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const parsed = z.object({ status: z.enum(['pending', 'verified', 'inactive']) }).safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Valid status required.');
      return;
    }
    const db = getDb();
    const ts = nowIso();
    const resUpd = db
      .prepare('UPDATE volunteers SET status = ?, verified_by = ?, updated_at = ? WHERE id = ?')
      .run(parsed.data.status, user.id, ts, req.params.volunteerId);
    if (resUpd.changes === 0) {
      sendError(res, 404, 'NOT_FOUND', 'Volunteer not found.');
      return;
    }
    sendOk(res, { id: req.params.volunteerId, status: parsed.data.status });
  });

  // ── City-Wise Alert Subscriptions ──────────────────────────────────────────
  router.post('/public/alerts/subscribe', publicLimiter, (req, res) => {
    const parsed = z
      .object({
        contactChannel: z.enum(['email', 'sms', 'whatsapp', 'push']),
        contactValue: z.string().trim().min(5).max(160),
        city: z.string().trim().min(2).max(80),
        consentGiven: z.boolean().refine((v) => v === true, 'Consent is required.'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Provide a valid city, contact channel, contact value, and consent.');
      return;
    }
    if (parsed.data.contactChannel === 'email') {
      const emailCheck = z.string().email().safeParse(parsed.data.contactValue);
      if (!emailCheck.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid email address.');
        return;
      }
    } else if (parsed.data.contactChannel === 'sms' || parsed.data.contactChannel === 'whatsapp') {
      const digits = parsed.data.contactValue.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid phone number (7–15 digits).');
        return;
      }
    }
    const db = getDb();
    const existingSub = db
      .prepare(
        `SELECT id FROM alert_subscriptions
         WHERE contact_channel = ? AND lower(contact_value) = lower(?) AND lower(city) = lower(?)
         LIMIT 1`,
      )
      .get(parsed.data.contactChannel, parsed.data.contactValue, parsed.data.city) as { id: string } | undefined;
    if (existingSub) {
      sendOk(res, { id: existingSub.id, city: parsed.data.city, channel: parsed.data.contactChannel, subscribed: true, alreadySubscribed: true }, 200);
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO alert_subscriptions (id, contact_channel, contact_value, city, consent_given, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
    ).run(id, parsed.data.contactChannel, parsed.data.contactValue, parsed.data.city, nowIso());
    sendOk(res, { id, city: parsed.data.city, channel: parsed.data.contactChannel, subscribed: true }, 201);
  });

  router.get('/alerts/subscriptions/summary', requireAuth, requireRoles('supervisor', 'admin'), (_req, res) => {
    const db = getDb();
    const byCity = db
      .prepare('SELECT city, contact_channel, COUNT(*) as count FROM alert_subscriptions GROUP BY city, contact_channel ORDER BY count DESC')
      .all();
    sendOk(res, { byCity, gatewayConfigured: false });
  });

  // ── Public Transparency & Impact Stats (Strictly Anonymized Aggregates) ────
  router.get('/public/impact-stats', publicLimiter, (_req, res) => {
    const db = getDb();
    const activeCases = Number((db.prepare("SELECT COUNT(*) as c FROM cases WHERE status IN ('submitted','under_review','active','awaiting_information')").get() as { c: number })?.c || 0);
    const resolvedCases = Number((db.prepare("SELECT COUNT(*) as c FROM cases WHERE status IN ('resolved','closed')").get() as { c: number })?.c || 0);
    const totalReports = Number((db.prepare('SELECT COUNT(*) as c FROM reports').get() as { c: number })?.c || 0);
    const totalSightings = Number((db.prepare('SELECT COUNT(*) as c FROM sightings').get() as { c: number })?.c || 0);
    const verifiedPartners = Number((db.prepare("SELECT COUNT(*) as c FROM organizations WHERE verification_status = 'verified'").get() as { c: number })?.c || 0);
    const verifiedVolunteers = Number((db.prepare("SELECT COUNT(*) as c FROM volunteers WHERE status = 'verified'").get() as { c: number })?.c || 0);
    const alertSubscribers = Number((db.prepare('SELECT COUNT(*) as c FROM alert_subscriptions').get() as { c: number })?.c || 0);

    const triageRows = db
      .prepare(
        `SELECT r.created_at as report_at, c.created_at as case_at
         FROM cases c JOIN reports r ON r.id = c.report_id
         LIMIT 200`,
      )
      .all() as { report_at: string; case_at: string }[];
    let avgTriageHours = 0;
    if (triageRows.length > 0) {
      const totalHrs = triageRows.reduce((acc, row) => {
        const diff = (new Date(row.case_at).getTime() - new Date(row.report_at).getTime()) / (1000 * 60 * 60);
        return acc + (Number.isFinite(diff) && diff >= 0 ? diff : 0);
      }, 0);
      avgTriageHours = Number((totalHrs / triageRows.length).toFixed(1));
    }

    sendOk(res, {
      activeCases,
      resolvedCases,
      totalReports,
      totalSightings,
      verifiedPartners,
      verifiedVolunteers,
      alertSubscribers,
      avgTriageHours,
    });
  });

  // ── Official Social Channels & Reviewed Announcement Queue ─────────────────
  router.get('/social/channels', (_req, res) => {
    sendOk(res, { channels: OFFICIAL_SOCIAL_CHANNELS });
  });

  router.get('/cases/:caseId/announcements', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'You are not authorized to access this case.');
      return;
    }
    const rows = db
      .prepare(
        `SELECT a.*, c.full_name as created_by_name, ap.full_name as approved_by_name
         FROM social_announcements a
         LEFT JOIN profiles c ON c.id = a.created_by
         LEFT JOIN profiles ap ON ap.id = a.approved_by
         WHERE a.case_id = ?
         ORDER BY a.created_at DESC`,
      )
      .all(req.params.caseId) as any[];
    sendOk(
      res,
      rows.map((r) => ({
        ...r,
        consent_verified: Boolean(r.consent_verified),
        privacy_checks: (() => {
          try {
            return JSON.parse(r.privacy_checks_json || '[]');
          } catch {
            return [];
          }
        })(),
      })),
    );
  });

  router.get('/announcements', requireAuth, requireRoles('supervisor', 'admin'), (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT a.*, c.full_name as created_by_name, ap.full_name as approved_by_name
         FROM social_announcements a
         LEFT JOIN profiles c ON c.id = a.created_by
         LEFT JOIN profiles ap ON ap.id = a.approved_by
         ORDER BY CASE WHEN a.status = 'pending_approval' THEN 0 ELSE 1 END, a.created_at DESC
         LIMIT 100`,
      )
      .all() as any[];
    sendOk(
      res,
      rows.map((r) => ({
        ...r,
        consent_verified: Boolean(r.consent_verified),
        privacy_checks: (() => {
          try {
            return JSON.parse(r.privacy_checks_json || '[]');
          } catch {
            return [];
          }
        })(),
      })),
    );
  });

  router.post('/cases/:caseId/announcements/draft', requireAuth, requireRoles('responder', 'supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    if (!canAccessCase(db, user, req.params.caseId)) {
      sendError(res, 403, 'FORBIDDEN', 'You are not authorized to access this case.');
      return;
    }
    const parsed = z
      .object({
        channel: z.enum(['whatsapp_channel', 'instagram', 'facebook']),
        consentVerified: z.boolean().default(false),
        customBody: z.string().max(1800).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Choose a valid social channel.');
      return;
    }

    const row = db
      .prepare(
        `SELECT id, case_reference, category, report_type, approximate_age, last_known_location_text, description, status
         FROM cases WHERE id = ?`,
      )
      .get(req.params.caseId) as any;
    if (!row) {
      sendError(res, 404, 'NOT_FOUND', 'Case not found.');
      return;
    }
    if (isRestrictedCategoryForPublicPost(row.category)) {
      sendError(
        res,
        403,
        'RESTRICTED_CATEGORY',
        'Confidential hospital patient or unidentified deceased-person cases cannot be drafted for public social announcements by default.',
      );
      return;
    }

    const minor = isMinorAge(row.approximate_age);
    const tpl = buildAnnouncementTemplate({
      caseReference: row.case_reference,
      category: row.category || 'missing_person',
      reportType: row.report_type || 'missing',
      approximateAge: row.approximate_age,
      generalArea: row.last_known_location_text,
      description: row.description,
      isMinor: minor,
    });

    const sanitized = sanitizePublicAnnouncementText(parsed.data.customBody?.trim() || tpl.bodyText);
    const redactedTotal = sanitized.redactedPhones + sanitized.redactedEmails + sanitized.redactedCnics;
    const checks = evaluateAnnouncementPrivacyChecks({
      rawDescription: row.description || '',
      sanitizedBody: sanitized.text,
      consentVerified: parsed.data.consentVerified,
      isMinor: minor,
      category: row.category || 'missing_person',
      redactedCount: redactedTotal,
    });

    const id = crypto.randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO social_announcements
       (id, case_id, case_reference, channel, template_type, headline, body_text, privacy_checks_json, consent_verified, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?, ?)`,
    ).run(
      id,
      row.id,
      row.case_reference,
      parsed.data.channel,
      tpl.templateType,
      tpl.headline,
      sanitized.text,
      JSON.stringify(checks),
      parsed.data.consentVerified ? 1 : 0,
      user.id,
      ts,
      ts,
    );

    addCaseEvent(db, {
      caseId: row.id,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'announcement_drafted',
      summary: `Public awareness announcement drafted for ${parsed.data.channel.replace('_', ' ')} and queued for supervisor review.`,
      relatedResourceType: 'announcement',
      relatedResourceId: id,
    });
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: 'Drafted public announcement',
      resourceType: 'social_announcement',
      resourceId: id,
      outcome: 'allowed',
      requestId: (req as RequestWithAuth).requestId,
      metadata: { channel: parsed.data.channel, caseReference: row.case_reference, redactedTotal },
    });
    createNotificationsForRoles(db, {
      roles: ['supervisor', 'admin'],
      type: 'announcement_review',
      title: `Announcement Approval Needed: ${row.case_reference}`,
      message: `A ${parsed.data.channel.replace('_', ' ')} awareness post is ready for privacy & consent review.`,
      resourceType: 'case',
      resourceId: row.id,
    });
    publishRealtimeEvent({
      type: 'approval_updated',
      caseId: row.id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { announcementId: id, status: 'pending_approval' },
    });

    sendOk(
      res,
      {
        id,
        case_id: row.id,
        case_reference: row.case_reference,
        channel: parsed.data.channel,
        template_type: tpl.templateType,
        headline: tpl.headline,
        body_text: sanitized.text,
        privacy_checks: checks,
        consent_verified: parsed.data.consentVerified,
        status: 'pending_approval',
        created_at: ts,
      },
      201,
    );
  });

  router.post('/announcements/:announcementId/review', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        decision: z.enum(['approved', 'rejected']),
        reviewNotes: z.string().max(500).optional(),
        confirmConsent: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Provide a valid review decision.');
      return;
    }

    const ann = db.prepare('SELECT * FROM social_announcements WHERE id = ?').get(req.params.announcementId) as any;
    if (!ann) {
      sendError(res, 404, 'NOT_FOUND', 'Announcement not found.');
      return;
    }
    if (parsed.data.decision === 'approved') {
      const hasConsent = Boolean(ann.consent_verified) || Boolean(parsed.data.confirmConsent);
      if (!hasConsent) {
        sendError(
          res,
          400,
          'CONSENT_REQUIRED',
          'Confirm reporter/guardian or authorized institutional consent before approving a public announcement.',
        );
        return;
      }
    }

    const ts = nowIso();
    const channelMeta = OFFICIAL_SOCIAL_CHANNELS.find((c) => c.id === ann.channel);
    const nextStatus = parsed.data.decision === 'approved' ? 'manual_ready' : 'rejected';
    const noteText =
      parsed.data.reviewNotes?.trim() ||
      (parsed.data.decision === 'approved'
        ? channelMeta?.automationNote || 'Approved for manual publication.'
        : 'Rejected during privacy/safety review.');

    db.prepare(
      `UPDATE social_announcements
       SET status = ?,
           consent_verified = CASE WHEN ? THEN 1 ELSE consent_verified END,
           approved_by = ?,
           approved_at = ?,
           review_notes = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      nextStatus,
      parsed.data.decision === 'approved' ? 1 : 0,
      user.id,
      ts,
      noteText,
      ts,
      ann.id,
    );

    addCaseEvent(db, {
      caseId: ann.case_id,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: parsed.data.decision === 'approved' ? 'announcement_approved' : 'announcement_rejected',
      summary:
        parsed.data.decision === 'approved'
          ? `Public announcement approved (${ann.channel.replace('_', ' ')}) — ready for official manual publish.`
          : `Public announcement rejected (${ann.channel.replace('_', ' ')}): ${noteText}`,
      relatedResourceType: 'announcement',
      relatedResourceId: ann.id,
    });
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: parsed.data.decision === 'approved' ? 'Approved public announcement' : 'Rejected public announcement',
      resourceType: 'social_announcement',
      resourceId: ann.id,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
      metadata: { channel: ann.channel, nextStatus },
    });
    publishRealtimeEvent({
      type: 'approval_updated',
      caseId: ann.case_id,
      roles: ['responder', 'supervisor', 'admin'],
      payload: { announcementId: ann.id, status: nextStatus },
    });

    sendOk(res, {
      id: ann.id,
      status: nextStatus,
      channelUrl: channelMeta?.url || null,
      automationNote: channelMeta?.automationNote || null,
    });
  });

  router.post('/announcements/:announcementId/mark-published', requireAuth, requireRoles('supervisor', 'admin'), (req, res) => {
    const user = (req as RequestWithAuth).user!;
    const db = getDb();
    const parsed = z
      .object({
        externalPostUrl: z.string().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid publication record.');
      return;
    }

    const ann = db.prepare('SELECT * FROM social_announcements WHERE id = ?').get(req.params.announcementId) as any;
    if (!ann) {
      sendError(res, 404, 'NOT_FOUND', 'Announcement not found.');
      return;
    }
    if (ann.status !== 'manual_ready' && ann.status !== 'approved' && ann.status !== 'failed') {
      sendError(res, 400, 'NOT_APPROVED', 'Only approved announcements can be recorded as published.');
      return;
    }

    let safeUrl: string | null = null;
    if (parsed.data.externalPostUrl?.trim()) {
      try {
        const u = new URL(parsed.data.externalPostUrl.trim());
        if (u.protocol === 'https:' || u.protocol === 'http:') {
          safeUrl = u.toString();
        } else {
          sendError(res, 400, 'INVALID_URL', 'Post URL must use http:// or https://.');
          return;
        }
      } catch {
        sendError(res, 400, 'INVALID_URL', 'Provide a valid post URL.');
        return;
      }
    }

    const ts = nowIso();
    db.prepare(
      `UPDATE social_announcements
       SET status = 'published', published_at = ?, external_post_url = ?, updated_at = ?
       WHERE id = ?`,
    ).run(ts, safeUrl, ts, ann.id);

    addCaseEvent(db, {
      caseId: ann.case_id,
      actorId: user.id,
      actorLabel: user.fullName,
      eventType: 'announcement_published',
      summary: `Public announcement recorded as published on ${ann.channel.replace('_', ' ')}${safeUrl ? ` (${safeUrl})` : ''}.`,
      relatedResourceType: 'announcement',
      relatedResourceId: ann.id,
    });
    writeAudit(db, {
      actorId: user.id,
      actorLabel: user.fullName,
      actorRole: user.role,
      action: 'Recorded published announcement',
      resourceType: 'social_announcement',
      resourceId: ann.id,
      outcome: 'updated',
      requestId: (req as RequestWithAuth).requestId,
      metadata: { channel: ann.channel, externalPostUrl: safeUrl },
    });

    sendOk(res, { id: ann.id, status: 'published', publishedAt: ts, externalPostUrl: safeUrl });
  });

  return router;
}
