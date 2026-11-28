/**
 * `npm run jobs:run`: one pass of scheduled work (sweep, due source refreshes,
 * optional triage), then exit. Railway runs it as the `cookin-jobs` cron
 * service every 30 minutes with the web service's DATABASE_URL.
 *
 * Locally, against the dev launcher's PGlite:
 *   COOKIN_LOCAL_DEV=1 DATABASE_URL=postgresql://postgres@127.0.0.1:55433/postgres npm run jobs:run
 */
import { runDueJobs } from '../../src/backend/jobs/run-due-jobs';
import { database, databaseConfigured } from '../../src/backend/infrastructure/postgres';

if (!databaseConfigured()) {
  console.error('Set DATABASE_URL before running scheduled jobs.');
  process.exit(1);
}
const started = Date.now();
try {
  const summary = await runDueJobs();
  console.log(JSON.stringify({ at: new Date().toISOString(), ms: Date.now() - started, ...summary }));
} catch (error) {
  console.error('Scheduled jobs failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database().end();
}
