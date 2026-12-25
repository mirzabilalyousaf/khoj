/**
 * Explicit opt-in CLI script to populate clearly tagged synthetic demo records
 * (is_synthetic = 1) for hackathon evaluation on a fresh database.
 *
 * Usage:
 *   npx tsx scripts/seed-demo.ts --confirm-demo
 *
 * NEVER imported or auto-run by server.ts or production startup.
 */
import crypto from 'crypto';
import { getDb, withTransaction } from '../server/db.ts';

if (!process.argv.includes('--confirm-demo')) {
  console.error(
    'Refusing to seed demo data without --confirm-demo.\n' +
      'Usage: npx tsx scripts/seed-demo.ts --confirm-demo',
  );
  process.exit(1);
}

const now = new Date().toISOString();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

const db = getDb();

withTransaction(db, () => {
  // 1. Demo reports (synthetic)
  const insertReport = db.prepare(`
    INSERT OR IGNORE INTO reports (
      id, public_reference, public_token_hash, reporter_name, reporter_contact,
      relationship, person_name, approximate_age, last_known_location_text,
      last_known_at, original_content, unknowns_json, status,
      public_status_note, consent_acknowledged, is_synthetic, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
  `);

  insertReport.run(
    'demo-rep-1',
    'KHOJ-DEMO-101',
    hashToken('DEMO-TOKEN-101'),
    'Synthetic Demo Family A',
    'demo-family-a@example.invalid',
    'Parent',
    'Demo Child A (Synthetic)',
    '9',
    'Gulberg III, Lahore',
    hoursAgo(4),
    '[SYNTHETIC DEMO] Last seen wearing a blue school shirt near a bus stop in Gulberg III. Family requested verification.',
    JSON.stringify(['Exact bus route', 'Secondary witness contact']),
    'under_review',
    'Synthetic demo record queued for responder verification.',
    hoursAgo(3),
    now,
  );

  insertReport.run(
    'demo-rep-2',
    'KHOJ-DEMO-102',
    hashToken('DEMO-TOKEN-102'),
    'Synthetic Demo Family B',
    'demo-family-b@example.invalid',
    'Sibling',
    'Demo Elder B (Synthetic)',
    '68',
    'Gulshan-e-Iqbal Block 7, Karachi',
    hoursAgo(9),
    '[SYNTHETIC DEMO] Elderly resident with memory difficulty walked toward the corner pharmacy.',
    JSON.stringify(['Carrying phone or not', 'Exact time of departure']),
    'received',
    'Synthetic demo record awaiting initial intake review.',
    hoursAgo(8),
    now,
  );

  // 2. Demo cases (synthetic)
  const insertCase = db.prepare(`
    INSERT OR IGNORE INTO cases (
      id, case_reference, report_id, person_name, approximate_age,
      description, last_known_location_text, location_label, latitude, longitude,
      last_known_at, unknowns_json, public_updates_json, uncertainty_level,
      status, version, is_synthetic, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
  `);

  insertCase.run(
    'demo-case-1',
    'CASE-DEMO-101',
    'demo-rep-1',
    'Demo Child A (Synthetic)',
    '9',
    '[SYNTHETIC DEMO] Missing child report for hackathon workflow evaluation. Minor identity safeguards remain active.',
    'Gulberg III, Lahore',
    'approximate',
    31.5102,
    74.3441,
    hoursAgo(4),
    JSON.stringify(['Exact bus route', 'CCTV availability']),
    JSON.stringify([
      { timestamp: hoursAgo(2), message: '[DEMO] Case opened for responder review.' },
    ]),
    'moderate',
    'active',
    hoursAgo(3),
    now,
  );

  insertCase.run(
    'demo-case-2',
    'CASE-DEMO-102',
    'demo-rep-2',
    'Demo Elder B (Synthetic)',
    '68',
    '[SYNTHETIC DEMO] Elderly missing person case demonstrating Golden Hour checklist and partner coordination.',
    'Gulshan-e-Iqbal Block 7, Karachi',
    'reported',
    24.918,
    67.0971,
    hoursAgo(9),
    JSON.stringify(['Hospital intake status']),
    JSON.stringify([
      { timestamp: hoursAgo(7), message: '[DEMO] Awaiting hospital check response.' },
    ]),
    'high',
    'under_review',
    hoursAgo(8),
    now,
  );

  // 3. Demo volunteers (synthetic, note schema has no is_synthetic column on volunteers — clearly labeled names)
  const insertVolunteer = db.prepare(`
    INSERT OR IGNORE INTO volunteers (
      id, full_name, city, area, phone, skills, availability, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertVolunteer.run(
    'demo-vol-1',
    '[DEMO] Ayesha Khan (Synthetic)',
    'Lahore',
    'Gulberg / Model Town',
    '03000000001',
    'First aid, Urdu/Punjabi outreach',
    'weekends',
    'pending',
    hoursAgo(5),
    now,
  );

  insertVolunteer.run(
    'demo-vol-2',
    '[DEMO] Bilal Ahmed (Synthetic)',
    'Karachi',
    'Gulshan-e-Iqbal',
    '03000000002',
    'Field coordination, motorbike',
    'evenings',
    'verified',
    hoursAgo(12),
    now,
  );

  // 4. Demo city alert subscriptions (synthetic)
  const insertAlertSub = db.prepare(`
    INSERT OR IGNORE INTO alert_subscriptions (
      id, contact_channel, contact_value, city, consent_given, created_at
    ) VALUES (?, ?, ?, ?, 1, ?)
  `);

  insertAlertSub.run('demo-sub-1', 'whatsapp', '03000000101', 'Lahore', hoursAgo(10));
  insertAlertSub.run('demo-sub-2', 'sms', '03000000102', 'Lahore', hoursAgo(6));
  insertAlertSub.run('demo-sub-3', 'email', 'demo-alerts-khi@example.invalid', 'Karachi', hoursAgo(4));
  insertAlertSub.run('demo-sub-4', 'whatsapp', '03000000103', 'Islamabad', hoursAgo(2));
});

console.log('Inserted clearly tagged synthetic demo records (is_synthetic = 1 where supported).');
console.log('Demo reports: KHOJ-DEMO-101, KHOJ-DEMO-102 | Demo cases: CASE-DEMO-101, CASE-DEMO-102');
console.log('Demo volunteers: 2 | Demo city alert subscriptions: 4 (Lahore, Karachi, Islamabad)');
