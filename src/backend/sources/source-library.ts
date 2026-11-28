/**
 * The workspace's source library: sources (watches), collections and event
 * bundles (source sets), company context, and per-workspace host admission.
 *
 * Host rule: an admin who adds a source on a new host admits that host for the
 * workspace. Editors may add sources only on admitted hosts, globally allowed
 * hosts or from the curated catalog. Every fetch still passes the network
 * guards in source-network.ts (public-address pinning, size and redirect checks).
 */
import ipaddr from 'ipaddr.js';
import type { PoolClient } from 'pg';
import { catalogBundles } from '../../shared/source-catalog';
import { defaultFormat, type SourceSetInput, type WatchInput } from '../../shared/watch-schema';
import { CookinError } from '../infrastructure/http-error';
import { first, rows } from '../infrastructure/postgres';
import { hostAllowed } from '../infrastructure/source-network';
import { youtubeLocator } from './adapters/youtube';

/** Who is changing the library. */
export type LibraryActor = { workspace: string; userId: string; role: 'admin' | 'editor'; demo: boolean };

type Query = Pick<PoolClient, 'query'>;

const SOURCE_FIELDS = 'w.id, w.title, w.kind, w.format, w.locator, w.topics, w.cadence, w.active, w.analysis_allowed, ' +
  'w.connection_id, w.status, w.last_error, w.failure_count, w.next_refresh_at, w.last_checked_at, w.last_success_at, ' +
  'w.latest_item_at, w.item_count, w.new_item_count, w.coverage';

/** Sources with their direct decision links, set memberships and every decision they report to. */
export function listSources(workspace: string) {
  return rows<import('./source-types').Watch & { decision_ids: string[]; set_ids: string[]; target_ids: string[] }>(
    'SELECT ' + SOURCE_FIELDS + ', ' +
    'ARRAY(SELECT t.decision_id FROM watch_targets t WHERE t.watch_id=w.id) AS decision_ids, ' +
    'ARRAY(SELECT m.set_id FROM source_set_watches m WHERE m.watch_id=w.id) AS set_ids, ' +
    'ARRAY(SELECT e.decision_id FROM effective_watch_targets e WHERE e.watch_id=w.id) AS target_ids ' +
    'FROM watches w WHERE w.workspace_id=$1 ORDER BY w.title', [workspace],
  );
}
export type Source = Awaited<ReturnType<typeof listSources>>[number];

export function listSourceSets(workspace: string) {
  return rows<{ id: string; name: string; kind: 'collection' | 'event'; description: string; starts_on: string | null;
    ends_on: string | null; watch_ids: string[]; decision_ids: string[] }>(
    'SELECT s.id, s.name, s.kind, s.description, s.starts_on::text, s.ends_on::text, ' +
    'ARRAY(SELECT m.watch_id FROM source_set_watches m WHERE m.set_id=s.id) AS watch_ids, ' +
    'ARRAY(SELECT d.decision_id FROM source_set_decisions d WHERE d.set_id=s.id) AS decision_ids ' +
    'FROM source_sets s WHERE s.workspace_id=$1 ORDER BY s.name', [workspace],
  );
}
export type SourceSet = Awaited<ReturnType<typeof listSourceSets>>[number];

export async function workspaceHosts(workspace: string, client?: Query) {
  const sql = 'SELECT host FROM workspace_source_hosts WHERE workspace_id=$1 ORDER BY host';
  const found = client ? (await client.query<{ host: string }>(sql, [workspace])).rows : await rows<{ host: string }>(sql, [workspace]);
  return found.map(row => row.host);
}

/** Validates a source URL and returns its normalized host. */
export function sourceHost(locator: string) {
  const url = URL.parse(locator);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new CookinError('Use an HTTPS source URL without a port or credentials.');
  }
  const host = url.hostname.toLowerCase();
  if (ipaddr.isValid(host.replace(/^\[|\]$/g, '')) || !host.includes('.')) throw new CookinError('Use a source on a public domain name.');
  return host;
}

/** Applies the host rule; an admin's first source on a host admits it. */
export async function admitHost(client: Query, actor: LibraryActor, locator: string) {
  const host = sourceHost(locator);
  if (hostAllowed(host, await workspaceHosts(actor.workspace, client))) return host;
  if (actor.role !== 'admin') throw new CookinError(`Ask a workspace admin to add a source from ${host} first.`, 403);
  await client.query(
    'INSERT INTO workspace_source_hosts (workspace_id, host, admitted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
    [actor.workspace, host, actor.userId],
  );
  return host;
}

async function assertInWorkspace(client: Query, table: 'decisions' | 'source_sets' | 'watches', workspace: string, ids: string[], message: string) {
  if (!ids.length) return;
  const found = await client.query(`SELECT id FROM ${table} WHERE workspace_id=$1 AND id=ANY($2::uuid[])`, [workspace, ids]);
  if (found.rowCount !== ids.length) throw new CookinError(message);
}

/**
 * Creates or edits a source. Adding a locator the workspace already follows
 * reuses that source and only adds the new links, so a source is never duplicated.
 */
export async function saveSource(client: Query, actor: LibraryActor, input: WatchInput, existing?: string) {
  if (actor.demo) throw new CookinError('Use a signed-in team workspace to add live sources.', 403);
  // YouTube is read from www.youtube.com (globally allowed) or through a configured API key.
  if (input.kind === 'feed' || input.kind === 'publisher' || input.kind === 'json') await admitHost(client, actor, input.locator);
  if (input.kind === 'youtube') youtubeLocator(input.locator);
  if (input.kind === 'postgres' && !input.connectionId) throw new CookinError('Configure the source credential in Settings first.');
  if (input.connectionId && !(await client.query(
    'SELECT id FROM connections WHERE id=$1 AND workspace_id=$2 AND provider=$3 AND owner_id IS NULL FOR KEY SHARE',
    [input.connectionId, actor.workspace, input.kind],
  )).rowCount) throw new CookinError('Select a connection for this source type.');
  const decisionIds = [...new Set(input.decisionIds)];
  const setIds = [...new Set(input.setIds)];
  await assertInWorkspace(client, 'decisions', actor.workspace, decisionIds, 'Select decisions from this workspace.');
  await assertInWorkspace(client, 'source_sets', actor.workspace, setIds, 'Select collections from this workspace.');
  const locator = input.locator.trim();

  if (!existing) {
    // Serialize adds of the same locator so two simultaneous saves cannot both insert it.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actor.workspace + '\n' + input.kind + '\n' + locator]);
    const duplicate = (await client.query<{ id: string }>(
      'SELECT id FROM watches WHERE workspace_id=$1 AND kind=$2 AND locator=$3 AND connection_id IS NOT DISTINCT FROM $4 ' +
      'ORDER BY created_at LIMIT 1 FOR UPDATE', [actor.workspace, input.kind, locator, input.connectionId],
    )).rows[0];
    if (duplicate) {
      await linkSource(client, duplicate.id, decisionIds, setIds);
      return { id: duplicate.id, reused: true };
    }
  }

  const values = [actor.workspace, input.title, input.kind, locator, input.topics, input.cadence, input.connectionId, input.active,
    input.format ?? defaultFormat(input.kind), input.analysisAllowed];
  const saved = (await client.query<{ id: string }>(existing
    ? 'UPDATE watches SET title=$2, kind=$3, locator=$4, topics=$5, cadence=$6, connection_id=$7, active=$8, format=$9, ' +
      "analysis_allowed=$10, next_refresh_at=now(), lease_id=NULL, lease_until=NULL, status='ready' WHERE workspace_id=$1 AND id=$11 RETURNING id"
    : 'INSERT INTO watches (workspace_id, title, kind, locator, topics, cadence, connection_id, active, format, analysis_allowed) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
  existing ? [...values, existing] : values)).rows[0];
  if (!saved) throw new CookinError('Source not found.', 404);
  if (existing) {
    // An edit replaces the source's direct links and memberships with the form's selection.
    await client.query('DELETE FROM watch_targets WHERE watch_id=$1', [saved.id]);
    await client.query('DELETE FROM source_set_watches WHERE watch_id=$1', [saved.id]);
  }
  await linkSource(client, saved.id, decisionIds, setIds);
  return { id: saved.id, reused: false };
}

async function linkSource(client: Query, watch: string, decisionIds: string[], setIds: string[]) {
  await client.query('INSERT INTO watch_targets (watch_id, decision_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [watch, decisionIds]);
  await client.query('INSERT INTO source_set_watches (set_id, watch_id) SELECT unnest($2::uuid[]), $1 ON CONFLICT DO NOTHING', [watch, setIds]);
}

/** Links an existing source to a decision. Demo workspaces may follow only their fictional source. */
export async function followSource(client: Query, actor: LibraryActor, watch: string, decision: string) {
  const source = await client.query("SELECT id FROM watches WHERE workspace_id=$1 AND id=$2 AND (NOT $3::boolean OR kind='sample') FOR UPDATE",
    [actor.workspace, watch, actor.demo]);
  const target = await client.query('SELECT id FROM decisions WHERE workspace_id=$1 AND id=$2', [actor.workspace, decision]);
  if (!source.rowCount || !target.rowCount) throw new CookinError('Select a source and decision from this workspace.');
  await client.query('INSERT INTO watch_targets (watch_id, decision_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [watch, decision]);
  return { ok: true };
}

export async function saveSourceSet(client: Query, actor: LibraryActor, input: SourceSetInput, existing?: string) {
  if (actor.demo) throw new CookinError('Use a signed-in team workspace to create collections.', 403);
  const watchIds = [...new Set(input.watchIds)];
  const decisionIds = [...new Set(input.decisionIds)];
  await assertInWorkspace(client, 'watches', actor.workspace, watchIds, 'Select sources from this workspace.');
  await assertInWorkspace(client, 'decisions', actor.workspace, decisionIds, 'Select decisions from this workspace.');
  const event = input.kind === 'event';
  const values = [actor.workspace, input.name, input.kind, input.description, event ? input.startsOn : null, event ? input.endsOn : null];
  const saved = (await client.query<{ id: string }>(existing
    ? 'UPDATE source_sets SET name=$2, kind=$3, description=$4, starts_on=$5, ends_on=$6 WHERE workspace_id=$1 AND id=$7 RETURNING id'
    : 'INSERT INTO source_sets (workspace_id, name, kind, description, starts_on, ends_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
  existing ? [...values, existing] : [...values, actor.userId])).rows[0];
  if (!saved) throw new CookinError('Collection not found.', 404);
  await client.query('DELETE FROM source_set_watches WHERE set_id=$1', [saved.id]);
  await client.query('DELETE FROM source_set_decisions WHERE set_id=$1', [saved.id]);
  await client.query('INSERT INTO source_set_watches (set_id, watch_id) SELECT $1, unnest($2::uuid[])', [saved.id, watchIds]);
  await client.query('INSERT INTO source_set_decisions (set_id, decision_id) SELECT $1, unnest($2::uuid[])', [saved.id, decisionIds]);
  return { id: saved.id };
}

/** A decision follows every source in a collection, including sources added later. */
export async function followSet(client: Query, actor: LibraryActor, set: string, decision: string) {
  const found = await client.query('SELECT id FROM source_sets WHERE workspace_id=$1 AND id=$2 FOR KEY SHARE', [actor.workspace, set]);
  const target = await client.query('SELECT id FROM decisions WHERE workspace_id=$1 AND id=$2', [actor.workspace, decision]);
  if (!found.rowCount || !target.rowCount) throw new CookinError('Select a collection and decision from this workspace.');
  await client.query('INSERT INTO source_set_decisions (set_id, decision_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [set, decision]);
  return { ok: true };
}

/** Adds a curated event bundle as an event collection of (deduplicated) sources. */
export async function addCatalogBundle(client: Query, actor: LibraryActor, bundleId: string,
  options: { decisionIds: string[]; analysisAllowed: boolean; cadence: 'daily' | 'weekly' }) {
  const bundle = catalogBundles.find(item => item.id === bundleId);
  if (!bundle) throw new CookinError('Choose an event from the catalog.', 404);
  const watchIds: string[] = [];
  for (const source of bundle.sources) {
    const saved = await saveSource(client, actor, {
      title: source.title, kind: source.kind, format: source.format, locator: source.locator, topics: source.topics,
      cadence: options.cadence, active: true, connectionId: null, analysisAllowed: options.analysisAllowed, decisionIds: [], setIds: [],
    });
    watchIds.push(saved.id);
  }
  const existing = (await client.query<{ id: string }>(
    "SELECT id FROM source_sets WHERE workspace_id=$1 AND kind='event' AND name=$2 LIMIT 1", [actor.workspace, bundle.title],
  )).rows[0];
  if (existing) {
    await client.query('INSERT INTO source_set_watches (set_id, watch_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [existing.id, watchIds]);
    await client.query('INSERT INTO source_set_decisions (set_id, decision_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [existing.id, options.decisionIds]);
    return { id: existing.id, watchIds };
  }
  return { ...(await saveSourceSet(client, actor, {
    name: bundle.title, kind: 'event', description: bundle.description, startsOn: bundle.startsOn, endsOn: bundle.endsOn,
    watchIds, decisionIds: options.decisionIds,
  })), watchIds };
}

export type CompanyContext = { companyBrief: string; instructions: string; updatedAt: string | null };

export async function getCompanyContext(workspace: string): Promise<CompanyContext> {
  const row = await first<{ company_brief: string; instructions: string; updated_at: Date }>(
    'SELECT company_brief, instructions, updated_at FROM workspace_context WHERE workspace_id=$1', [workspace],
  );
  return { companyBrief: row?.company_brief ?? '', instructions: row?.instructions ?? '', updatedAt: row ? new Date(row.updated_at).toISOString() : null };
}

export async function saveCompanyContext(workspace: string, userId: string, input: { companyBrief: string; instructions: string }) {
  await rows(
    'INSERT INTO workspace_context (workspace_id, company_brief, instructions, updated_by) VALUES ($1,$2,$3,$4) ' +
    'ON CONFLICT (workspace_id) DO UPDATE SET company_brief=EXCLUDED.company_brief, instructions=EXCLUDED.instructions, ' +
    'updated_by=EXCLUDED.updated_by, updated_at=now()',
    [workspace, input.companyBrief, input.instructions, userId],
  );
  return { ok: true };
}
