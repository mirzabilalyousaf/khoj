/**
 * Explicit opt-in CLI utility to remove ONLY synthetic demo rows inserted by
 * `scripts/seed-demo.ts`. Never touches real user accounts or live case data.
 *
 * Usage:
 *   npx tsx scripts/reset-demo.ts --confirm-reset
 *
 * NEVER imported or auto-run by server.ts or production startup.
 */
import { getDb, withTransaction } from '../server/db.ts';

if (!process.argv.includes('--confirm-reset')) {
  console.error(
    'Refusing to remove demo data without --confirm-reset.\n' +
      'Usage: npx tsx scripts/reset-demo.ts --confirm-reset',
  );
  process.exit(1);
}

const DEMO_CASE_IDS = ['demo-case-1', 'demo-case-2'];
const DEMO_REPORT_IDS = ['demo-rep-1', 'demo-rep-2'];
const DEMO_VOLUNTEER_IDS = ['demo-vol-1', 'demo-vol-2'];
const DEMO_SUB_IDS = ['demo-sub-1', 'demo-sub-2', 'demo-sub-3', 'demo-sub-4'];

const db = getDb();

// Sirf synthetic demo records delete karte hain — real records ko bilkul haath nahi lagate
const summary = withTransaction(db, () => {
  const deletedCases = db
    .prepare(
      `DELETE FROM cases WHERE is_synthetic = 1 AND id IN (${DEMO_CASE_IDS.map(() => '?').join(',')})`,
    )
    .run(...DEMO_CASE_IDS).changes;

  const deletedReports = db
    .prepare(
      `DELETE FROM reports WHERE is_synthetic = 1 AND id IN (${DEMO_REPORT_IDS.map(() => '?').join(',')})`,
    )
    .run(...DEMO_REPORT_IDS).changes;

  const deletedVolunteers = db
    .prepare(
      `DELETE FROM volunteers WHERE id IN (${DEMO_VOLUNTEER_IDS.map(() => '?').join(',')}) AND full_name LIKE '[DEMO]%'`,
    )
    .run(...DEMO_VOLUNTEER_IDS).changes;

  const deletedSubs = db
    .prepare(
      `DELETE FROM alert_subscriptions WHERE id IN (${DEMO_SUB_IDS.map(() => '?').join(',')})`,
    )
    .run(...DEMO_SUB_IDS).changes;

  return { deletedCases, deletedReports, deletedVolunteers, deletedSubs };
});

console.log('Removed synthetic demo records only (real data untouched):');
console.log(
  `Cases: ${summary.deletedCases} | Reports: ${summary.deletedReports} | Volunteers: ${summary.deletedVolunteers} | Alert subscriptions: ${summary.deletedSubs}`,
);
