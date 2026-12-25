import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { type DatabaseSync } from 'node:sqlite';
import { getDb, setDbForTest } from '../server/db.ts';
import {
  attachRequestId,
  createSession,
  deleteSessionByToken,
  hashPassword,
  resolveUserByToken,
  sha256,
  verifyPassword,
  type AuthUser,
} from '../server/auth.ts';
import { createApiRouter } from '../server/api.ts';
import {
  CASE_TRANSITIONS,
  EVIDENCE_TRANSITIONS,
  REFERRAL_TRANSITIONS,
  TASK_TRANSITIONS,
} from '../server/agents/schemas.ts';
import { DeepSeekProvider, ProviderError, type LLMProvider } from '../server/agents/providers.ts';
import { runAgentWorkflow, runCaseCopilot } from '../server/agents/orchestrator.ts';
import {
  buildTelDeepLink,
  buildWhatsAppDeepLink,
  normalizePhoneNumber,
  resolveAuthorizedContactOptions,
} from '../server/contact.ts';

let server: http.Server;
let baseUrl = '';

async function reqJson(
  path: string,
  options: { method?: string; body?: unknown; token?: string } = {},
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || (options.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

function seedTestFixtures(db: DatabaseSync) {
  const ts = '2026-12-01T10:00:00.000Z';
  const pw = hashPassword('IsolatedTestPass!99');

  const insertUser = db.prepare(
    `INSERT INTO profiles (id, email, password_hash, full_name, role, account_status, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?)`,
  );
  insertUser.run('u-responder', 'responder@test.local', pw, 'Test Responder', 'responder', ts, ts);
  insertUser.run('u-sup-1', 'sup1@test.local', pw, 'Test Supervisor One', 'supervisor', ts, ts);
  insertUser.run('u-sup-2', 'sup2@test.local', pw, 'Test Supervisor Two', 'supervisor', ts, ts);
  insertUser.run('u-admin', 'admin@test.local', pw, 'Test Admin', 'admin', ts, ts);
  insertUser.run('u-partner', 'partner@test.local', pw, 'Test Verified Partner', 'partner_user', ts, ts);
  insertUser.run('u-partner-pending', 'pending@test.local', pw, 'Test Pending Partner', 'partner_user', ts, ts);

  const insertOrg = db.prepare(
    `INSERT INTO organizations (id, name, organization_type, city, contact_email, verification_status, is_synthetic, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  );
  insertOrg.run('org-a', 'Test Verified Org A', 'hospital', 'Test City', 'orga@test.local', 'verified', ts, ts);
  insertOrg.run('org-b', 'Test Verified Org B', 'transit', 'Test City', 'orgb@test.local', 'verified', ts, ts);
  insertOrg.run('org-pending', 'Test Pending Org', 'shelter', 'Test City', 'orgp@test.local', 'pending', ts, ts);

  const insertMember = db.prepare(
    `INSERT INTO organization_members (id, organization_id, user_id, membership_role, status, created_at)
     VALUES (?, ?, ?, 'lead', 'active', ?)`,
  );
  insertMember.run('mem-a', 'org-a', 'u-partner', ts);
  insertMember.run('mem-p', 'org-pending', 'u-partner-pending', ts);

  db.prepare(
    `INSERT INTO reports (id, public_reference, public_token_hash, reporter_name, reporter_contact, relationship, person_name, approximate_age, last_known_location_text, original_content, unknowns_json, status, public_status_note, consent_acknowledged, is_synthetic, created_at, updated_at)
     VALUES ('rpt-0001', 'TEST-RPT-0001', ?, 'Fixture Reporter', '555-0100', 'Sibling', 'Fixture Subject', 'Unknown', 'Fixture Terminal', 'Fixture report narrative.', '[]', 'under_review', 'Under review.', 1, 1, ?, ?)`,
  ).run(sha256('TEST-TOKEN-0001'), ts, ts);

  db.prepare(
    `INSERT INTO cases (id, case_reference, report_id, person_name, approximate_age, description, last_known_location_text, location_label, unknowns_json, public_updates_json, uncertainty_level, status, assigned_responder_id, created_by, version, is_synthetic, created_at, updated_at)
     VALUES ('case-test-1', 'TEST-CASE-0001', 'rpt-0001', 'Fixture Subject', 'Unknown', 'Fixture case description.', 'Fixture Terminal', 'reported', '[]', '[]', 'high', 'active', 'u-responder', 'u-responder', 1, 1, ?, ?)`,
  ).run(ts, ts);

  db.prepare(
    `INSERT INTO evidence (id, case_id, source_type, source_label, title, description, submitted_at, reliability_note, verification_status, location_label, is_synthetic, created_at, updated_at)
     VALUES ('ev-001', 'case-test-1', 'family_report', 'Fixture Source', 'Fixture evidence note', 'Last observed near platform 2.', ?, 'Initial unverified note', 'unverified', 'reported', 1, ?, ?)`,
  ).run(ts, ts, ts);

  db.prepare(
    `INSERT INTO referrals (id, organization_id, submitted_by, case_id, related_case_reference, direction, category, description, institution_location, status, approved_status_note, is_synthetic, created_at, updated_at)
     VALUES ('ref-001', 'org-a', 'u-partner', 'case-test-1', 'TEST-CASE-0001', 'inbound', 'Admissions Check', 'Fixture referral A.', 'Org A Reception', 'submitted', 'Queued.', 1, ?, ?)`,
  ).run(ts, ts);

  db.prepare(
    `INSERT INTO referrals (id, organization_id, submitted_by, case_id, related_case_reference, direction, category, description, institution_location, status, approved_status_note, is_synthetic, created_at, updated_at)
     VALUES ('ref-002', 'org-b', 'u-responder', 'case-test-1', 'TEST-CASE-0001', 'inbound', 'Transit Check', 'Fixture referral B.', 'Org B Desk', 'submitted', 'Queued.', 1, ?, ?)`,
  ).run(ts, ts);

  db.prepare(
    `INSERT INTO approval_requests (id, case_id, resource_type, resource_id, requested_action, reason, evidence_references_json, sensitivity_level, required_approvals, status, version, requested_by, is_synthetic, created_at, updated_at)
     VALUES ('app-001', 'case-test-1', 'public_advisory', 'case-test-1', 'Publish initial advisory', 'Fixture two-person approval.', '["ev-001"]', 'high', 2, 'pending', 1, 'u-responder', 1, ?, ?)`,
  ).run(ts, ts);

  db.prepare(
    `INSERT INTO approval_decisions (id, approval_request_id, approver_id, decision, reason, decided_at)
     VALUES ('ad-001', 'app-001', 'u-sup-1', 'approved', 'First fixture sign-off.', ?)`,
  ).run(ts);
}

before(async () => {
  // Isolate all tests in an in-memory SQLite database
  const testDb = getDb(':memory:');
  setDbForTest(testDb);
  seedTestFixtures(testDb);

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(attachRequestId);
  app.use('/api/v1', createApiRouter());

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  setDbForTest(null);
});

describe('Clean Boot & First-Run Admin Bootstrap', () => {
  it('starts completely empty with needsBootstrap=true and promotes only the first registered account to admin', async () => {
    const emptyDb = getDb(':memory:');
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use(attachRequestId);
    const prevDb = getDb();
    setDbForTest(emptyDb);
    app.use('/api/v1', createApiRouter());
    const bootstrapServer = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = bootstrapServer.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind bootstrap server');
      const url = `http://127.0.0.1:${addr.port}/api/v1`;

      const counts = {
        profiles: (emptyDb.prepare('SELECT COUNT(*) as c FROM profiles').get() as { c: number }).c,
        cases: (emptyDb.prepare('SELECT COUNT(*) as c FROM cases').get() as { c: number }).c,
        reports: (emptyDb.prepare('SELECT COUNT(*) as c FROM reports').get() as { c: number }).c,
        orgs: (emptyDb.prepare('SELECT COUNT(*) as c FROM organizations').get() as { c: number }).c,
      };
      assert.deepEqual(counts, { profiles: 0, cases: 0, reports: 0, orgs: 0 });

      const h1 = await fetch(`${url}/health`).then((r) => r.json());
      assert.equal(h1.data.needsBootstrap, true);
      assert.equal(h1.data.demoAccountsEnabled, false);

      const first = await fetch(`${url}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Initial Admin',
          email: 'first.admin@test.local',
          password: 'AdminPassword!123',
        }),
      }).then((r) => r.json());
      assert.equal(first.data.user.role, 'admin');

      const h2 = await fetch(`${url}/health`).then((r) => r.json());
      assert.equal(h2.data.needsBootstrap, false);

      const second = await fetch(`${url}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Regular Public User',
          email: 'second.user@test.local',
          password: 'UserPassword!123',
        }),
      }).then((r) => r.json());
      assert.equal(second.data.user.role, 'public_user');
    } finally {
      setDbForTest(prevDb);
      await new Promise<void>((resolve) => bootstrapServer.close(() => resolve()));
      emptyDb.close();
    }
  });
});

describe('Auth & Password Hashing', () => {
  it('hashes and verifies scrypt passwords safely', () => {
    const hash = hashPassword('StrongDemoPass!42');
    assert.ok(hash.includes(':'));
    assert.equal(verifyPassword('StrongDemoPass!42', hash), true);
    assert.equal(verifyPassword('WrongPassword', hash), false);
    assert.equal(verifyPassword('StrongDemoPass!42', null), false);
  });

  it('creates, resolves, deletes, and expires DB-backed sessions', () => {
    const db = getDb();
    const session = createSession(db, 'u-responder');
    const resolved = resolveUserByToken(db, session.token);
    assert.equal(resolved?.id, 'u-responder');
    assert.equal(resolved?.role, 'responder');

    // Tamper expiry to past
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
      '2020-01-01T00:00:00.000Z',
      sha256(session.token),
    );
    assert.equal(resolveUserByToken(db, session.token), null);

    const session2 = createSession(db, 'u-responder');
    deleteSessionByToken(db, session2.token);
    assert.equal(resolveUserByToken(db, session2.token), null);
  });
});

describe('Public Portal & Status Minimization', () => {
  it('submits a public report and enforces minimized token lookup', async () => {
    const submit = await reqJson('/public/reports', {
      body: {
        reporterName: 'Synthetic Family Tester',
        reporterContact: '555-0199-TEST',
        relationship: 'Sibling',
        personName: 'Test Person',
        approximateAge: 'Unknown',
        lastKnownLocationText: 'Central Bus Stand',
        originalContent: 'Last seen near the bus terminal waiting area around noon.',
        unknowns: ['Clothing color unknown'],
        consentAcknowledged: true,
      },
    });
    assert.equal(submit.status, 201);
    const { publicReference, verificationToken } = submit.json.data;
    assert.ok(publicReference);
    assert.ok(verificationToken);

    // Valid token returns minimized status without reporter contact or internal case fields
    const lookup = await reqJson('/public/reports/status', {
      body: { publicReference, verificationToken },
    });
    assert.equal(lookup.status, 200);
    assert.equal(lookup.json.data.publicReference, publicReference);
    assert.equal(lookup.json.data.reporterContact, undefined);
    assert.equal(lookup.json.data.reporter_contact, undefined);
    assert.equal(lookup.json.data.latitude, undefined);

    // Invalid token must fail
    const badLookup = await reqJson('/public/reports/status', {
      body: { publicReference, verificationToken: 'INVALID-TOKEN-0000' },
    });
    assert.ok(badLookup.status === 401 || badLookup.status === 403 || badLookup.status === 404);
  });
});

describe('RBAC, Cross-Org Isolation & Verification Lock', () => {
  it('denies unauthenticated and public_user access to protected case endpoints', async () => {
    const unauth = await reqJson('/cases');
    assert.equal(unauth.status, 401);

    const reg = await reqJson('/auth/register', {
      body: {
        fullName: 'Public Tester',
        email: `public.${Date.now()}@example.test`,
        password: 'TestPassword!123',
      },
    });
    assert.equal(reg.status, 201);
    const publicToken = reg.json.data.token as string;
    const denied = await reqJson('/cases', { token: publicToken });
    assert.equal(denied.status, 403);
  });

  it('locks unverified partner orgs and isolates verified partner referrals', async () => {
    const pendingToken = createSession(getDb(), 'u-partner-pending').token;

    const lockedSubmit = await reqJson('/referrals', {
      token: pendingToken,
      body: {
        relatedCaseReference: 'TEST-CASE-0001',
        category: 'Shelter Check',
        institutionLocation: 'South Shelter',
        description: 'Attempt from pending unverified organization.',
      },
    });
    assert.equal(lockedSubmit.status, 403);

    const partnerToken = createSession(getDb(), 'u-partner').token;

    const list = await reqJson('/referrals', { token: partnerToken });
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.json.data));
    for (const ref of list.json.data) {
      assert.equal(ref.organization_id, 'org-a');
    }

    // Attempt cross-org IDOR read on org-b's referral
    const crossOrg = await reqJson('/referrals/ref-002', { token: partnerToken });
    assert.equal(crossOrg.status, 403);
  });
});

describe('Two-Person Approval Enforcement & Separation of Duties', () => {
  it('blocks duplicate approver, blocks self-approval, and approves with two distinct supervisors', async () => {
    const sup1Token = createSession(getDb(), 'u-sup-1').token;
    const sup2Token = createSession(getDb(), 'u-sup-2').token;

    // Duplicate sign by u-sup-1 on fixture app-001 (already signed by u-sup-1) must fail
    const dup = await reqJson('/approvals/app-001/decisions', {
      token: sup1Token,
      body: { decision: 'approved', reason: 'Duplicate sign attempt' },
    });
    assert.equal(dup.status, 409);

    // Distinct second supervisor u-sup-2 completes app-001 (2/2)
    const secondSign = await reqJson('/approvals/app-001/decisions', {
      token: sup2Token,
      body: { decision: 'approved', reason: 'Second distinct supervisor review' },
    });
    assert.equal(secondSign.status, 200);
    assert.equal(secondSign.json.data.status, 'approved');

    // Re-deciding an already-approved request must fail
    const afterClosed = await reqJson('/approvals/app-001/decisions', {
      token: sup1Token,
      body: { decision: 'rejected', reason: 'Late override attempt' },
    });
    assert.equal(afterClosed.status, 409);

    // Create a new approval request as u-sup-2 and verify self-approval is blocked
    const created = await reqJson('/approvals', {
      token: sup2Token,
      body: {
        caseId: 'case-test-1',
        resourceType: 'public_advisory',
        resourceId: 'case-test-1',
        requestedAction: 'Self-approval guard test',
        reason: 'Verify requester cannot approve own request.',
        requiredApprovals: 2,
      },
    });
    assert.equal(created.status, 201);
    const selfSign = await reqJson(`/approvals/${created.json.data.id}/decisions`, {
      token: sup2Token,
      body: { decision: 'approved', reason: 'Self approval attempt' },
    });
    assert.equal(selfSign.status, 403);
  });
});

describe('State Machine Transitions', () => {
  it('enforces valid lifecycle transition graphs', () => {
    assert.deepEqual(CASE_TRANSITIONS.closed, []);
    assert.ok(CASE_TRANSITIONS.active.includes('under_review'));
    assert.ok(EVIDENCE_TRANSITIONS.unverified.includes('verified'));
    assert.ok(TASK_TRANSITIONS.proposed.includes('in_progress'));
    assert.deepEqual(REFERRAL_TRANSITIONS.closed, []);
  });
});

describe('AI Provider Abstraction & Agent Orchestrator', () => {
  const actor: AuthUser = {
    id: 'u-responder',
    email: 'responder@test.local',
    fullName: 'Test Responder',
    role: 'responder',
    accountStatus: 'active',
    organizationId: null,
    organizationName: null,
    organizationStatus: null,
    isDemo: false,
  };

  it('persists structured assessments cleanly with a valid mock provider', async () => {
    const mockProvider: LLMProvider = {
      providerName: 'gemini',
      modelName: 'mock-test-model',
      isConfigured: () => true,
      supportsMultimodal: () => true,
      healthCheck: () => ({
        provider: 'gemini',
        model: 'mock-test-model',
        configured: true,
        active: true,
        supportsMultimodal: true,
        status: 'ready',
      }),
      async generateStructuredOutput(req) {
        if (req.agentName === 'intake_agent') {
          return req.schema.parse({
            summary: 'Synthetic intake summary for test case.',
            extracted_fields: [
              {
                field_name: 'area',
                value: 'Synthetic Park',
                source_text: 'Synthetic Park',
                source_reference: 'case-test-1',
                extraction_note: 'Explicitly stated',
                requires_human_review: true,
              },
            ],
            missing_fields: ['Exact clothing'],
            ambiguities: ['Time approximate'],
            source_references: ['case-test-1'],
            limitations: ['Test fixture data'],
          });
        }
        if (req.agentName === 'evidence_agent' || req.agentName === 'evidence_consensus_agent') {
          return req.schema.parse({
            summary: 'Synthetic evidence analysis.',
            potential_duplicates: [],
            potential_contradictions: [],
            missing_information: [],
            verification_questions: ['Can source confirm timestamp?'],
            limitations: ['Requires human review'],
          });
        }
        return req.schema.parse({
          summary: 'Synthetic planning recommendations.',
          recommended_tasks: [
            {
              title: 'Verify bus terminal CCTV window',
              description: 'Request authorized confirmation of camera availability.',
              priority: 'high',
              priority_reason: 'Resolves timestamp gap.',
              supporting_evidence_ids: ['ev-001'],
              required_role: 'responder',
              approval_level: 'none',
              completion_criteria: 'Camera availability logged.',
              requires_human_review: true,
            },
          ],
          unresolved_questions: ['Was camera online?'],
          limitations: ['Human approval required before external outreach'],
        });
      },
    };

    const result = await runAgentWorkflow(getDb(), {
      caseId: 'case-test-1',
      triggerType: 'manual_reassessment',
      actor,
      requestId: 'test-req-ok',
      consensusMode: true,
      providerOverride: mockProvider,
    });

    assert.equal(result.status, 'succeeded');
    assert.equal(result.consensusUsed, true);
    assert.ok(result.stepTrace.some((s) => s.node === 'consensus_cross_check'));
    const saved = getDb()
      .prepare('SELECT id, agent_name FROM agent_assessments WHERE agent_run_id = ?')
      .all(result.runId) as { id: string; agent_name: string }[];
    assert.equal(saved.length, 4); // intake + evidence + consensus + planning

    // Human review disposition endpoint updates persisted status
    const responderToken = createSession(getDb(), 'u-responder').token;
    const rev = await reqJson(`/agent-assessments/${saved[0].id}/review`, {
      token: responderToken,
      body: { status: 'accepted', note: 'Verified manually against narrative.' },
    });
    assert.equal(rev.status, 200);
    assert.equal(rev.json.data.human_review_status, 'accepted');
  });

  it('answers grounded questions via runCaseCopilot with cited record IDs', async () => {
    const copilotMock: LLMProvider = {
      providerName: 'gemini',
      modelName: 'mock-copilot',
      isConfigured: () => true,
      supportsMultimodal: () => true,
      healthCheck: () => ({
        provider: 'gemini',
        model: 'mock-copilot',
        configured: true,
        active: true,
        supportsMultimodal: true,
        status: 'ready',
      }),
      async generateStructuredOutput(req) {
        return req.schema.parse({
          answer: 'One timestamp conflict remains between two witness notes.',
          cited_record_ids: ['ev-001', 'ev-002'],
          explicit_unknowns: ['Exact jacket color unconfirmed'],
          suggested_next_checks: ['Verify CCTV timestamp offset'],
          uncertainty_note: 'Advisory summary requiring human review.',
          requires_human_review: true,
        });
      },
    };
    const out = await runCaseCopilot(getDb(), {
      caseId: 'case-test-1',
      question: 'What conflicts remain?',
      actor,
      requestId: 'copilot-test',
      providerOverride: copilotMock,
    });
    assert.equal(out.response.cited_record_ids[0], 'ev-001');
    assert.equal(out.response.requires_human_review, true);
  });

  it('persists failed status cleanly without fabricating data when provider fails', async () => {
    const failingProvider: LLMProvider = {
      providerName: 'gemini',
      modelName: 'failing-mock-model',
      isConfigured: () => true,
      supportsMultimodal: () => true,
      healthCheck: () => ({
        provider: 'gemini',
        model: 'failing-mock-model',
        configured: true,
        active: true,
        supportsMultimodal: true,
        status: 'ready',
      }),
      async generateStructuredOutput() {
        throw new ProviderError('gemini', 'INVALID_JSON', 'Malformed JSON output in test.');
      },
    };

    const result = await runAgentWorkflow(getDb(), {
      caseId: 'case-test-1',
      triggerType: 'manual_reassessment',
      actor,
      requestId: 'test-req-fail',
      providerOverride: failingProvider,
    });

    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, 'INVALID_JSON');
    const saved = getDb()
      .prepare('SELECT COUNT(*) as c FROM agent_assessments WHERE agent_run_id = ?')
      .get(result.runId) as { c: number };
    assert.equal(saved.c, 0);
  });

  it('reports unconfigured state safely for DeepSeekProvider without API key', async () => {
    const original = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const ds = new DeepSeekProvider();
      if (!ds.isConfigured()) {
        assert.equal(ds.healthCheck().status, 'unconfigured');
      }
    } finally {
      if (original !== undefined) process.env.DEEPSEEK_API_KEY = original;
    }
  });
});

describe('Referral Review & Public Advisory Publish Loop', () => {
  it('enforces referral review transitions and publishes approved public updates', async () => {
    const responderToken = createSession(getDb(), 'u-responder').token;
    const sup1Token = createSession(getDb(), 'u-sup-1').token;
    const sup2Token = createSession(getDb(), 'u-sup-2').token;

    const revRef = await reqJson('/referrals/ref-001/review', {
      token: responderToken,
      body: { status: 'accepted_for_verification', reviewNotes: 'Accepted by desk.' },
    });
    assert.equal(revRef.status, 200);
    assert.equal(revRef.json.data.status, 'accepted_for_verification');

    // Create and double-approve a public_advisory on case-test-1
    const app = await reqJson('/approvals', {
      token: responderToken,
      body: {
        caseId: 'case-test-1',
        resourceType: 'public_advisory',
        resourceId: 'case-test-1',
        requestedAction: 'Verification check completed at transit hub',
        reason: 'Two-person reviewed public-safe summary.',
        requiredApprovals: 2,
      },
    });
    assert.equal(app.status, 201);
    const id = app.json.data.id;

    const d1 = await reqJson(`/approvals/${id}/decisions`, {
      token: sup1Token,
      body: { decision: 'approved', reason: 'First review complete.' },
    });
    assert.equal(d1.status, 200);
    const d2 = await reqJson(`/approvals/${id}/decisions`, {
      token: sup2Token,
      body: { decision: 'approved', reason: 'Second review complete.' },
    });
    assert.equal(d2.status, 200);
    assert.equal(d2.json.data.status, 'approved');

    // Confirm sanitized update now appears on public status lookup
    const lookup = await reqJson('/public/reports/status', {
      body: { publicReference: 'TEST-RPT-0001', verificationToken: 'TEST-TOKEN-0001' },
    });
    assert.equal(lookup.status, 200);
    const msgs = (lookup.json.data.approvedUpdates || []).map((u: any) => u.message);
    assert.ok(msgs.some((m: string) => m.includes('Verification check completed at transit hub')));
  });
});

describe('API Health Endpoint', () => {
  it('exposes provider readiness and model catalog without leaking secrets', async () => {
    const res = await reqJson('/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.data.status, 'ok');
    assert.ok(Array.isArray(res.json.data.modelCatalog));
    assert.ok(res.json.data.modelCatalog.length >= 4);
    const raw = JSON.stringify(res.json);
    assert.equal(raw.includes('AIza'), false);
    assert.equal(raw.includes('DEEPSEEK_API_KEY'), false);
    assert.equal(raw.includes('GEMINI_API_KEY'), false);
  });
});

describe('Instant Reporter Contact & Sighting Communication Module', () => {
  it('generates safe WhatsApp Click-to-Chat and SIM tel: deep links and rejects invalid or missing numbers', () => {
    const valid = normalizePhoneNumber('+92 300-1234567');
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.e164, '+923001234567');
      assert.equal(valid.digits, '923001234567');
      assert.ok(valid.masked.endsWith('67') && !valid.masked.includes('1234567'));

      const waUrl = buildWhatsAppDeepLink({
        digits: valid.digits,
        reference: 'KHOJ-CASE-2026-0999',
        generalLocation: 'Liberty Market Area',
        sightingSummary: 'Unverified sighting near bus stop.',
      });
      assert.ok(waUrl.startsWith('https://wa.me/923001234567?text='));
      assert.ok(decodeURIComponent(waUrl).includes('KHOJ-CASE-2026-0999'));
      assert.ok(decodeURIComponent(waUrl).includes('UNVERIFIED'));

      const telUrl = buildTelDeepLink(valid.e164);
      assert.equal(telUrl, 'tel:+923001234567');
    }

    assert.equal(normalizePhoneNumber('').ok, false);
    assert.equal(normalizePhoneNumber(null).ok, false);
    assert.equal(normalizePhoneNumber('123').ok, false);
    assert.equal(normalizePhoneNumber('javascript:alert(1)').ok, false);

    // Missing phone returns unavailable safely even if consent is true
    const missingOpts = resolveAuthorizedContactOptions(
      {
        contact_phone: null,
        contact_methods_json: '["whatsapp","call"]',
        direct_contact_consent: 1,
        contact_revoked_at: null,
      },
      { reference: 'REF-1', generalLocation: 'Area', sightingSummary: 'Saw person' },
    );
    assert.equal(missingOpts.available, false);
    assert.equal(missingOpts.whatsappUrl, null);
    assert.equal(missingOpts.telUrl, null);
  });

  it('enforces consent disabled, WhatsApp-only, call-only, and revoked preferences in resolver', () => {
    const ctx = { reference: 'REF-2', generalLocation: 'Station', sightingSummary: 'Brief sighting' };

    const disabled = resolveAuthorizedContactOptions(
      {
        contact_phone: '+923001234567',
        contact_methods_json: '["whatsapp","call"]',
        direct_contact_consent: 0,
        contact_revoked_at: null,
      },
      ctx,
    );
    assert.equal(disabled.available, false);
    assert.equal(disabled.whatsappUrl, null);
    assert.equal(disabled.telUrl, null);

    const waOnly = resolveAuthorizedContactOptions(
      {
        contact_phone: '+923001234567',
        contact_methods_json: '["whatsapp"]',
        direct_contact_consent: 1,
        contact_revoked_at: null,
      },
      ctx,
    );
    assert.equal(waOnly.available, true);
    assert.ok(waOnly.whatsappUrl?.startsWith('https://wa.me/923001234567'));
    assert.equal(waOnly.telUrl, null);

    const callOnly = resolveAuthorizedContactOptions(
      {
        contact_phone: '+923001234567',
        contact_methods_json: '["call"]',
        direct_contact_consent: 1,
        contact_revoked_at: null,
      },
      ctx,
    );
    assert.equal(callOnly.available, true);
    assert.equal(callOnly.whatsappUrl, null);
    assert.equal(callOnly.telUrl, 'tel:+923001234567');

    const revoked = resolveAuthorizedContactOptions(
      {
        contact_phone: '+923001234567',
        contact_methods_json: '["whatsapp","call"]',
        direct_contact_consent: 1,
        contact_revoked_at: '2026-12-20T00:00:00.000Z',
      },
      ctx,
    );
    assert.equal(revoked.available, false);
    assert.equal(revoked.whatsappUrl, null);
    assert.equal(revoked.telUrl, null);
  });

  it('runs end-to-end report → case → sighting → authorized contact → revoke → blocked contact with audit logs', async () => {
    const responderToken = createSession(getDb(), 'u-responder').token;

    // 1. Invalid phone rejected when consent enabled
    const badPhone = await reqJson('/public/reports', {
      body: {
        reporterName: 'Contact Tester',
        reporterContact: 'reporter@test.local',
        relationship: 'Parent',
        personName: 'Minor Test Subject',
        approximateAge: '14',
        lastKnownLocationText: 'North Park',
        originalContent: 'Report with invalid contact number test.',
        consentAcknowledged: true,
        contactPhone: 'not-a-phone',
        contactMethods: ['whatsapp'],
        directContactConsent: true,
      },
    });
    assert.equal(badPhone.status, 400);
    assert.equal(badPhone.json.error.code, 'INVALID_PHONE');

    // 2. Valid report with both WhatsApp and SIM call consent
    const reportRes = await reqJson('/public/reports', {
      body: {
        reporterName: 'Contact Tester',
        reporterContact: 'reporter@test.local',
        relationship: 'Sibling',
        personName: 'Protected Young Subject',
        approximateAge: '15',
        lastKnownLocationText: 'Civic Center Road',
        originalContent: 'Last seen exiting library around afternoon.',
        consentAcknowledged: true,
        contactPhone: '+923005556677',
        contactMethods: ['whatsapp', 'call'],
        directContactConsent: true,
      },
    });
    assert.equal(reportRes.status, 201);
    const { reportId, publicReference, verificationToken } = reportRes.json.data;

    // 3. Status lookup returns maskedPhone, never raw phone
    const statusRes = await reqJson('/public/reports/status', {
      body: { publicReference, verificationToken },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(JSON.stringify(statusRes.json).includes('3005556677'), false);
    assert.equal(statusRes.json.data.contactPreferences.directContactConsent, true);
    assert.ok(statusRes.json.data.contactPreferences.maskedPhone.endsWith('77'));

    // 4. Promote to operational case
    const caseRes = await reqJson('/cases', {
      token: responderToken,
      body: {
        reportId,
        personName: 'Protected Young Subject',
        approximateAge: '15',
        description: 'Library exit report linked for sighting flow.',
        lastKnownLocationText: 'Civic Center Road',
        locationLabel: 'reported',
      },
    });
    assert.equal(caseRes.status, 201);
    const caseId = caseRes.json.data.id;
    const caseRef = caseRes.json.data.case_reference;

    // 5. Public directory hides raw phone AND minimizes minor name
    const dirRes = await reqJson('/public/cases');
    assert.equal(dirRes.status, 200);
    const dirRaw = JSON.stringify(dirRes.json);
    assert.equal(dirRaw.includes('3005556677'), false);
    assert.equal(dirRaw.includes('Protected Young Subject'), false);
    const listed = dirRes.json.data.find((c: any) => c.caseReference === caseRef);
    assert.ok(listed);
    assert.equal(listed.isProtectedMinor, true);
    assert.equal(listed.directContactAvailable, true);

    // 6. Finder submits sighting & receives authorized links + sightingToken
    const sightingRes = await reqJson(`/public/cases/${caseRef}/sightings`, {
      body: {
        finderName: 'Transit Witness',
        locationText: 'Civic Metro Gate 2',
        sightingTimeText: '10 minutes ago',
        description: 'Saw someone matching description near ticket booth.',
      },
    });
    assert.equal(sightingRes.status, 201);
    const { sightingId, sightingToken, contactOptions, unverifiedWarning } = sightingRes.json.data;
    assert.ok(unverifiedWarning.toLowerCase().includes('unverified'));
    assert.equal(contactOptions.available, true);
    assert.ok(contactOptions.whatsappUrl?.startsWith('https://wa.me/923005556677'));
    assert.equal(contactOptions.telUrl, 'tel:+923005556677');

    // 7. Unauthorized contact-event attempt with wrong token is rejected
    const badContact = await reqJson(`/public/sightings/${sightingId}/contact-event`, {
      body: { sightingToken: 'KS-WRONGTOKEN', method: 'whatsapp' },
    });
    assert.equal(badContact.status, 403);
    assert.equal(badContact.json.error.code, 'UNAUTHORIZED_CONTACT');

    // 8. Valid WhatsApp & SIM call contact events succeed and record timestamps
    const waEvent = await reqJson(`/public/sightings/${sightingId}/contact-event`, {
      body: { sightingToken, method: 'whatsapp' },
    });
    assert.equal(waEvent.status, 200);
    assert.ok(waEvent.json.data.redirectUrl.startsWith('https://wa.me/923005556677'));

    const callEvent = await reqJson(`/public/sightings/${sightingId}/contact-event`, {
      body: { sightingToken, method: 'call' },
    });
    assert.equal(callEvent.status, 200);
    assert.equal(callEvent.json.data.redirectUrl, 'tel:+923005556677');

    // 9. Reporter switches to WhatsApp-only → call event blocked
    const waOnlyPatch = await reqJson(`/public/reports/${reportId}/contact-preferences`, {
      method: 'PATCH',
      body: {
        verificationToken,
        contactMethods: ['whatsapp'],
        directContactConsent: true,
      },
    });
    assert.equal(waOnlyPatch.status, 200);
    const blockedCall = await reqJson(`/public/sightings/${sightingId}/contact-event`, {
      body: { sightingToken, method: 'call' },
    });
    assert.equal(blockedCall.status, 403);
    assert.equal(blockedCall.json.error.code, 'CONTACT_NOT_PERMITTED');

    // 10. Reporter revokes consent → WhatsApp also blocked & logged denied
    const revokeRes = await reqJson(`/public/reports/${reportId}/contact-preferences`, {
      method: 'PATCH',
      body: { verificationToken, revoke: true },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.json.data.contactRevoked, true);

    const blockedWa = await reqJson(`/public/sightings/${sightingId}/contact-event`, {
      body: { sightingToken, method: 'whatsapp' },
    });
    assert.equal(blockedWa.status, 403);
    assert.equal(blockedWa.json.error.code, 'CONTACT_NOT_PERMITTED');

    // 11. Unauthorized PATCH with wrong verificationToken fails
    const badPatch = await reqJson(`/public/reports/${reportId}/contact-preferences`, {
      method: 'PATCH',
      body: { verificationToken: 'BAD-TOKEN', revoke: true },
    });
    assert.equal(badPatch.status, 403);

    // 12. Case sightings endpoint, evidence queue, timeline, and audit logs reflect events
    const caseSightings = await reqJson(`/cases/${caseId}/sightings`, { token: responderToken });
    assert.equal(caseSightings.status, 200);
    assert.equal(caseSightings.json.data.length, 1);
    assert.ok(caseSightings.json.data[0].whatsapp_initiated_at);
    assert.ok(caseSightings.json.data[0].call_initiated_at);

    const unauthSightings = await reqJson(`/cases/${caseId}/sightings`);
    assert.equal(unauthSightings.status, 401);

    const tl = await reqJson(`/cases/${caseId}/timeline`, { token: responderToken });
    const types = tl.json.data.map((e: any) => e.event_type);
    assert.ok(types.includes('sighting_submitted'));
    assert.ok(types.includes('contact_initiated'));
    assert.ok(types.includes('contact_consent_revoked'));

    const evRows = await reqJson(`/cases/${caseId}/evidence`, { token: responderToken });
    assert.ok(evRows.json.data.some((e: any) => e.source_label === 'Public Sighting Submission' && e.verification_status === 'unreviewed'));
  });
});

describe('Category Details & Private Field Isolation', () => {
  it('stores extra category details, masks owner lookup, strips private fields publicly, and exposes them to authorized staff', async () => {
    const responderToken = createSession(getDb(), 'u-responder').token;

    // 1. Vehicle with private chassis, engine, and FIR
    const vehRpt = await reqJson('/public/reports', {
      body: {
        category: 'missing_vehicle',
        categoryDetails: {
          vehicleType: 'Car',
          plateNumber: 'LEB-2026-77',
          makeModel: 'Toyota Corolla GLi',
          registrationCity: 'Lahore',
          modelYear: '2022',
          color: 'White',
          trackerOrInsuranceStatus: 'Tracker Active (GPS installed)',
          directionHeading: 'Heading north toward Ring Road',
          vehicleCondition: 'Alloy rims, dent on left fender',
          chassisNumber: 'NZE141-SECRET9988',
          engineNumber: '1NZ-ENGSECRET4455',
          firReference: 'FIR-SECRET-901/2026',
        },
        reporterName: 'Vehicle Owner',
        reporterContact: 'owner@test.local',
        relationship: 'Owner',
        personName: 'White Corolla GLi',
        approximateAge: '2022',
        lastKnownLocationText: 'Gulberg Main Boulevard',
        originalContent: 'Parked outside market and missing after 45 minutes.',
        consentAcknowledged: true,
      },
    });
    assert.equal(vehRpt.status, 201);
    const vehRef = vehRpt.json.data.publicReference;
    const vehTok = vehRpt.json.data.verificationToken;

    // Owner status lookup must mask private values
    const vehStatus = await reqJson('/public/reports/status', {
      body: { publicReference: vehRef, verificationToken: vehTok },
    });
    assert.equal(vehStatus.status, 200);
    const vehStatusRaw = JSON.stringify(vehStatus.json);
    assert.equal(vehStatusRaw.includes('SECRET9988'), false);
    assert.equal(vehStatusRaw.includes('ENGSECRET4455'), false);
    assert.equal(vehStatusRaw.includes('FIR-SECRET-901'), false);
    assert.ok(vehStatus.json.data.categoryDetails.chassisNumber?.startsWith('••••'));

    // Promote to case
    const vehCase = await reqJson('/cases', {
      token: responderToken,
      body: {
        reportId: vehRpt.json.data.reportId,
        personName: 'White Corolla GLi',
        description: 'Corolla missing from Gulberg.',
        lastKnownLocationText: 'Gulberg Main Boulevard',
      },
    });
    assert.equal(vehCase.status, 201);

    // Public directory MUST strip private fields and keep public-safe fields
    const pubList = await reqJson('/public/cases?category=missing_vehicle');
    assert.equal(pubList.status, 200);
    const pubVeh = pubList.json.data.find((c: any) => c.caseReference === vehCase.json.data.case_reference);
    assert.ok(pubVeh);
    assert.equal(pubVeh.categoryDetails.plateNumber, 'LEB-2026-77');
    assert.equal(pubVeh.categoryDetails.registrationCity, 'Lahore');
    assert.equal(pubVeh.categoryDetails.modelYear, '2022');
    assert.equal(pubVeh.categoryDetails.chassisNumber, undefined);
    assert.equal(pubVeh.categoryDetails.engineNumber, undefined);
    assert.equal(pubVeh.categoryDetails.firReference, undefined);

    // Authorized GET /cases/:id MUST receive full private details
    const staffVeh = await reqJson(`/cases/${vehCase.json.data.id}`, { token: responderToken });
    assert.equal(staffVeh.status, 200);
    assert.equal(staffVeh.json.data.category, 'missing_vehicle');
    assert.equal(staffVeh.json.data.category_details.chassisNumber, 'NZE141-SECRET9988');
    assert.equal(staffVeh.json.data.category_details.engineNumber, '1NZ-ENGSECRET4455');
    assert.equal(staffVeh.json.data.category_details.firReference, 'FIR-SECRET-901/2026');

    // 2. Belongings with private serial/IMEI
    const itemRpt = await reqJson('/public/reports', {
      body: {
        category: 'missing_belongings',
        categoryDetails: {
          itemType: 'Mobile Phone',
          brandModel: 'Samsung Galaxy A54',
          color: 'Black',
          estimatedValue: 'PKR 85,000',
          exactSpotLost: 'Left in rickshaw near Liberty Chowk',
          contentsSummary: 'Blue case with student card',
          proofOfOwnership: 'Yes — Original receipt / box available',
          rewardNote: 'Small reward offered',
          serialOrImei: '356938035643809',
        },
        reporterName: 'Item Owner',
        reporterContact: 'item@test.local',
        relationship: 'Owner',
        personName: 'Samsung A54 Black',
        lastKnownLocationText: 'Liberty Chowk',
        originalContent: 'Phone dropped in rickshaw while getting off.',
        consentAcknowledged: true,
      },
    });
    assert.equal(itemRpt.status, 201);
    const itemCase = await reqJson('/cases', {
      token: responderToken,
      body: {
        reportId: itemRpt.json.data.reportId,
        personName: 'Samsung A54 Black',
        description: 'Lost phone in rickshaw.',
        lastKnownLocationText: 'Liberty Chowk',
      },
    });
    assert.equal(itemCase.status, 201);

    const pubItems = await reqJson('/public/cases?category=missing_belongings');
    const pubItem = pubItems.json.data.find((c: any) => c.caseReference === itemCase.json.data.case_reference);
    assert.ok(pubItem);
    assert.equal(pubItem.categoryDetails.estimatedValue, 'PKR 85,000');
    assert.equal(pubItem.categoryDetails.exactSpotLost, 'Left in rickshaw near Liberty Chowk');
    assert.equal(pubItem.categoryDetails.serialOrImei, undefined);

    const staffItem = await reqJson(`/cases/${itemCase.json.data.id}`, { token: responderToken });
    assert.equal(staffItem.json.data.category_details.serialOrImei, '356938035643809');
  });
});

describe('Missing/Found Cross-Matching, Staff-Only GPS & Recovery Closure', () => {
  it('cross-matches Missing ↔ Found by exact plate, hides report GPS publicly, and closes safely via valid token', async () => {
    const responderToken = createSession(getDb(), 'u-responder').token;

    // 1. Submit a MISSING vehicle report with plate LHR-9988 & promote to case
    const missingVeh = await reqJson('/public/reports', {
      body: {
        category: 'missing_vehicle',
        reportType: 'missing',
        categoryDetails: {
          vehicleType: 'Motorcycle',
          plateNumber: 'LHR-9988',
          makeModel: 'Honda CD-70',
          color: 'Red',
          registrationCity: 'Lahore',
        },
        reporterName: 'Bike Owner',
        reporterContact: 'bike@test.local',
        relationship: 'Owner',
        personName: 'Red Honda CD-70',
        lastKnownLocationText: 'Model Town Lahore',
        originalContent: 'Red Honda CD-70 parked near gate and disappeared.',
        consentAcknowledged: true,
      },
    });
    assert.equal(missingVeh.status, 201);
    assert.equal(missingVeh.json.data.reportType, 'missing');

    const missingCase = await reqJson('/cases', {
      token: responderToken,
      body: {
        reportId: missingVeh.json.data.reportId,
        personName: 'Red Honda CD-70',
        description: 'Red Honda CD-70 missing from Model Town.',
        lastKnownLocationText: 'Model Town Lahore',
      },
    });
    assert.equal(missingCase.status, 201);

    // 2. Duplicate check from a FOUND vehicle with exact same plate LHR-9988
    const dupCheck = await reqJson('/public/reports/check-duplicates', {
      body: {
        category: 'missing_vehicle',
        reportType: 'found',
        categoryDetails: {
          plateNumber: 'lhr9988',
          makeModel: 'Honda CD-70',
          color: 'Red',
          registrationCity: 'Lahore',
        },
        locationText: 'Gulberg Lahore',
        description: 'Found parked red bike.',
      },
    });
    assert.equal(dupCheck.status, 200);
    assert.equal(dupCheck.json.data.hasPossibleMatch, true);
    const match = dupCheck.json.data.matches.find((m: any) => m.reference === missingCase.json.data.case_reference);
    assert.ok(match, 'Expected exact plate match against missing case');
    assert.equal(match.reportType, 'missing');
    assert.ok(
      match.reasons.some((r: string) => /plate/i.test(r)),
      `Expected plate match reason, got: ${JSON.stringify(match.reasons)}`,
    );
    assert.ok(
      match.reasons.some((r: string) => /found|missing/i.test(r)),
      `Expected Missing↔Found reason, got: ${JSON.stringify(match.reasons)}`,
    );

    // 3. Submit FOUND report with GPS coordinates (must stay staff-only!)
    const foundRpt = await reqJson('/public/reports', {
      body: {
        category: 'missing_vehicle',
        reportType: 'found',
        categoryDetails: {
          vehicleType: 'Motorcycle',
          plateNumber: 'LHR-9988',
          makeModel: 'Honda CD-70',
          color: 'Red',
          registrationCity: 'Lahore',
        },
        latitude: 31.5204,
        longitude: 74.3587,
        reporterName: 'Good Samaritan',
        reporterContact: 'finder@test.local',
        relationship: 'Witness / Finder',
        personName: 'Found Red Honda CD-70',
        lastKnownLocationText: 'Gulberg Lahore',
        originalContent: 'Found parked unattended outside pharmacy.',
        consentAcknowledged: true,
      },
    });
    assert.equal(foundRpt.status, 201);
    assert.equal(foundRpt.json.data.reportType, 'found');
    assert.equal(foundRpt.json.data.hasCoordinates, true);
    assert.equal(foundRpt.json.data.crossMatchFound, true);
    assert.ok(foundRpt.json.data.autoMatchCount >= 1);

    // Staff GET /reports includes latitude/longitude and report_type='found'
    const staffReports = await reqJson('/reports', { token: responderToken });
    assert.equal(staffReports.status, 200);
    const staffFound = staffReports.json.data.find((r: any) => r.id === foundRpt.json.data.reportId);
    assert.ok(staffFound);
    assert.equal(staffFound.report_type, 'found');
    assert.ok(Math.abs(staffFound.latitude - 31.5204) < 0.001);
    assert.ok(Math.abs(staffFound.longitude - 74.3587) < 0.001);

    // Promote found report -> verify public /public/cases?reportType=found hides GPS coords
    const foundCase = await reqJson('/cases', {
      token: responderToken,
      body: {
        reportId: foundRpt.json.data.reportId,
        personName: 'Found Red Honda CD-70',
        description: 'Found parked unattended outside pharmacy.',
        lastKnownLocationText: 'Gulberg Lahore',
      },
    });
    assert.equal(foundCase.status, 201);

    const pubFoundRes = await reqJson('/public/cases?reportType=found');
    assert.equal(pubFoundRes.status, 200);
    const pubFound = pubFoundRes.json.data.find((c: any) => c.caseReference === foundCase.json.data.case_reference);
    assert.ok(pubFound);
    assert.equal(pubFound.reportType, 'found');
    assert.equal(pubFound.latitude, undefined);
    assert.equal(pubFound.longitude, undefined);
    assert.equal(JSON.stringify(pubFound).includes('31.5204'), false);
    assert.equal(JSON.stringify(pubFound).includes('74.3587'), false);

    // 4. Mark recovered: invalid token -> 403, valid token -> closes report & resolves linked case
    const badRecover = await reqJson(`/public/reports/${missingVeh.json.data.reportId}/mark-recovered`, {
      body: { verificationToken: 'KT-WRONGTOKEN' },
    });
    assert.equal(badRecover.status, 403);

    const goodRecover = await reqJson(`/public/reports/${missingVeh.json.data.reportId}/mark-recovered`, {
      body: {
        verificationToken: missingVeh.json.data.verificationToken,
        recoveryNote: 'Alhamdulillah motorcycle recovered safely.',
      },
    });
    assert.equal(goodRecover.status, 200);
    assert.equal(goodRecover.json.data.status, 'closed');
    assert.equal(goodRecover.json.data.linkedCaseStatus, 'resolved');

    // Public directory MUST immediately hide the recovered case
    const pubAfterRecover = await reqJson('/public/cases?category=missing_vehicle');
    assert.equal(pubAfterRecover.status, 200);
    assert.equal(
      pubAfterRecover.json.data.some((c: any) => c.caseReference === missingCase.json.data.case_reference),
      false,
    );
  });
});

describe('Case Closure, Reopen Lifecycle & Public Awareness Announcements', () => {
  it('enforces supervisor RBAC for close/reopen, updates reporter status, and runs announcement redaction + approval + publish record', async () => {
    const prevDb = getDb();
    const db = getDb(':memory:');
    setDbForTest(db);
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use(attachRequestId);
    app.use('/api/v1', createApiRouter());
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    const url = `http://127.0.0.1:${addr.port}`;
    try {
      const api = async (path: string, opts: { method?: string; token?: string; body?: unknown } = {}) => {
        const res = await fetch(`${url}/api/v1${path}`, {
          method: opts.method || (opts.body ? 'POST' : 'GET'),
          headers: {
            'Content-Type': 'application/json',
            ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
          },
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
        return { status: res.status, json: (await res.json()) as any };
      };

      // Bootstrap admin + create responder
      const adminReg = await api('/auth/register', {
        body: { fullName: 'Lead Admin', email: 'admin.lifecycle@khoj.test', password: 'StrongPassword#123' },
      });
      assert.equal(adminReg.status, 201);
      const adminToken = adminReg.json.data.token as string;

      const respReg = await api('/auth/register', {
        body: { fullName: 'Field Responder', email: 'resp.lifecycle@khoj.test', password: 'StrongPassword#123' },
      });
      const respId = respReg.json.data.user.id as string;
      const respToken = respReg.json.data.token as string;
      await api(`/admin/users/${respId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { role: 'responder' },
      });

      // Official social channels endpoint exposes all 3 verified URLs
      const channelsRes = await api('/social/channels');
      assert.equal(channelsRes.status, 200);
      assert.equal(channelsRes.json.data.channels.length, 3);
      assert.ok(channelsRes.json.data.channels.some((c: any) => c.url.includes('0029Vb8zaRXBPzjcmXMjUZ1e')));
      assert.ok(channelsRes.json.data.channels.some((c: any) => c.url.includes('khojofficials')));
      assert.ok(channelsRes.json.data.channels.some((c: any) => c.url.includes('1AHosKuiXV')));

      // Submit report containing private phone/email/CNIC inside description
      const reportRes = await api('/public/reports', {
        body: {
          reporterName: 'Synthetic Family',
          reporterContact: 'family@example.test',
          relationship: 'Parent',
          personName: 'Bilal Test',
          approximateAge: '22',
          lastKnownLocationText: 'Liberty Market, Lahore',
          originalContent: 'Last seen near gate 2. Contact +92 300 1234567 or bilal@example.com CNIC 35202-1234567-1.',
          consentAcknowledged: true,
        },
      });
      assert.equal(reportRes.status, 201);

      const caseRes = await api('/cases', {
        token: respToken,
        body: {
          reportId: reportRes.json.data.reportId,
          personName: 'Bilal Test',
          approximateAge: '22',
          description: 'Last seen near gate 2. Contact +92 300 1234567 or bilal@example.com CNIC 35202-1234567-1.',
          lastKnownLocationText: 'Liberty Market, Lahore',
        },
      });
      assert.equal(caseRes.status, 201);
      const caseId = caseRes.json.data.id as string;

      // Draft announcement -> strips phone, email, and CNIC
      const draftRes = await api(`/cases/${caseId}/announcements/draft`, {
        token: respToken,
        body: { channel: 'whatsapp_channel', consentVerified: true },
      });
      assert.equal(draftRes.status, 201);
      assert.equal(draftRes.json.data.status, 'pending_approval');
      assert.equal(draftRes.json.data.body_text.includes('300 1234567'), false);
      assert.equal(draftRes.json.data.body_text.includes('bilal@example.com'), false);
      assert.equal(draftRes.json.data.body_text.includes('35202-1234567-1'), false);

      // Responder cannot approve announcement
      const deniedApprove = await api(`/announcements/${draftRes.json.data.id}/review`, {
        token: respToken,
        body: { decision: 'approved' },
      });
      assert.equal(deniedApprove.status, 403);

      // Supervisor/Admin approves -> honest manual_ready status
      const approveRes = await api(`/announcements/${draftRes.json.data.id}/review`, {
        token: adminToken,
        body: { decision: 'approved' },
      });
      assert.equal(approveRes.status, 200);
      assert.equal(approveRes.json.data.status, 'manual_ready');

      // Record published with safe URL; block javascript: URL
      const badUrl = await api(`/announcements/${draftRes.json.data.id}/mark-published`, {
        token: adminToken,
        body: { externalPostUrl: 'javascript:alert(1)' },
      });
      assert.equal(badUrl.status, 400);

      const pubRes = await api(`/announcements/${draftRes.json.data.id}/mark-published`, {
        token: adminToken,
        body: { externalPostUrl: 'https://whatsapp.com/channel/0029Vb8zaRXBPzjcmXMjUZ1e' },
      });
      assert.equal(pubRes.status, 200);
      assert.equal(pubRes.json.data.status, 'published');

      // Responder cannot resolve/close case directly
      const deniedClose = await api(`/cases/${caseId}/close`, {
        token: respToken,
        body: { outcome: 'closed', closureReason: 'Unauthorized close attempt' },
      });
      assert.equal(deniedClose.status, 403);

      // Admin resolves then formally closes
      const resolveRes = await api(`/cases/${caseId}/close`, {
        token: adminToken,
        body: {
          outcome: 'resolved',
          closureReason: 'Verified safe return with family confirmation.',
          verificationSummary: 'Confirmed via hospital desk log.',
        },
      });
      assert.equal(resolveRes.status, 200);
      assert.equal(resolveRes.json.data.status, 'resolved');

      const closeRes = await api(`/cases/${caseId}/close`, {
        token: adminToken,
        body: {
          outcome: 'closed',
          closureReason: 'Final administrative closure completed.',
        },
      });
      assert.equal(closeRes.status, 200);
      assert.equal(closeRes.json.data.status, 'closed');

      // Reporter lookup shows updated status note without private staff fields
      const lookup = await api('/public/reports/status', {
        body: {
          publicReference: reportRes.json.data.publicReference,
          verificationToken: reportRes.json.data.verificationToken,
        },
      });
      assert.equal(lookup.status, 200);
      assert.equal(lookup.json.data.status, 'closed');

      // Responder cannot reopen; Admin can reopen with reason
      const deniedReopen = await api(`/cases/${caseId}/reopen`, {
        token: respToken,
        body: { reopenReason: 'Unauthorized reopen' },
      });
      assert.equal(deniedReopen.status, 403);

      const reopenRes = await api(`/cases/${caseId}/reopen`, {
        token: adminToken,
        body: { reopenReason: 'New follow-up verification requested.' },
      });
      assert.equal(reopenRes.status, 200);
      assert.equal(reopenRes.json.data.status, 'active');
    } finally {
      server.close();
      db.close();
      setDbForTest(prevDb);
    }
  });
});

