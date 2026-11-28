import { randomUUID } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { XMLParser } from 'fast-xml-parser';
import pg, { type PoolClient } from 'pg';
import { z } from 'zod';
import type { EvidenceInput } from '../../shared/decision-schema';
import { sampleEvidence } from '../../shared/packaging-sample';
import { watchInput } from '../../shared/watch-schema';
import { first, rows, transaction } from '../infrastructure/postgres';
import { connectionSecret, type Connection } from '../integrations/provider-connections';
import { parsePublishedAt, reviewableText, storeEvidence, stripMarkup } from './evidence-store';
import { allowedHosts, providerFetch, publicAddress, sourcePage } from '../infrastructure/source-network';

type Watch = {
  id: string; workspace_id: string; connection_id: string | null;
  title: string; kind: z.infer<typeof watchInput>['kind'] | 'sample'; locator: string; topics: string[];
  cadence: 'daily' | 'weekly'; active: boolean; next_refresh_at: Date; last_success_at: Date | null;
  status: string; last_error: string | null; decision_ids: string[];
};

export function listWatches(workspace: string) {
  return rows<Watch>(
    'SELECT w.*, ARRAY(SELECT t.decision_id FROM watch_targets t WHERE t.watch_id=w.id) AS decision_ids FROM watches w WHERE workspace_id=$1 ORDER BY title',
    [workspace],
  );
}

export async function saveWatch(workspace: string, input: z.infer<typeof watchInput>, existing?: string) {
  return transaction(client => saveWatchInTransaction(client, workspace, input, existing));
}

export async function saveWatchInTransaction(client: PoolClient, workspace: string, input: z.infer<typeof watchInput>, existing?: string) {
  if (input.kind === 'feed' || input.kind === 'publisher' || input.kind === 'json') {
    const url = URL.parse(input.locator);
    if (!url || url.protocol !== 'https:' || !allowedHosts().includes(url.hostname) || url.port || url.username || url.password) {
      throw new Error('Use a source URL on an approved HTTPS host.');
    }
  }
  if (['youtube', 'postgres'].includes(input.kind) && !input.connectionId) throw new Error('Configure the source credential in Settings first.');
  if (input.kind === 'youtube') youtubeLocator(input.locator);
  if (input.connectionId && !(await client.query(
    'SELECT id FROM connections WHERE id=$1 AND workspace_id=$2 AND provider=$3 AND owner_id IS NULL FOR KEY SHARE',
    [input.connectionId, workspace, input.kind],
  )).rowCount) throw new Error('Select a connection for this source type.');
  const ids = [...new Set(input.decisionIds)];
  const matched = await client.query('SELECT id FROM decisions WHERE workspace_id=$1 AND id=ANY($2::uuid[])', [workspace, ids]);
  if (matched.rowCount !== ids.length) throw new Error('Select decisions from this workspace.');
  const values = [workspace, input.title, input.kind, input.locator, input.topics, input.cadence, input.connectionId, input.active];
  const saved = await client.query<{ id: string }>(existing
    ? "UPDATE watches SET title=$2,kind=$3,locator=$4,topics=$5,cadence=$6,connection_id=$7,active=$8,next_refresh_at=now(),lease_id=NULL,lease_until=NULL,status='ready' WHERE workspace_id=$1 AND id=$9 RETURNING id"
    : 'INSERT INTO watches (workspace_id,title,kind,locator,topics,cadence,connection_id,active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
  existing ? [...values, existing] : values);
  const watch = saved.rows[0];
  if (!watch) throw new Error('Watch not found.');
  if (existing) await client.query('DELETE FROM watch_targets WHERE watch_id=$1', [watch.id]);
  await client.query('INSERT INTO watch_targets (watch_id,decision_id) SELECT $1,unnest($2::uuid[])', [watch.id, ids]);
  return watch;
}

export async function followWatch(workspace: string, watch: string, decision: string) {
  return transaction(client => followWatchInTransaction(client, workspace, watch, decision));
}

export async function followWatchInTransaction(client: PoolClient, workspace: string, watch: string, decision: string, sampleOnly = false) {
  const source = await client.query("SELECT id FROM watches WHERE workspace_id=$1 AND id=$2 AND (NOT $3::boolean OR kind='sample') FOR UPDATE",
    [workspace, watch, sampleOnly]);
  const target = await client.query('SELECT id FROM decisions WHERE workspace_id=$1 AND id=$2', [workspace, decision]);
  if (!source.rowCount || !target.rowCount) throw new Error('Select a watch and decision from this workspace.');
  await client.query('INSERT INTO watch_targets (watch_id,decision_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [watch, decision]);
  return { ok: true };
}

function link(value: unknown, base: string) {
  if (typeof value !== 'string' || !value.trim()) return base;
  try { const url = new URL(value, base); return url.protocol === 'https:' ? url.href : base; } catch { return base; }
}
function item(watch: Watch, externalId: string, title: string, url: string, text: string, date: unknown, locator = 'Publisher excerpt'): EvidenceInput {
  const excerpt = reviewableText(text).slice(0, 1100);
  return {
    sourceKey: (watch.id + ':' + externalId).slice(0, 700), title: title.trim().slice(0, 240) || watch.title,
    origin: url.slice(0, 700), kind: 'market', coverage: excerpt ? 'excerpt' : 'metadata',
    excerpts: excerpt ? [{ locator, text: excerpt }] : [], publishedAt: parsePublishedAt(date), modelAllowed: false,
  };
}

export function feedItems(watch: Watch, xml: string, url: string) {
  const parser = new XMLParser({ ignoreAttributes: false, processEntities: false, parseTagValue: false });
  const data = parser.parse(xml);
  const entries = data.rss?.channel?.item ?? data.feed?.entry;
  if (!data.rss?.channel && !data.feed) throw new Error('The URL did not return an RSS or Atom feed.');
  return [entries ?? []].flat().slice(0, 15).map(entry => {
    const candidate = Array.isArray(entry.link) ? entry.link.find((l: Record<string, string>) => l['@_rel'] === 'alternate') ?? entry.link[0] : entry.link;
    const urlValue = link(candidate?.['@_href'] ?? candidate, url);
    const description = entry.description ?? entry.summary ?? entry['itunes:summary'] ?? '';
    const transcript = entry['podcast:transcript'];
    const transcriptRef = Array.isArray(transcript) ? transcript[0]?.['@_url'] : transcript?.['@_url'];
    const excerpts = typeof description === 'object' ? description['#text'] ?? '' : String(description);
    const source = item(watch, String(entry.guid?.['#text'] ?? entry.guid ?? entry.id ?? urlValue),
      stripMarkup(String(entry.title?.['#text'] ?? entry.title ?? watch.title)), urlValue, stripMarkup(excerpts),
      entry.pubDate ?? entry.published ?? entry.updated, transcript || entry['itunes:duration'] ? 'Episode show notes' : 'Feed excerpt');
    const transcriptUrl = link(transcriptRef, url);
    if (transcriptUrl !== url && transcriptUrl.length <= 700) source.transcriptUrl = transcriptUrl;
    return source;
  });
}

const externalItems = z.object({ items: z.array(z.object({
  id: z.union([z.string(), z.number()]), title: z.string(), url: z.string().optional(),
  text: z.string().optional(), publishedAt: z.string().optional(),
})).max(200) });

async function postgresItems(watch: Watch, connection: Connection) {
  const destination = new URL(connectionSecret(connection).token);
  const hosts = (process.env.COOKIN_POSTGRES_HOSTS ?? '').split(',').map(host => host.trim());
  const view = connection.configuration.view;
  if (!['postgresql:', 'postgres:'].includes(destination.protocol) || !hosts.includes(destination.hostname) ||
    !/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(view) || (destination.port && destination.port !== '5432')) {
    throw new Error('Configure an approved PostgreSQL host and schema-qualified view.');
  }
  const address = await publicAddress(destination.hostname);
  const client = new pg.Client({
    host: address.address, port: 5432, ssl: { rejectUnauthorized: true, servername: destination.hostname },
    database: decodeURIComponent(destination.pathname.slice(1)), user: decodeURIComponent(destination.username),
    password: decodeURIComponent(destination.password), connectionTimeoutMillis: 6000, statement_timeout: 6000,
  });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    // The identifier is constrained to schema.view and quoted. Values never become SQL text.
    const quoted = view.split('.').map(part => '"' + part + '"').join('.');
    const response = await client.query('SELECT id,title,url,text,published_at::text AS "publishedAt" FROM ' + quoted + ' ORDER BY published_at DESC LIMIT 15');
    return externalItems.parse({ items: response.rows.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null))) }).items.map(entry =>
      item(watch, String(entry.id), entry.title, entry.url ? link(entry.url, '') : '', entry.text ?? '', entry.publishedAt, view));
  } finally { await client.end(); }
}

export function youtubeLocator(value: string) {
  let locator = value;
  if (value.startsWith('https://')) {
    const url = new URL(value);
    if (!['www.youtube.com', 'youtube.com'].includes(url.hostname) || url.username || url.password || url.port) {
      throw new Error('Use a YouTube channel or playlist URL.');
    }
    const [type, channel] = url.pathname.split('/').filter(Boolean);
    locator = url.searchParams.get('list') || (type === 'channel' && channel?.startsWith('UC') ? channel :
      type?.startsWith('@') ? decodeURIComponent(type) : '');
  }
  if (!/^(?:@[\p{L}\p{M}\p{N}_.-]+|[a-zA-Z0-9_-]+)$/u.test(locator)) {
    throw new Error('Use a YouTube handle, channel ID, or playlist URL.');
  }
  return locator;
}

async function youtubeItems(watch: Watch, token: string) {
  const base = 'https://www.googleapis.com/youtube/v3/';
  let locator = youtubeLocator(watch.locator);
  const params = new URLSearchParams({ key: token, part: 'contentDetails' });
  if (locator.startsWith('UC') || locator.startsWith('@')) {
    params.set(locator.startsWith('@') ? 'forHandle' : 'id', locator);
    const channel = await providerFetch<{ items: { contentDetails: { relatedPlaylists: { uploads: string } } }[] }>(base + 'channels?' + params);
    locator = channel.items[0]?.contentDetails.relatedPlaylists.uploads ?? '';
  }
  if (!locator || !/^[a-zA-Z0-9_-]+$/.test(locator)) throw new Error('YouTube channel or playlist could not be resolved.');
  const result = await providerFetch<{ items: { snippet: { title: string }; contentDetails: { videoId: string; videoPublishedAt?: string } }[] }>(
    base + 'playlistItems?' + new URLSearchParams({ key: token, playlistId: locator, part: 'snippet,contentDetails', maxResults: '15' }),
  );
  return result.items.map(({ snippet, contentDetails }) => item(watch, contentDetails.videoId, snippet.title,
    'https://www.youtube.com/watch?v=' + contentDetails.videoId, '', contentDetails.videoPublishedAt));
}

async function fetchItems(watch: Watch) {
  if (watch.kind === 'sample') return [sampleEvidence[2]];
  const connection = watch.connection_id
    ? await first<Connection>('SELECT * FROM connections WHERE id=$1 AND workspace_id=$2 AND provider=$3', [watch.connection_id, watch.workspace_id, watch.kind])
    : undefined;
  const token = connection ? connectionSecret(connection).token : undefined;
  if (watch.kind === 'json' && connection && new URL(watch.locator).hostname !== connection.configuration.host) {
    throw new Error('The selected token is restricted to its configured host.');
  }
  if (watch.kind === 'postgres' && connection) return postgresItems(watch, connection);
  if (watch.kind === 'youtube' && token) return youtubeItems(watch, token);
  if (watch.kind === 'bluesky') {
    if (!/^(?:did:[a-z0-9:]+|[a-z0-9.-]+)$/i.test(watch.locator)) throw new Error('Enter a public Bluesky handle.');
    const page = await sourcePage('https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?' +
      new URLSearchParams({ actor: watch.locator, limit: '12', filter: 'posts_no_replies' }));
    const result = JSON.parse(page.body) as { feed: { post: { uri: string; author: { handle: string }; record: { text: string; createdAt: string } } }[] };
    return result.feed.slice(0, 12).map(({ post }) => item(watch, post.uri, post.record.text.slice(0, 90),
      'https://bsky.app/profile/' + post.author.handle + '/post/' + post.uri.split('/').at(-1),
      post.record.text, post.record.createdAt, 'Public Bluesky post'));
  }
  if (watch.kind === 'postgres' || watch.kind === 'youtube') throw new Error('Reconnect this source in Settings.');
  const page = await sourcePage(watch.locator, token);
  if (watch.kind === 'feed') return feedItems(watch, page.body, page.url);
  if (watch.kind === 'json') {
    return externalItems.parse(JSON.parse(page.body)).items.slice(0, 15).map(entry => item(watch, String(entry.id), entry.title, link(entry.url, page.url), entry.text ?? '', entry.publishedAt));
  }
  const doc = new JSDOM(page.body, { url: page.url }).window.document;
  const seen = new Set<string>();
  return Array.from(doc.querySelectorAll<HTMLAnchorElement>('main a[href]')).flatMap(anchor => {
    const origin = link(anchor.getAttribute('href'), page.url);
    const title = reviewableText(anchor.querySelector('h2,h3,h4')?.textContent ?? anchor.textContent ?? '');
    if (new URL(origin).hostname !== new URL(page.url).hostname || origin === page.url || seen.has(origin) || title.length < 24) return [];
    seen.add(origin);
    return [item(watch, origin, title, origin, '', (anchor.querySelector('time') ?? anchor.closest('article')?.querySelector('time'))?.dateTime)];
  }).slice(0, 15);
}

export function matchesTopics(evidence: EvidenceInput, topics: string[]) {
  const text = [evidence.title, ...evidence.excerpts.map(value => value.text)].join(' ').toLowerCase();
  return !topics.length || topics.some(topic => text.includes(topic.toLowerCase()));
}

export async function refreshWatch(id: string, workspace?: string) {
  const lease = randomUUID();
  const watch = await first<Watch>(
    'UPDATE watches SET status=\'refreshing\',lease_id=$2,lease_until=now()+interval \'5 minutes\' ' +
    'WHERE id=$1 AND ($3::uuid IS NULL OR workspace_id=$3) AND (lease_until IS NULL OR lease_until<now()) ' +
    'AND ($3::uuid IS NOT NULL OR (active AND next_refresh_at<=now())) RETURNING *',
    [id, lease, workspace ?? null],
  );
  if (!watch) return;
  try {
    const items = await fetchItems(watch);
    await transaction(async client => {
      if (!(await client.query('SELECT id FROM watches WHERE id=$1 AND lease_id=$2 FOR UPDATE', [id, lease])).rowCount) return;
      for (const value of items) {
        const expiry = watch.kind === 'youtube' ? new Date(Date.now() + 7 * 86400000) : undefined;
        const saved = await storeEvidence(client, watch.workspace_id, value, id, expiry);
        if (!matchesTopics(value, watch.topics)) continue;
        await client.query('INSERT INTO decision_signals (decision_id,evidence_id) SELECT decision_id,$2 FROM watch_targets WHERE watch_id=$1 ON CONFLICT DO NOTHING', [id, saved.id]);
      }
      await client.query(
        'UPDATE watches SET status=\'ready\', last_error=NULL, last_success_at=now(), lease_id=NULL, lease_until=NULL, cursor=$2, ' +
        "next_refresh_at=now()+CASE WHEN cadence='daily' THEN interval '1 day' ELSE interval '7 days' END WHERE id=$1",
        [id, JSON.stringify({ count: items.length, latest: items[0]?.sourceKey })],
      );
    });
  } catch (error) {
    const message = error instanceof Error && ['Error', 'TypeError'].includes(error.name) ? error.message.slice(0, 200) : 'The source returned an unsupported response.';
    await rows("UPDATE watches SET status='failed',last_error=$3,lease_id=NULL,lease_until=NULL,next_refresh_at=now()+interval '1 hour' WHERE id=$1 AND lease_id=$2", [id, lease, message]);
  }
}

export async function dueWatches() {
  await rows("DELETE FROM evidence_versions WHERE expires_at < now() AND watch_id IN (SELECT id FROM watches WHERE kind='youtube')");
  await rows('DELETE FROM pending_actions WHERE expires_at<now()');
  return rows<{ id: string }>('SELECT id FROM watches WHERE active AND next_refresh_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_refresh_at LIMIT 40');
}
