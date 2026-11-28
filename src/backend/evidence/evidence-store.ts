import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { evidenceInput, type Evidence, type EvidenceInput } from '../../shared/decision-schema';
import { transcriptExcerpts } from '../../shared/text-excerpts';
import { sourcePage } from '../infrastructure/source-network';
import { rows } from '../infrastructure/postgres';

type EvidenceRow = { id: string; item: EvidenceInput; imported_at: Date | string };
const EVIDENCE_FIELDS = 'id, item, imported_at';

export function toEvidence(row: EvidenceRow): Evidence {
  const item = row.item;
  const transcript = item.excerpts.find(excerpt => excerpt.locator === 'Publisher transcript link' && excerpt.text.startsWith('https://'));
  const excerpts = transcript ? item.excerpts.filter(excerpt => excerpt !== transcript) : item.excerpts;
  return {
    ...item, id: row.id, imported_at: new Date(row.imported_at).toISOString(),
    ...(transcript ? { transcriptUrl: item.transcriptUrl ?? transcript.text, excerpts, coverage: excerpts.length ? item.coverage : 'metadata' } : {}),
  };
}

export function reviewableText(text: string) {
  return text.replace(/\s+/g, ' ').trim();
}

export function parsePublishedAt(value: unknown) {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function stripMarkup(markup: string) {
  const doc = new JSDOM(markup).window.document;
  doc.querySelectorAll('script, style, template, noscript, iframe').forEach(node => node.remove());
  return reviewableText(doc.body.textContent ?? '');
}

export async function previewWeb(url: string, hosts: readonly string[] = []): Promise<EvidenceInput> {
  const page = await sourcePage(url, { hosts });
  return parseWebEvidence(page.body, page.url);
}

export function parseWebEvidence(body: string, url: string): EvidenceInput {
  if (/\.(?:vtt|srt)$/i.test(new URL(url).pathname) || body.trimStart().startsWith('WEBVTT')) {
    const excerpts = transcriptExcerpts(body);
    if (!excerpts.length) throw new Error('The publisher transcript does not contain readable cues.');
    return {
      title: new URL(url).pathname.split('/').at(-1)?.slice(0, 240) || 'Publisher transcript',
      origin: url, sourceKey: url, kind: 'market', coverage: 'transcript', modelAllowed: false, excerpts,
    };
  }
  const document = new JSDOM(body, { url }).window.document;
  const publishedAt = parsePublishedAt(document.querySelector<HTMLMetaElement>('meta[property="article:published_time"]')?.content);
  const article = new Readability(document).parse();
  const text = reviewableText(article?.textContent ?? '');
  if (text.length < 80) throw new Error('A readable excerpt is unavailable. Paste or upload material you can use.');
  return {
    title: (article?.title || document.title || new URL(url).hostname).slice(0, 240),
    origin: url, sourceKey: url, kind: 'market', coverage: 'excerpt', modelAllowed: false,
    publishedAt: publishedAt ?? undefined,
    excerpts: [{ locator: 'Article excerpt', text: text.slice(0, 1500) }],
  };
}

export async function storeEvidence(client: PoolClient, workspace: string, raw: EvidenceInput, watchId?: string, expires?: Date) {
  const item = evidenceInput.parse(raw);
  if (item.coverage !== 'metadata' && !item.excerpts.length) throw new Error('Select at least one excerpt.');
  if (Buffer.byteLength(JSON.stringify(item)) > 180000) throw new Error('Select a smaller set of evidence excerpts.');
  const hash = createHash('sha256').update(JSON.stringify({ ...item, modelAllowed: undefined })).digest('hex');
  const values = [workspace, item.sourceKey, hash, JSON.stringify(item), watchId ?? null, expires ?? null];
  const result = await client.query<EvidenceRow>(
    'INSERT INTO evidence_versions (workspace_id, source_key, content_hash, item, watch_id, expires_at) VALUES ($1,$2,$3,$4,$5,$6) ' +
    'ON CONFLICT (workspace_id, source_key, content_hash) DO NOTHING RETURNING ' + EVIDENCE_FIELDS,
    values,
  );
  if (result.rows[0]) return toEvidence(result.rows[0]);
  if (expires) await client.query('UPDATE evidence_versions SET expires_at=$4 WHERE workspace_id=$1 AND source_key=$2 AND content_hash=$3', [...values.slice(0, 3), expires]);
  const existing = await client.query<EvidenceRow>(
    'SELECT ' + EVIDENCE_FIELDS + ' FROM evidence_versions WHERE workspace_id=$1 AND source_key=$2 AND content_hash=$3', values.slice(0, 3),
  );
  return toEvidence(existing.rows[0]);
}

export async function listEvidence(workspace: string, ids?: string[]) {
  if (ids?.length === 0) return [];
  const filter = ids ? ' AND id=ANY($2::uuid[])' : '';
  const items = await rows<EvidenceRow>('SELECT ' + EVIDENCE_FIELDS + ' FROM evidence_versions WHERE workspace_id=$1' +
    ' AND (expires_at IS NULL OR expires_at>now())' + filter + ' ORDER BY imported_at DESC LIMIT 200',
  ids ? [workspace, ids] : [workspace]);
  return items.map(toEvidence);
}

export async function listPreviewEvidence(workspace: string, ids?: string[], client?: PoolClient) {
  if (ids?.length === 0) return [];
  const filter = ids ? ' AND e.id=ANY($2::uuid[])' : '';
  const lock = client ? ' FOR KEY SHARE OF e' : '';
  const sql = 'SELECT e.id,e.item,e.imported_at FROM evidence_versions e WHERE e.workspace_id=$1 ' +
    "AND (e.expires_at IS NULL OR e.expires_at>now()) AND e.item->>'coverage'<>'metadata' " +
    'AND (e.watch_id IS NULL OR EXISTS (' +
    'SELECT 1 FROM decision_signals s JOIN decisions d ON d.id=s.decision_id ' +
    "WHERE s.evidence_id=e.id AND d.workspace_id=e.workspace_id AND s.status IN ('reviewed','attached')))" +
    filter + ' ORDER BY e.imported_at DESC LIMIT 200' + lock;
  const params = ids ? [workspace, ids] : [workspace];
  const items = client ? (await client.query<EvidenceRow>(sql, params)).rows : await rows<EvidenceRow>(sql, params);
  return items.map(toEvidence).filter(item => item.coverage !== 'metadata');
}
