/**
 * Scheduled work, run every 30 minutes by `npm run jobs:run` (Railway cron
 * service `cookin-jobs`):
 *   1. sweep: expired demo workspaces, expired single-use tokens and expired
 *      evidence;
 *   2. refresh every due source, three at a time;
 *   3. optional AI triage of new updates.
 * Each step is safe to repeat: leases and source keys make reruns idempotent.
 */
import { rows } from '../infrastructure/postgres';
import type { PageFetcher } from '../infrastructure/source-network';
import { dueWatches, inBatches, refreshConcurrency, refreshWatch, type RefreshResult } from '../sources/source-refresh';
import { triageNewUpdates } from '../sources/update-triage';
import { deleteExpiredDemos } from '../workspaces/demo-sessions';

export async function sweep() {
  await deleteExpiredDemos();
  const tokens = await rows('DELETE FROM pending_actions WHERE expires_at<now() RETURNING token_hash');
  // Expired evidence (YouTube Data API items) is removed unless an outcome cites it.
  const evidence = await rows(
    'DELETE FROM evidence_versions e WHERE e.expires_at<now() AND e.watch_id IS NOT NULL ' +
    'AND NOT EXISTS (SELECT 1 FROM outcomes o WHERE o.evidence_id=e.id) RETURNING id',
  );
  return { expiredTokens: tokens.length, expiredEvidence: evidence.length };
}

export async function runDueJobs(options: { fetchPage?: PageFetcher; limit?: number } = {}) {
  const swept = await sweep();
  const due = await dueWatches(options.limit ?? 40);
  const results = await inBatches(due, refreshConcurrency(), watch => refreshWatch(watch.id, { fetchPage: options.fetchPage }));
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
