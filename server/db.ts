import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG } from './config.ts';

let dbInstance: DatabaseSync | null = null;

export function getDb(overridePath?: string): DatabaseSync {
  if (dbInstance && !overridePath) return dbInstance;

  const targetPath = overridePath
    ? overridePath === ':memory:'
      ? ':memory:'
      : path.resolve(overridePath)
    : CONFIG.databasePath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  runMigrations(db);

  if (!overridePath) {
    dbInstance = db;
  }
  return db;
}

export function setDbForTest(db: DatabaseSync | null): void {
  dbInstance = db;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial_khoj_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('public_user','responder','supervisor','admin','partner_user')),
        account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active','suspended','invited')),
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        organization_type TEXT NOT NULL CHECK (organization_type IN ('hospital','shelter','transit','ngo','other')),
        city TEXT NOT NULL DEFAULT '',
        contact_email TEXT NOT NULL,
        contact_phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected','more_information_requested','suspended')),
        verification_notes TEXT NOT NULL DEFAULT '',
        reviewed_by TEXT REFERENCES profiles(id),
        reviewed_at TEXT,
        is_synthetic INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS organization_members (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        membership_role TEXT NOT NULL DEFAULT 'member' CHECK (membership_role IN ('member','lead')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_org_member_active
        ON organization_members(organization_id, user_id) WHERE status = 'active';

      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        public_reference TEXT NOT NULL UNIQUE,
        public_token_hash TEXT NOT NULL,
        submitted_by TEXT REFERENCES profiles(id),
        reporter_name TEXT NOT NULL,
        reporter_contact TEXT NOT NULL,
        relationship TEXT NOT NULL,
        person_name TEXT,
        approximate_age TEXT,
        last_known_location_text TEXT,
        last_known_at TEXT,
        original_content TEXT NOT NULL,
        unknowns_json TEXT NOT NULL DEFAULT '[]',
        structured_content_json TEXT,
        status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','under_review','additional_information_requested','closed')),
        public_status_note TEXT NOT NULL DEFAULT 'Report received and queued for authorized review.',
        consent_acknowledged INTEGER NOT NULL DEFAULT 1,
        is_synthetic INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY,
        case_reference TEXT NOT NULL UNIQUE,
        report_id TEXT REFERENCES reports(id),
        person_name TEXT,
        approximate_age TEXT,
        description TEXT NOT NULL,
        last_known_location_text TEXT,
        location_label TEXT NOT NULL DEFAULT 'reported' CHECK (location_label IN ('reported','approximate','verified','unknown')),
        latitude REAL,
        longitude REAL,
        last_known_at TEXT,
        unknowns_json TEXT NOT NULL DEFAULT '[]',
        public_updates_json TEXT NOT NULL DEFAULT '[]',
        uncertainty_level TEXT NOT NULL DEFAULT 'high' CHECK (uncertainty_level IN ('low','moderate','high')),
        status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','under_review','active','awaiting_information','resolved','closed')),
        assigned_responder_id TEXT REFERENCES profiles(id),
        created_by TEXT REFERENCES profiles(id),
        version INTEGER NOT NULL DEFAULT 1,
        is_synthetic INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status);
      CREATE INDEX IF NOT EXISTS idx_cases_responder ON cases(assigned_responder_id);

      CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL CHECK (source_type IN ('family_report','witness_statement','hospital_log','transit_receipt','shelter_check','partner_referral','follow_up')),
        source_label TEXT NOT NULL,
        source_user_id TEXT REFERENCES profiles(id),
        source_organization_id TEXT REFERENCES organizations(id),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        observation_at TEXT,
        submitted_at TEXT NOT NULL,
        reliability_note TEXT NOT NULL DEFAULT 'Unassessed',
        verification_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK (verification_status IN ('unreviewed','unverified','under_verification','verified','contradicted','rejected')),
        location_label TEXT NOT NULL DEFAULT 'reported' CHECK (location_label IN ('reported','approximate','verified','unknown')),
        latitude REAL,
        longitude REAL,
        uncertainty_radius_m INTEGER,
        reviewed_by TEXT REFERENCES profiles(id),
        reviewed_at TEXT,
        review_notes TEXT,
        is_synthetic INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_evidence_case ON evidence(case_id);

      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        case_id TEXT REFERENCES cases(id) ON DELETE CASCADE,
        evidence_id TEXT REFERENCES evidence(id) ON DELETE SET NULL,
        report_id TEXT REFERENCES reports(id) ON DELETE SET NULL,
        referral_id TEXT,
        storage_path TEXT NOT NULL,
        original_filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        uploaded_by TEXT REFERENCES profiles(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS referrals (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id),
        submitted_by TEXT NOT NULL REFERENCES profiles(id),
        case_id TEXT REFERENCES cases(id) ON DELETE SET NULL,
        related_case_reference TEXT,
        direction TEXT NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound','outbound')),
        category TEXT NOT NULL,
        department TEXT NOT NULL DEFAULT '',
        authorized_contact TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        relevance_explanation TEXT NOT NULL DEFAULT '',
        observation_at TEXT,
        institution_location TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','under_review','more_information_requested','accepted_for_verification','rejected','closed')),
        approved_status_note TEXT NOT NULL DEFAULT 'Submitted for authorized responder review.',
        reviewed_by TEXT REFERENCES profiles(id),
        reviewed_at TEXT,
        review_notes TEXT,
        is_synthetic INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_referrals_org ON referrals(organization_id);
      CREATE INDEX IF NOT EXISTS idx_referrals_case ON referrals(case_id);

      CREATE TABLE IF NOT EXISTS verification_tasks (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
        priority_reason TEXT NOT NULL,
        supporting_evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        required_role TEXT NOT NULL DEFAULT 'responder',
        approval_level TEXT NOT NULL DEFAULT 'none' CHECK (approval_level IN ('none','supervisor','two_person')),
        completion_criteria TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','pending_approval','approved','assigned','in_progress','completed','rejected','cancelled','blocked')),
        assigned_to TEXT REFERENCES profiles(id),
        created_by TEXT REFERENCES profiles(id),
        source_agent_run_id TEXT,
        completion_notes TEXT,
        completed_by TEXT REFERENCES profiles(id),
        completed_at TEXT,
        is_synthetic INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_case ON verification_tasks(case_id);

      CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        case_id TEXT REFERENCES cases(id) ON DELETE CASCADE,
        resource_type TEXT NOT NULL CHECK (resource_type IN ('task','case_action','public_advisory','referral_share','case_closure','evidence_escalation')),
        resource_id TEXT NOT NULL,
        requested_action TEXT NOT NULL,
        reason TEXT NOT NULL,
        evidence_references_json TEXT NOT NULL DEFAULT '[]',
        sensitivity_level TEXT NOT NULL DEFAULT 'high' CHECK (sensitivity_level IN ('moderate','high','critical')),
        required_approvals INTEGER NOT NULL DEFAULT 2 CHECK (required_approvals IN (1, 2)),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','changes_requested','expired','cancelled')),
        version INTEGER NOT NULL DEFAULT 1,
        requested_by TEXT NOT NULL REFERENCES profiles(id),
        is_synthetic INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_approvals_status ON approval_requests(status);

      CREATE TABLE IF NOT EXISTS approval_decisions (
        id TEXT PRIMARY KEY,
        approval_request_id TEXT NOT NULL REFERENCES approval_requests(id) ON DELETE CASCADE,
        approver_id TEXT NOT NULL REFERENCES profiles(id),
        decision TEXT NOT NULL CHECK (decision IN ('approved','rejected','changes_requested')),
        reason TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        UNIQUE(approval_request_id, approver_id)
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        trigger_type TEXT NOT NULL CHECK (trigger_type IN ('new_report','new_evidence','new_referral','task_outcome','manual_reassessment','retry')),
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        fallback_used INTEGER NOT NULL DEFAULT 0,
        fallback_reason TEXT,
        workflow_status TEXT NOT NULL CHECK (workflow_status IN ('queued','running','succeeded','failed','cancelled','needs_review')),
        started_by TEXT NOT NULL REFERENCES profiles(id),
        started_at TEXT NOT NULL,
        completed_at TEXT,
        duration_ms INTEGER,
        error_code TEXT,
        error_summary TEXT,
        result_summary TEXT,
        is_synthetic INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_agent_runs_case ON agent_runs(case_id);

      CREATE TABLE IF NOT EXISTS agent_assessments (
        id TEXT PRIMARY KEY,
        agent_run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        agent_name TEXT NOT NULL CHECK (agent_name IN ('intake_agent','evidence_agent','planning_agent')),
        schema_version TEXT NOT NULL DEFAULT '2.0',
        result_json TEXT NOT NULL,
        human_review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (human_review_status IN ('pending_review','accepted','edited','rejected')),
        reviewed_by TEXT REFERENCES profiles(id),
        reviewed_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_assessments_run ON agent_assessments(agent_run_id);

      CREATE TABLE IF NOT EXISTS case_events (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        actor_id TEXT REFERENCES profiles(id),
        actor_label TEXT NOT NULL,
        event_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        related_resource_type TEXT,
        related_resource_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_case_events_case ON case_events(case_id);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor_id TEXT REFERENCES profiles(id),
        actor_label TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        outcome TEXT NOT NULL DEFAULT 'allowed' CHECK (outcome IN ('allowed','denied','updated','failed')),
        request_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        recipient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        resource_type TEXT,
        resource_id TEXT,
        read_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id);
    `,
  },
  {
    version: 2,
    name: 'expand_agent_assessments_constraints',
    sql: `
      CREATE TABLE agent_assessments_v2 (
        id TEXT PRIMARY KEY,
        agent_run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        agent_name TEXT NOT NULL CHECK (agent_name IN ('intake_agent','evidence_agent','planning_agent','consensus_agent','attachment_agent')),
        schema_version TEXT NOT NULL DEFAULT '2.1',
        result_json TEXT NOT NULL,
        human_review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (human_review_status IN ('pending_review','accepted','edited','needs_revision','rejected')),
        reviewed_by TEXT REFERENCES profiles(id),
        reviewed_at TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO agent_assessments_v2 (id, agent_run_id, case_id, agent_name, schema_version, result_json, human_review_status, reviewed_by, reviewed_at, created_at)
        SELECT id, agent_run_id, case_id, agent_name, schema_version, result_json, human_review_status, reviewed_by, reviewed_at, created_at FROM agent_assessments;
      DROP TABLE agent_assessments;
      ALTER TABLE agent_assessments_v2 RENAME TO agent_assessments;
      CREATE INDEX IF NOT EXISTS idx_agent_assessments_run ON agent_assessments(agent_run_id);
    `,
  },
  {
    version: 3,
    name: 'instant_reporter_contact_and_sightings',
    sql: `
      ALTER TABLE reports ADD COLUMN contact_phone TEXT;
      ALTER TABLE reports ADD COLUMN contact_methods_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE reports ADD COLUMN direct_contact_consent INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE reports ADD COLUMN contact_consent_at TEXT;
      ALTER TABLE reports ADD COLUMN contact_revoked_at TEXT;

      CREATE TABLE IF NOT EXISTS sightings (
        id TEXT PRIMARY KEY,
        case_id TEXT REFERENCES cases(id) ON DELETE SET NULL,
        report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        finder_name TEXT,
        finder_contact TEXT,
        location_text TEXT NOT NULL,
        sighting_time_text TEXT,
        description TEXT NOT NULL,
        verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','under_review','verified','dismissed')),
        contact_token_hash TEXT NOT NULL,
        whatsapp_initiated_at TEXT,
        call_initiated_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sightings_case ON sightings(case_id);
      CREATE INDEX IF NOT EXISTS idx_sightings_report ON sightings(report_id);
    `,
  },
  {
    version: 4,
    name: 'sighting_coords_and_review_fields',
    sql: `
      ALTER TABLE sightings ADD COLUMN latitude REAL;
      ALTER TABLE sightings ADD COLUMN longitude REAL;
      ALTER TABLE sightings ADD COLUMN review_notes TEXT;
      ALTER TABLE sightings ADD COLUMN reviewed_by TEXT REFERENCES profiles(id);
      ALTER TABLE sightings ADD COLUMN reviewed_at TEXT;
    `,
  },
  {
    version: 5,
    name: 'emergency_centers_and_sla_reminders',
    sql: `
      CREATE TABLE IF NOT EXISTS emergency_centers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_ur TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL CHECK (category IN ('police','rescue','hospital','welfare','child_protection','ngo','shelter','transit')),
        city TEXT NOT NULL,
        phone TEXT NOT NULL,
        whatsapp TEXT,
        address TEXT NOT NULL DEFAULT '',
        hours TEXT NOT NULL DEFAULT '24/7',
        verified INTEGER NOT NULL DEFAULT 1,
        latitude REAL,
        longitude REAL,
        created_by TEXT REFERENCES profiles(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sla_reminders (
        id TEXT PRIMARY KEY,
        resource_type TEXT NOT NULL CHECK (resource_type IN ('case','report')),
        resource_id TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('warning','overdue')),
        message TEXT NOT NULL,
        sent_by TEXT REFERENCES profiles(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sla_resource ON sla_reminders(resource_type, resource_id);
    `,
  },
  {
    version: 6,
    name: 'subject_photos_and_public_consent',
    sql: `
      ALTER TABLE reports ADD COLUMN photo_path TEXT;
      ALTER TABLE reports ADD COLUMN photo_mime_type TEXT;
      ALTER TABLE reports ADD COLUMN photo_public_consent INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE cases ADD COLUMN photo_path TEXT;
      ALTER TABLE cases ADD COLUMN photo_mime_type TEXT;
      ALTER TABLE cases ADD COLUMN photo_public_consent INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    version: 7,
    name: 'sighting_photos',
    sql: `
      ALTER TABLE sightings ADD COLUMN photo_path TEXT;
      ALTER TABLE sightings ADD COLUMN photo_mime_type TEXT;
    `,
  },
  {
    version: 8,
    name: 'community_playbook_zones_alerts',
    sql: `
      CREATE TABLE IF NOT EXISTS case_playbook_items (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        phase TEXT NOT NULL CHECK (phase IN ('hour_1','hour_6','hour_24')),
        title TEXT NOT NULL,
        guidance TEXT NOT NULL DEFAULT '',
        completed_at TEXT,
        completed_by TEXT REFERENCES profiles(id),
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_playbook_case ON case_playbook_items(case_id);

      CREATE TABLE IF NOT EXISTS search_zones (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        area_description TEXT NOT NULL DEFAULT '',
        assigned_team TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','searched','needs_follow_up')),
        notes TEXT NOT NULL DEFAULT '',
        updated_by TEXT REFERENCES profiles(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_zones_case ON search_zones(case_id);

      CREATE TABLE IF NOT EXISTS volunteers (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        city TEXT NOT NULL,
        area TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL,
        skills TEXT NOT NULL DEFAULT '',
        availability TEXT NOT NULL DEFAULT 'flexible',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','inactive')),
        verified_by TEXT REFERENCES profiles(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_volunteers_city_status ON volunteers(city, status);

      CREATE TABLE IF NOT EXISTS alert_subscriptions (
        id TEXT PRIMARY KEY,
        contact_channel TEXT NOT NULL CHECK (contact_channel IN ('email','sms','whatsapp','push')),
        contact_value TEXT NOT NULL,
        city TEXT NOT NULL,
        consent_given INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_alert_subs_city ON alert_subscriptions(city);
    `,
  },
  {
    version: 9,
    name: 'case_and_report_categories',
    sql: `
      ALTER TABLE reports ADD COLUMN category TEXT NOT NULL DEFAULT 'missing_person';
      ALTER TABLE reports ADD COLUMN category_details_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE cases ADD COLUMN category TEXT NOT NULL DEFAULT 'missing_person';
      ALTER TABLE cases ADD COLUMN category_details_json TEXT NOT NULL DEFAULT '{}';
      CREATE INDEX IF NOT EXISTS idx_reports_category ON reports(category);
      CREATE INDEX IF NOT EXISTS idx_cases_category ON cases(category);
    `,
  },
  {
    version: 10,
    name: 'report_type_and_report_coords',
    sql: `
      ALTER TABLE reports ADD COLUMN report_type TEXT NOT NULL DEFAULT 'missing';
      ALTER TABLE reports ADD COLUMN latitude REAL;
      ALTER TABLE reports ADD COLUMN longitude REAL;
      ALTER TABLE cases ADD COLUMN report_type TEXT NOT NULL DEFAULT 'missing';
      CREATE INDEX IF NOT EXISTS idx_reports_type ON reports(report_type);
      CREATE INDEX IF NOT EXISTS idx_cases_type ON cases(report_type);
    `,
  },
  {
    version: 11,
    name: 'report_extra_photos',
    sql: `
      CREATE TABLE IF NOT EXISTS report_photos (
        id TEXT PRIMARY KEY,
        report_id TEXT NOT NULL,
        case_id TEXT,
        storage_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        angle_label TEXT NOT NULL DEFAULT 'Additional angle',
        sort_order INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_report_photos_report ON report_photos(report_id);
      CREATE INDEX IF NOT EXISTS idx_report_photos_case ON report_photos(case_id);
    `,
  },
  {
    version: 12,
    name: 'case_closure_reopen_and_social_announcements',
    sql: `
      ALTER TABLE cases ADD COLUMN closure_reason TEXT;
      ALTER TABLE cases ADD COLUMN verification_summary TEXT;
      ALTER TABLE cases ADD COLUMN resolved_at TEXT;
      ALTER TABLE cases ADD COLUMN closed_at TEXT;
      ALTER TABLE cases ADD COLUMN closed_by TEXT REFERENCES profiles(id);
      ALTER TABLE cases ADD COLUMN reopened_at TEXT;
      ALTER TABLE cases ADD COLUMN reopened_by TEXT REFERENCES profiles(id);
      ALTER TABLE cases ADD COLUMN reopen_reason TEXT;

      CREATE TABLE IF NOT EXISTS social_announcements (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
        case_reference TEXT NOT NULL,
        channel TEXT NOT NULL CHECK (channel IN ('whatsapp_channel','instagram','facebook')),
        template_type TEXT NOT NULL DEFAULT 'missing_person',
        headline TEXT NOT NULL,
        body_text TEXT NOT NULL,
        privacy_checks_json TEXT NOT NULL DEFAULT '[]',
        consent_verified INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('draft','pending_approval','approved','manual_ready','published','rejected','failed')),
        created_by TEXT NOT NULL REFERENCES profiles(id),
        approved_by TEXT REFERENCES profiles(id),
        approved_at TEXT,
        published_at TEXT,
        external_post_url TEXT,
        review_notes TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_social_ann_case ON social_announcements(case_id);
      CREATE INDEX IF NOT EXISTS idx_social_ann_status ON social_announcements(status);
    `,
  },
];

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map(
      (r) => r.version,
    ),
  );

  for (const m of MIGRATIONS) {
    if (!applied.has(m.version)) {
      withTransaction(db, () => {
        db.exec(m.sql);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          m.version,
          m.name,
          new Date().toISOString(),
        );
      });
    }
  }
}
