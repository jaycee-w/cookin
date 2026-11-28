/**
 * Scheduled work, run every 30 minutes by `npm run jobs:run` (Railway cron
 * service `cookin-jobs`) or the legacy Netlify scheduled function:
 *   1. sweep: expired demo workspaces, stuck background estimates, expired
 *      single-use tokens and expired evidence;
 *   2. refresh every due source, three at a time;
 *   3. optional AI triage of new updates.
 * Each step is safe to repeat: leases and source keys make reruns idempotent.
 */
import { rows } from '../infrastructure/postgres';
import type { PageFetcher } from '../infrastructure/source-network';
import { dueWatches, refreshWatch, type RefreshResult } from '../sources/source-refresh';
import { triageNewUpdates } from '../sources/update-triage';
import { deleteExpiredDemos } from '../workspaces/demo-sessions';

/** PGlite (local development) serves one database session, so run refreshes one at a time there. */
const concurrency = () => process.env.COOKIN_LOCAL_DEV === '1' ? 1 : 3;

export async function sweep() {
  await deleteExpiredDemos();
  const stuck = await rows(
    "UPDATE runs SET status='failed', error='The assessment timed out. Retry or enter assumptions manually.', updated_at=now() " +
    "WHERE status IN ('queued','estimating') AND updated_at<now()-interval '10 minutes' RETURNING id",
  );
  const tokens = await rows('DELETE FROM pending_actions WHERE expires_at<now() RETURNING token_hash');
  // Expired evidence (YouTube Data API items) is removed unless an outcome cites it.
  const evidence = await rows(
    'DELETE FROM evidence_versions e WHERE e.expires_at<now() AND e.watch_id IS NOT NULL ' +
    'AND NOT EXISTS (SELECT 1 FROM outcomes o WHERE o.evidence_id=e.id) RETURNING id',
  );
  return { stuckRuns: stuck.length, expiredTokens: tokens.length, expiredEvidence: evidence.length };
}

/** Runs `task` over `items` with at most `limit` in flight. */
async function inBatches<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) results.push(await task(items[next++]));
  }));
  return results;
}

export async function runDueJobs(options: { fetchPage?: PageFetcher; limit?: number } = {}) {
  const swept = await sweep();
  const due = await dueWatches(options.limit ?? 40);
  const results = await inBatches(due, concurrency(), watch => refreshWatch(watch.id, { fetchPage: options.fetchPage }));
  const count = (status: RefreshResult['status']) => results.filter(result => result.status === status).length;
  const triaged = await triageNewUpdates();
  return {
    ...swept,
    due: due.length,
    refreshed: count('ready'),
    failed: count('failed'),
    skipped: count('skipped'),
    newItems: results.reduce((sum, result) => sum + (result.status === 'ready' ? result.newItems : 0), 0),
    newUpdates: results.reduce((sum, result) => sum + (result.status === 'ready' ? result.signals : 0), 0),
    triaged,
  };
}
