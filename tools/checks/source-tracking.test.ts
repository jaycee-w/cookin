import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { sampleDecision } from '../../src/shared/packaging-sample';
import { ENGINE_VERSION } from '../../src/shared/simulation';
import { sourceHealth } from '../../src/shared/source-health';
import { feedItems, repairTruncatedFeed, TRANSCRIPT_CHARS, withTranscript } from '../../src/backend/sources/adapters/feed';
import { youtubeFeedItems } from '../../src/backend/sources/adapters/youtube';
import { detectSource } from '../../src/backend/sources/source-detect';
import { decisionKeywords, matchUpdate } from '../../src/backend/sources/source-match';
import { fakeFetcher, seedWorkspace, startTestDatabase } from './support/test-database';

// PGlite serves one database session; run scheduled refreshes one at a time.
process.env.COOKIN_LOCAL_DEV = '1';

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toUTCString();
const CHANNEL = 'UCabcdefghijklmnopqrstuv';
const longText = (topic: string) => '<p>' + ('This week the vendor changed ' + topic + ' for mid-market plans. ').repeat(12) + '</p>';

const newsFeed = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Market News</title>
<item><guid>a1</guid><title>Rival moves advanced reports into its Pro plan</title><link>https://news.example.com/a1</link><pubDate>${daysAgo(1)}</pubDate>
<description>Pricing change for reports.</description><content:encoded><![CDATA[${longText('pricing and advanced reports')}]]></content:encoded></item>
<item><guid>a2</guid><title>Office party recap</title><link>https://news.example.com/a2</link><pubDate>${daysAgo(2)}</pubDate><description>Nothing about products.</description></item>
<item><guid>a3</guid><title>Survey of B2B buyers</title><link>https://news.example.com/a3</link><pubDate>${daysAgo(3)}</pubDate><description>Buyers react to pricing pages.</description></item>
</channel></rss>`;

const youtubeFeed = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
<title>Example Channel</title>
<entry><id>yt:video:vid1</id><yt:videoId>vid1</yt:videoId><title>Pricing teardown</title><published>2026-11-20T10:00:00+00:00</published>
<media:group><media:title>Pricing teardown</media:title><media:description>We compare SaaS pricing pages.</media:description></media:group></entry>
</feed>`;

const podcastFeed = (transcriptHost: string) => `<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>Example Pod</title>
<item><guid>ep1</guid><title>Episode 1: pricing</title><link>https://pod.example.com/ep1</link><pubDate>${daysAgo(1)}</pubDate>
<description>Show notes about pricing.</description><enclosure url="https://pod.example.com/ep1.mp3" type="audio/mpeg" length="1"/>
<podcast:transcript url="https://${transcriptHost}/ep1.vtt" type="text/vtt"/></item>
</channel></rss>`;

const pages = {
  'https://www.youtube.com/@Example': `<html><head><link rel="canonical" href="https://www.youtube.com/channel/${CHANNEL}"></head></html>`,
  ['https://www.youtube.com/feeds/videos.xml?channel_id=' + CHANNEL]: youtubeFeed,
  'https://www.youtube.com/feeds/videos.xml?playlist_id=PLabc': youtubeFeed,
  'https://news.example.com/feed': newsFeed,
  'https://pod.example.com/rss': podcastFeed('cdn.example.net'),
  'https://pod2.example.com/rss': podcastFeed('pod2.example.com'),
  'https://blog.example.com/': '<html><head><title>Example Blog</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body></body></html>',
  'https://blog.example.com/feed.xml': '<feed xmlns="http://www.w3.org/2005/Atom"><title>Example Blog Feed</title><entry><id>e1</id><title>Packaging notes</title>' +
    '<link rel="alternate" href="https://blog.example.com/p/1"/><updated>2026-11-20T00:00:00Z</updated><summary>Notes on packaging.</summary></entry></feed>',
  'https://plain.example.com/news': '<html><head><title>Plain News</title></head><body><main><article><a href="/posts/one">' +
    '<h2>Competitor launches reporting for every plan</h2></a><time datetime="2026-11-25T00:00:00Z"></time></article></main></body></html>',
};

describe('paste-a-link detection', () => {
  const { fetchPage } = fakeFetcher(pages);
  const admin = { hosts: [], admin: true, fetchPage };

  test('YouTube handles and playlists become public RSS feeds', async () => {
    const channel = await detectSource('https://www.youtube.com/@Example/videos', admin);
    assert.equal(channel.kind, 'youtube');
    assert.equal(channel.locator, 'https://www.youtube.com/feeds/videos.xml?channel_id=' + CHANNEL);
    assert.equal(channel.title, 'Example Channel');
    assert.equal(channel.coverage, 'description');
    assert.equal(channel.hostStatus, 'allowed');
    const playlist = await detectSource('https://www.youtube.com/playlist?list=PLabc', admin);
    assert.equal(playlist.locator, 'https://www.youtube.com/feeds/videos.xml?playlist_id=PLabc');
    await assert.rejects(detectSource('https://www.youtube.com/watch?v=abc', admin), /YouTube handle/);
  });

  test('feeds, podcasts, feed discovery and plain pages', async () => {
    const news = await detectSource('https://news.example.com/feed', admin);
    assert.deepEqual([news.kind, news.format, news.coverage, news.hostStatus, news.title], ['feed', 'news', 'full_text', 'admit', 'Market News']);
    const podcast = await detectSource('https://pod.example.com/rss', admin);
    assert.deepEqual([podcast.format, podcast.coverage], ['podcast', 'show_notes']); // transcript host not allowed
    assert.equal((await detectSource('https://pod2.example.com/rss', admin)).coverage, 'transcript');
    const discovered = await detectSource('http://blog.example.com/', admin);
    assert.deepEqual([discovered.kind, discovered.locator, discovered.title], ['feed', 'https://blog.example.com/feed.xml', 'Example Blog Feed']);
    const plain = await detectSource('https://plain.example.com/news', admin);
    assert.deepEqual([plain.kind, plain.title, plain.preview[0].title], ['publisher', 'Plain News', 'Competitor launches reporting for every plan']);
  });

  test('editors cannot preview a host the workspace has not admitted', async () => {
    await assert.rejects(detectSource('https://news.example.com/feed', { ...admin, admin: false }),
      (error: Error & { status?: number }) => error.status === 403 && /Ask a workspace admin/.test(error.message));
    assert.equal((await detectSource('https://news.example.com/feed', { ...admin, admin: false, hosts: ['news.example.com'] })).hostStatus, 'allowed');
  });
});

test('YouTube RSS parsing keeps the description and the watch link', () => {
  const [video] = youtubeFeedItems({ id: 'w', title: 'Channel' }, youtubeFeed);
  assert.equal(video.origin, 'https://www.youtube.com/watch?v=vid1');
  assert.equal(video.sourceKey, 'w:vid1');
  assert.deepEqual(video.excerpts, [{ locator: 'Video description', text: 'We compare SaaS pricing pages.' }]);
  assert.equal(video.publishedAt, '2026-11-20T10:00:00.000Z');
});

test('podcast transcripts are bounded, timed and read only from allowed hosts', async () => {
  const cues = Array.from({ length: 4000 }, (_, index) => {
    const seconds = String(index % 60).padStart(2, '0');
    return `00:${String(Math.floor(index / 60) % 60).padStart(2, '0')}:${seconds}.000 --> 00:00:59.000\nPricing comment number ${index} from the guest.`;
  }).join('\n\n');
  const [episode] = feedItems({ id: 'p', title: 'Pod' }, podcastFeed('pod2.example.com'), 'https://pod2.example.com/rss');
  assert.equal(episode.transcriptUrl, 'https://pod2.example.com/ep1.vtt');
  const { fetchPage, calls } = fakeFetcher({ 'https://pod2.example.com/ep1.vtt': 'WEBVTT\n\n' + cues });
  const read = await withTranscript(episode, { fetchPage, hosts: ['pod2.example.com'] });
  assert.equal(read.coverage, 'transcript');
  assert.equal(read.excerpts[0].locator, '00:00:00.000');
  assert.ok(read.excerpts.reduce((sum, excerpt) => sum + excerpt.text.length, 0) <= TRANSCRIPT_CHARS + read.excerpts.length);
  assert.ok(read.excerpts.every(excerpt => excerpt.text.length <= 1300));
  assert.deepEqual([calls[0].options?.partial, (calls[0].options?.maxBytes ?? 0) <= 400_000], [true, true]);
  assert.equal(await withTranscript(episode, { fetchPage, hosts: [] }), episode); // host not allowed: keep show notes
  const truncated = repairTruncatedFeed(podcastFeed('x.example.com').replace('</channel></rss>', '<item><guid>ep0</guid><title>Cut off'));
  assert.equal(feedItems({ id: 'p', title: 'Pod' }, truncated, 'https://pod.example.com/rss').length, 1);
});

test('matching reports why an update matched', () => {
  const keywords = decisionKeywords(sampleDecision);
  assert.ok(keywords.includes('advanced') && keywords.includes('enterprise') && !keywords.includes('should'));
  const item = { title: 'Rival moves advanced reporting to Enterprise', excerpts: [] };
  assert.deepEqual(matchUpdate(item, [], keywords), { matched: true, terms: ['advanced', 'reports', 'enterprise'] });
  assert.equal(matchUpdate(item, ['billing'], keywords).matched, false); // topics decide when present
  assert.deepEqual(matchUpdate(item, ['Advanced reporting'], keywords).terms.slice(0, 1), ['advanced reporting']);
});

test('quiet, failing, stale and paused sources are distinguishable', () => {
  const now = new Date('2026-11-27T12:00:00Z');
  const base = { active: true, cadence: 'daily' as const, failure_count: 0, last_success_at: '2026-11-27T06:00:00Z', latest_item_at: '2026-11-26T00:00:00Z' };
  assert.equal(sourceHealth(base, now), 'healthy');
  assert.equal(sourceHealth({ ...base, latest_item_at: '2026-10-01T00:00:00Z' }, now), 'quiet');
  assert.equal(sourceHealth({ ...base, failure_count: 2 }, now), 'failing');
  assert.equal(sourceHealth({ ...base, last_success_at: '2026-11-24T00:00:00Z' }, now), 'stale');
  assert.equal(sourceHealth({ ...base, active: false }, now), 'paused');
  assert.equal(sourceHealth({ ...base, last_success_at: null }, now), 'pending');
});

describe('source tracking with a database', async () => {
  const db = await startTestDatabase();
  const { pg } = db;
  // Imported after DATABASE_URL is set; the pool reads it on first use.
  const { backoffHours, checkDecisionSources, claimWatch, refreshWatch } = await import('../../src/backend/sources/source-refresh');
  const { runDueJobs } = await import('../../src/backend/jobs/run-due-jobs');
  const { dismissUpdate, listUpdates, restoreUpdate, reviewImpact, reviewUpdate } = await import('../../src/backend/sources/update-inbox');
  const { findDemoSession, startDemo } = await import('../../src/backend/workspaces/demo-sessions');
  const { saveSource } = await import('../../src/backend/sources/source-library');
  const { savePreview } = await import('../../src/backend/decisions/save-preview');
  const { transaction } = await import('../../src/backend/infrastructure/postgres');
  const { fetchPage } = fakeFetcher(pages);
  let ws: Awaited<ReturnType<typeof seedWorkspace>>;
  let decision: string;
  let watch: string;

  const count = async (sql: string, params: unknown[]) => Number((await pg.query<{ n: number }>(sql, params)).rows[0].n);
  const addDecision = async (workspace: string, author: string) => (await pg.query<{ id: string }>(
    'INSERT INTO decisions (workspace_id,author_id,draft) VALUES ($1,$2,$3) RETURNING id', [workspace, author, sampleDecision])).rows[0].id;
  const signalOf = async (decisionId: string, evidence: string) => (await pg.query<{ status: string; resulting_run_id: string | null }>(
    'SELECT status, resulting_run_id FROM decision_signals WHERE decision_id=$1 AND evidence_id=$2', [decisionId, evidence])).rows[0];

  before(async () => {
    ws = await seedWorkspace(pg);
    decision = await addDecision(ws.workspace, ws.user);
    await pg.query('INSERT INTO workspace_source_hosts (workspace_id,host) VALUES ($1,$2)', [ws.workspace, 'news.example.com']);
    watch = (await pg.query<{ id: string }>(
      "INSERT INTO watches (workspace_id,title,kind,locator,cadence,topics,analysis_allowed) VALUES ($1,'Market News','feed','https://news.example.com/feed','daily',ARRAY['pricing'],true) RETURNING id",
      [ws.workspace])).rows[0].id;
    await pg.query('INSERT INTO watch_targets (watch_id,decision_id) VALUES ($1,$2)', [watch, decision]);
  });
  after(() => db.stop());

  test('the migration adds source sets, context, host admission and the effective target view', async () => {
    const tables = (await pg.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")).rows.map(row => row.table_name);
    for (const name of ['workspace_context', 'workspace_source_hosts', 'source_sets', 'source_set_watches', 'source_set_decisions', 'effective_watch_targets']) {
      assert.ok(tables.includes(name), name);
    }
  });

  test('concurrent lease claims: exactly one wins', async () => {
    const claims = await Promise.all(Array.from({ length: 6 }, () => claimWatch(watch)));
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal(await claimWatch(watch, ws.workspace), null); // a manual check waits for the lease too
    await pg.query('UPDATE watches SET lease_id=NULL, lease_until=NULL WHERE id=$1', [watch]);
  });

  test('jobs:run twice: one evidence version and one signal per matching item', async () => {
    const first = await runDueJobs({ fetchPage });
    assert.deepEqual([first.refreshed, first.newItems, first.newUpdates], [1, 3, 2]);
    const second = await runDueJobs({ fetchPage });
    assert.equal(second.due, 0); // not due again until tomorrow
    await pg.query('UPDATE watches SET next_refresh_at=now() WHERE id=$1', [watch]);
    const redelivered = await runDueJobs({ fetchPage });
    assert.deepEqual([redelivered.refreshed, redelivered.newItems, redelivered.newUpdates], [1, 0, 0]);
    assert.equal(await count('SELECT count(*)::int AS n FROM evidence_versions WHERE watch_id=$1', [watch]), 3);
    assert.equal(await count('SELECT count(*)::int AS n FROM decision_signals WHERE decision_id=$1', [decision]), 2);
    const health = (await pg.query<Record<string, unknown>>('SELECT * FROM watches WHERE id=$1', [watch])).rows[0];
    assert.deepEqual([health.status, health.failure_count, health.item_count, health.new_item_count, health.coverage], ['ready', 0, 3, 0, 'full_text']);
    assert.ok(health.last_success_at && health.latest_item_at && health.last_checked_at);
    const updates = await listUpdates(ws.workspace, { decision });
    assert.ok(updates.every(update => update.modelAllowed)); // inherited from "Let Cookin AI read updates"
    assert.deepEqual(updates.find(update => update.title.startsWith('Rival'))?.matchTerms.slice(0, 1), ['pricing']);
  });

  test('a failing source backs off and keeps its last success', async () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(backoffHours), [1, 2, 4, 8, 16, 24, 24]);
    const broken = (await pg.query<{ id: string }>(
      "INSERT INTO watches (workspace_id,title,kind,locator,cadence) VALUES ($1,'Broken','feed','https://news.example.com/missing','daily') RETURNING id",
      [ws.workspace])).rows[0].id;
    for (const expected of [1, 2]) {
      assert.equal((await refreshWatch(broken, { workspace: ws.workspace, fetchPage })).status, 'failed');
      const row = (await pg.query<{ failure_count: number; hours: number; last_success_at: Date | null; status: string }>(
        'SELECT failure_count, status, last_success_at, round(extract(epoch FROM next_refresh_at-now())/3600)::int AS hours FROM watches WHERE id=$1', [broken])).rows[0];
      assert.deepEqual([row.failure_count, row.status, row.last_success_at, row.hours], [expected, 'failed', null, expected]);
    }
    await pg.query('UPDATE watches SET active=false WHERE id=$1', [broken]);
  });

  test('set-based targets: a decision that follows a collection gets its updates', async () => {
    const second = await addDecision(ws.workspace, ws.user);
    const set = (await pg.query<{ id: string }>("INSERT INTO source_sets (workspace_id,name) VALUES ($1,'Competitors') RETURNING id", [ws.workspace])).rows[0].id;
    await pg.query('INSERT INTO source_set_watches (set_id,watch_id) VALUES ($1,$2)', [set, watch]);
    await pg.query('INSERT INTO source_set_decisions (set_id,decision_id) VALUES ($1,$2)', [set, second]);
    const result = await refreshWatch(watch, { workspace: ws.workspace, fetchPage });
    assert.deepEqual(result, { status: 'ready', items: 3, newItems: 0, signals: 2 });
    assert.equal(await count('SELECT count(*)::int AS n FROM decision_signals WHERE decision_id=$1', [second]), 2);
    assert.equal(await count('SELECT count(*)::int AS n FROM evidence_versions WHERE watch_id=$1', [watch]), 3);
  });

  test('editors add sources only on admitted hosts; adding a followed locator reuses it', async () => {
    const input = { title: 'New site', kind: 'feed' as const, locator: 'https://new.example.org/feed', topics: [], cadence: 'daily' as const,
      active: true, connectionId: null, analysisAllowed: false, decisionIds: [decision], setIds: [] };
    const editor = { workspace: ws.workspace, userId: ws.user, role: 'editor' as const, demo: false };
    await assert.rejects(transaction(client => saveSource(client, editor, input)), (error: Error & { status?: number }) => error.status === 403);
    const added = await transaction(client => saveSource(client, { ...editor, role: 'admin' }, input));
    assert.equal(await count('SELECT count(*)::int AS n FROM workspace_source_hosts WHERE workspace_id=$1 AND host=$2', [ws.workspace, 'new.example.org']), 1);
    const reused = await transaction(client => saveSource(client, editor, { ...input, title: 'Same feed again' }));
    assert.deepEqual(reused, { id: added.id, reused: true });
    await assert.rejects(transaction(client => saveSource(client, editor, { ...input, locator: 'https://10.0.0.1/feed' })), /public domain/);
  });

  test('wrong-workspace denial, headline-only refusal, and a dismissal that changes nothing', async () => {
    const other = await seedWorkspace(pg, 'Other', 'other@cookin.test');
    const [update] = await listUpdates(ws.workspace, { decision, statuses: ['new'] });
    await assert.rejects(reviewImpact({ id: other.workspace, demo: false }, decision, update.id), /not found/);
    await assert.rejects(dismissUpdate(other.workspace, decision, update.id), /not found/);
    assert.deepEqual(await listUpdates(other.workspace), []);

    const headline = (await pg.query<{ id: string }>(
      "INSERT INTO evidence_versions (workspace_id,watch_id,source_key,content_hash,item) VALUES ($1,$2,'h1','h1',$3) RETURNING id",
      [ws.workspace, watch, { title: 'Headline', origin: 'https://news.example.com/h1', sourceKey: 'h1', kind: 'market', coverage: 'metadata', excerpts: [], modelAllowed: false }],
    )).rows[0].id;
    await pg.query('INSERT INTO decision_signals (decision_id,evidence_id) VALUES ($1,$2)', [decision, headline]);
    await assert.rejects(reviewImpact({ id: ws.workspace, demo: false }, decision, headline), /only a headline/);
    await assert.rejects(reviewUpdate(ws.workspace, decision, headline, 'attached'), /only a headline/);

    const before = await pg.query('SELECT d.draft, (SELECT count(*) FROM runs) AS runs, (SELECT item FROM evidence_versions WHERE id=$2) AS item FROM decisions d WHERE d.id=$1', [decision, headline]);
    await dismissUpdate(ws.workspace, decision, headline);
    assert.equal((await signalOf(decision, headline)).status, 'dismissed');
    assert.deepEqual((await pg.query('SELECT d.draft, (SELECT count(*) FROM runs) AS runs, (SELECT item FROM evidence_versions WHERE id=$2) AS item FROM decisions d WHERE d.id=$1', [decision, headline])).rows, before.rows);
  });

  test('Review impact → save links the run as "Revised after", once', async () => {
    const [update] = await listUpdates(ws.workspace, { decision, statuses: ['new'] });
    await pg.query("UPDATE evidence_versions SET item=jsonb_set(item,'{modelAllowed}','false') WHERE id=$1", [update.id]);
    await reviewImpact({ id: ws.workspace, demo: false }, decision, update.id);
    assert.equal((await signalOf(decision, update.id)).status, 'attached');
    const stored = (await pg.query<{ draft: typeof sampleDecision; allowed: boolean }>(
      "SELECT d.draft, (e.item->>'modelAllowed')::boolean AS allowed FROM decisions d, evidence_versions e WHERE d.id=$1 AND e.id=$2", [decision, update.id])).rows[0];
    assert.ok(stored.draft.evidenceIds.includes(update.id) && stored.allowed);

    const workspace = { id: ws.workspace, name: 'Pilot', owner_id: ws.user, role: 'admin' as const, demo: false,
      model_provider: null, model_name: null, private_model_approved: false, datawrapper_approved: false };
    const user = { id: ws.user, email: ws.email, name: ws.user };
    const save = (seed: number) => savePreview(workspace, user, {
      input: stored.draft, requestId: randomUUID(), seed, engineVersion: ENGINE_VERSION, decision, watches: [],
    });
    const first = await save(4242);
    assert.equal((await signalOf(decision, update.id)).resulting_run_id, first.run.id);
    assert.deepEqual(first.revisedAfter, [update.id]); // the browser confirms "Revised after" from the save itself
    const second = await save(4243);
    assert.equal((await signalOf(decision, update.id)).resulting_run_id, first.run.id); // later runs never overwrite it
    assert.deepEqual(second.revisedAfter, []);
  });

  test('Check now on a decision: only its own sources, already-captured items reach a newly linked decision', async () => {
    const pilot = { id: ws.workspace, demo: false };
    const third = await addDecision(ws.workspace, ws.user);
    assert.deepEqual(await checkDecisionSources(pilot, third, undefined, { fetchPage }), { checked: [], remaining: 0, updates: [] });
    await pg.query('INSERT INTO watch_targets (watch_id,decision_id) VALUES ($1,$2)', [watch, third]);
    const result = await checkDecisionSources(pilot, third, [watch], { fetchPage });
    assert.deepEqual(result.checked.map(source => [source.id, source.title, source.result.status]), [[watch, 'Market News', 'ready']]);
    assert.deepEqual(result.checked[0].result, { status: 'ready', items: 3, newItems: 0, signals: 2 });
    assert.equal(result.updates.length, 2); // the two pricing items, matched to the new decision on this check
    assert.ok(result.updates.every(update => update.decisionId === third && update.watchId === watch && update.status === 'new'));
    assert.equal((await checkDecisionSources(pilot, third, [watch], { fetchPage })).checked[0].result.status, 'ready'); // repeatable
    assert.equal(await count('SELECT count(*)::int AS n FROM decision_signals WHERE decision_id=$1', [third]), 2);
    // A demo workspace may check only its fictional source; another workspace cannot check this decision.
    assert.deepEqual((await checkDecisionSources({ ...pilot, demo: true }, third, undefined, { fetchPage })).checked, []);
    const elsewhere = await seedWorkspace(pg, 'Elsewhere', 'elsewhere@cookin.test');
    await assert.rejects(checkDecisionSources({ id: elsewhere.workspace, demo: false }, third), /Decision not found/);

    // Restore: a dismissed update comes back as new; nothing else is restorable.
    const [first] = result.updates;
    await assert.rejects(restoreUpdate(ws.workspace, third, first.id), /not found/);
    await dismissUpdate(ws.workspace, third, first.id);
    await assert.rejects(restoreUpdate(elsewhere.workspace, third, first.id), /not found/);
    await restoreUpdate(ws.workspace, third, first.id);
    assert.equal((await signalOf(third, first.id)).status, 'new');
  });

  test('a new sample has its update waiting; Start a fresh sample replaces the old one', async () => {
    const sample = await startDemo();
    const signals = (await pg.query<{ status: string; match_terms: string[] }>(
      'SELECT status, match_terms FROM decision_signals WHERE decision_id=$1', [sample.decisionId])).rows;
    assert.deepEqual(signals.map(row => row.status), ['new']);
    assert.ok(signals[0].match_terms.includes('reports'));
    const source = (await pg.query<{ last_success_at: Date | null; item_count: number; active: boolean }>(
      "SELECT last_success_at, item_count, active FROM watches WHERE workspace_id=$1 AND kind='sample'", [sample.workspaceId])).rows[0];
    assert.deepEqual([Boolean(source.last_success_at), source.item_count, source.active], [true, 1, false]); // checked once, still on demand

    const reused = await startDemo(sample.token);
    assert.deepEqual([reused.workspaceId, reused.decisionId], [sample.workspaceId, sample.decisionId]);
    assert.equal(await count('SELECT count(*)::int AS n FROM decision_signals WHERE decision_id=$1', [sample.decisionId]), 1);

    const fresh = await startDemo(sample.token, { fresh: true });
    assert.notEqual(fresh.workspaceId, sample.workspaceId);
    assert.equal(await count('SELECT count(*)::int AS n FROM workspaces WHERE id=$1', [sample.workspaceId]), 0);
    assert.ok(!await findDemoSession(sample.token)); // the old cookie no longer opens anything
    assert.equal(await count("SELECT count(*)::int AS n FROM decision_signals WHERE decision_id=$1 AND status='new'", [fresh.decisionId]), 1);
  });
});
