/**
 * Refreshing one source:
 *   claim a 5-minute lease → read items through the adapter → capture new items
 *   (full text or transcript for a few of them) → store evidence → create
 *   signals for every decision the source reports to → record health.
 * Items are captured once per source key, so repeated or overlapping runs
 * create no duplicate evidence or signals.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { DecisionInput, EvidenceInput } from '../../shared/decision-schema';
import { bestCoverage, itemCoverage, locators, UPDATE_WINDOW_DAYS } from '../../shared/source-health';
import { storeEvidence } from '../evidence/evidence-store';
import { CookinError } from '../infrastructure/http-error';
import { first, rows, transaction } from '../infrastructure/postgres';
import { sourcePage, type PageFetcher } from '../infrastructure/source-network';
import { fetchSourceItems } from './adapters';
import { withTranscript } from './adapters/feed';
import { withArticleText } from './adapters/page';
import { workspaceHosts } from './source-library';
import { decisionKeywords, matchUpdate } from './source-match';
import type { AdapterContext, Watch } from './source-types';
import { listUpdates, type Update } from './update-inbox';

export { UPDATE_WINDOW_DAYS };
const ARTICLES_PER_REFRESH = 3;
const TRANSCRIPTS_PER_REFRESH = 2;
/** Enrichment stops after this long so a manual "Check now" stays responsive. */
const ENRICH_DEADLINE_MS = 20_000;
/** Data API items must be re-read within 7 days; public RSS items do not expire. */
const API_ITEM_TTL_MS = 7 * 86_400_000;

/** Hours until the next attempt after a failure: 1, 2, 4, 8, 16, then 24. */
export function backoffHours(priorFailures: number) {
  return Math.min(2 ** priorFailures, 24);
}

export type RefreshOptions = {
  /** Set for a manual refresh: it runs even when the source is paused or not yet due. */
  workspace?: string;
  fetchPage?: PageFetcher;
};
export type RefreshResult =
  | { status: 'skipped' }
  | { status: 'ready'; items: number; newItems: number; signals: number }
  | { status: 'failed'; error: string };

/** PGlite (local development) serves one database session, so refreshes run one at a time there. */
export const refreshConcurrency = () => process.env.COOKIN_LOCAL_DEV === '1' ? 1 : 3;

/** Runs `task` over `items` with at most `limit` in flight, keeping the input order. */
export async function inBatches<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }));
  return results;
}

/** Atomically takes the refresh lease. Concurrent callers: exactly one gets the row. */
export async function claimWatch(id: string, workspace?: string) {
  const lease = randomUUID();
  const watch = await first<Watch & { lease_id: string }>(
    "UPDATE watches SET status='refreshing', lease_id=$2, lease_until=now()+interval '5 minutes', last_checked_at=now() " +
    'WHERE id=$1 AND ($3::uuid IS NULL OR workspace_id=$3) AND (lease_until IS NULL OR lease_until<now()) ' +
    'AND ($3::uuid IS NOT NULL OR (active AND next_refresh_at<=now())) RETURNING *',
    [id, lease, workspace ?? null],
  );
  return watch ? { watch, lease } : null;
}

export async function refreshWatch(id: string, options: RefreshOptions = {}): Promise<RefreshResult> {
  const claim = await claimWatch(id, options.workspace);
  if (!claim) return { status: 'skipped' };
  const { watch, lease } = claim;
  try {
    const context: AdapterContext = { fetchPage: options.fetchPage ?? sourcePage, hosts: await workspaceHosts(watch.workspace_id) };
    const fetched = await fetchSourceItems(watch, context);
    const known = new Set((await rows<{ source_key: string }>(
      'SELECT DISTINCT source_key FROM evidence_versions WHERE workspace_id=$1 AND source_key=ANY($2::text[])',
      [watch.workspace_id, fetched.map(item => item.sourceKey)],
    )).map(row => row.source_key));
    const fresh = await enrich(watch, fetched.filter(item => !known.has(item.sourceKey)), context);
    return await transaction(client => saveRefresh(client, watch, lease, fetched, fresh));
  } catch (error) {
    const message = error instanceof Error && ['Error', 'TypeError'].includes(error.name)
      ? error.message.slice(0, 200) : 'The source returned an unsupported response.';
    await rows(
      "UPDATE watches SET status='failed', last_error=$3, failure_count=failure_count+1, lease_id=NULL, lease_until=NULL, " +
      "next_refresh_at=now() + $4 * interval '1 hour' WHERE id=$1 AND lease_id=$2",
      [watch.id, lease, message, backoffHours(watch.failure_count)],
    );
    return { status: 'failed', error: message };
  }
}

/** Adds full text to a few new articles and transcripts to a few new episodes, newest first. */
async function enrich(watch: Watch, items: EvidenceInput[], context: AdapterContext) {
  const deadline = Date.now() + ENRICH_DEADLINE_MS;
  let articles = 0;
  let transcripts = 0;
  const enriched: EvidenceInput[] = [];
  for (const item of items) {
    const episode = watch.format === 'podcast' || item.excerpts[0]?.locator === locators.showNotes;
    const article = (watch.kind === 'feed' || watch.kind === 'publisher') && !episode && itemCoverage(item) !== 'full_text';
    if (Date.now() < deadline && episode && item.transcriptUrl && transcripts < TRANSCRIPTS_PER_REFRESH) {
      transcripts++;
      enriched.push(await withTranscript(item, context));
    } else if (Date.now() < deadline && article && articles < ARTICLES_PER_REFRESH) {
      articles++;
      enriched.push(await withArticleText(item, context));
    } else enriched.push(item);
  }
  return enriched;
}

const withinWindow = (item: EvidenceInput) =>
  !item.publishedAt || Date.now() - new Date(item.publishedAt).getTime() <= UPDATE_WINDOW_DAYS * 86_400_000;

async function saveRefresh(client: PoolClient, watch: Watch, lease: string, fetched: EvidenceInput[], fresh: EvidenceInput[]): Promise<RefreshResult> {
  if (!(await client.query('SELECT id FROM watches WHERE id=$1 AND lease_id=$2 FOR UPDATE', [watch.id, lease])).rowCount) {
    return { status: 'skipped' };
  }
  const apiItems = watch.kind === 'youtube' && Boolean(watch.connection_id);
  const expiry = apiItems ? new Date(Date.now() + API_ITEM_TTL_MS) : undefined;

  // New items inherit the source's AI permission; review still gates chat and forecasts.
  const evidence: { id: string; item: EvidenceInput }[] = [];
  for (const item of fresh) {
    const saved = await storeEvidence(client, watch.workspace_id, { ...item, modelAllowed: watch.analysis_allowed }, watch.id, expiry);
    evidence.push({ id: saved.id, item });
  }
  const freshKeys = new Set(fresh.map(item => item.sourceKey));
  const knownKeys = fetched.map(item => item.sourceKey).filter(key => !freshKeys.has(key));
  if (knownKeys.length) {
    if (expiry) {
      await client.query('UPDATE evidence_versions SET expires_at=$3 WHERE workspace_id=$1 AND source_key=ANY($2::text[])',
        [watch.workspace_id, knownKeys, expiry]);
    }
    // Already-captured items still reach decisions linked since the last refresh.
    const existing = await client.query<{ id: string; item: EvidenceInput }>(
      'SELECT DISTINCT ON (source_key) id, item FROM evidence_versions WHERE workspace_id=$1 AND source_key=ANY($2::text[]) ' +
      'AND (expires_at IS NULL OR expires_at>now()) ORDER BY source_key, imported_at DESC',
      [watch.workspace_id, knownKeys],
    );
    evidence.push(...existing.rows);
  }

  const targets = (await client.query<{ id: string; draft: DecisionInput }>(
    'SELECT d.id, d.draft FROM effective_watch_targets t JOIN decisions d ON d.id=t.decision_id ' +
    'WHERE t.watch_id=$1 AND d.workspace_id=$2', [watch.id, watch.workspace_id],
  )).rows.map(target => ({ id: target.id, keywords: decisionKeywords(target.draft) }));
  let signals = 0;
  for (const { id, item } of evidence) {
    if (!withinWindow(item)) continue;
    for (const target of targets) {
      const match = matchUpdate(item, watch.topics, target.keywords);
      if (!match.matched) continue;
      const inserted = await client.query(
        'INSERT INTO decision_signals (decision_id, evidence_id, match_terms) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [target.id, id, match.terms],
      );
      signals += inserted.rowCount ?? 0;
    }
  }

  const published = fetched.map(item => item.publishedAt).filter((date): date is string => Boolean(date)).sort();
  await client.query(
    "UPDATE watches SET status='ready', last_error=NULL, failure_count=0, last_success_at=now(), lease_id=NULL, lease_until=NULL, " +
    'latest_item_at=GREATEST(latest_item_at, $2::timestamptz), new_item_count=$3, coverage=COALESCE($4, coverage), cursor=$5, ' +
    'item_count=(SELECT count(*)::int FROM evidence_versions WHERE watch_id=$1), ' +
    "next_refresh_at=now()+CASE WHEN cadence='daily' THEN interval '1 day' ELSE interval '7 days' END WHERE id=$1",
    [watch.id, published.at(-1) ?? null, fresh.length, bestCoverage(fresh), JSON.stringify({ count: fetched.length, latest: fetched[0]?.sourceKey })],
  );
  return { status: 'ready', items: fetched.length, newItems: fresh.length, signals };
}

/** Sources whose scheduled refresh is due and not leased by another worker. */
export function dueWatches(limit = 40) {
  return rows<{ id: string }>(
    "SELECT id FROM watches WHERE active AND kind<>'sample' AND next_refresh_at<=now() " +
    'AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_refresh_at LIMIT $1', [limit],
  );
}

/** A decision page check covers at most this many sources; the rest wait for their schedule. */
export const DECISION_CHECK_LIMIT = 6;

export type SourceCheck = { id: string; title: string; result: RefreshResult };
export type DecisionCheck = { checked: SourceCheck[]; remaining: number; updates: Update[] };

/**
 * "Check now" on a decision page, and the first check after a decision follows
 * a source: refreshes the sources this decision follows (or the given subset of
 * them), least recently checked first, and returns this decision's updates
 * from those sources. Demo workspaces may check only their fictional source.
 */
export async function checkDecisionSources(workspace: { id: string; demo: boolean }, decision: string, ids?: string[],
  options: Pick<RefreshOptions, 'fetchPage'> = {}): Promise<DecisionCheck> {
  if (!await first('SELECT id FROM decisions WHERE workspace_id=$1 AND id=$2', [workspace.id, decision])) {
    throw new CookinError('Decision not found.', 404);
  }
  const sources = await rows<{ id: string; title: string }>(
    'SELECT w.id, w.title FROM effective_watch_targets t JOIN watches w ON w.id=t.watch_id ' +
    "WHERE t.decision_id=$2 AND w.workspace_id=$1 AND ($3::uuid[] IS NULL OR w.id=ANY($3::uuid[])) AND (NOT $4::boolean OR w.kind='sample') " +
    'ORDER BY w.last_checked_at NULLS FIRST, w.title',
    [workspace.id, decision, ids ?? null, workspace.demo],
  );
  const due = sources.slice(0, DECISION_CHECK_LIMIT);
  const checked = await inBatches(due, refreshConcurrency(), async source => ({
    ...source, result: await refreshWatch(source.id, { workspace: workspace.id, fetchPage: options.fetchPage }),
  }));
  const checkedIds = new Set(checked.map(source => source.id));
  const updates = (await listUpdates(workspace.id, { decision })).filter(update => update.watchId && checkedIds.has(update.watchId));
  return { checked, remaining: sources.length - due.length, updates };
}
