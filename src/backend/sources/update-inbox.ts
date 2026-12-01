/**
 * The update inbox. A signal (`decision_signals` row) is one update for one
 * decision: new → reviewed | attached | dismissed. Updates reach chat or a
 * forecast only after review; dismissing one changes no draft or run.
 */
import type { PoolClient } from 'pg';
import { decisionInput, type DecisionInput, type Evidence, type EvidenceInput } from '../../shared/decision-schema';
import { toEvidence } from '../evidence/evidence-store';
import { CookinError } from '../infrastructure/http-error';
import { rows, transaction } from '../infrastructure/postgres';
import type { SourceFormat } from '../../shared/watch-schema';

export type UpdateTriage = { relevance: 'high' | 'medium' | 'low'; note: string; option: string | null; direction: 'supports' | 'contradicts' | 'unclear'; model: string };
export type UpdateStatus = 'new' | 'reviewed' | 'attached' | 'dismissed';

/** An update is its evidence plus the per-decision review state. */
export type Update = Evidence & {
  status: UpdateStatus;
  matchTerms: string[];
  triage: UpdateTriage | null;
  decisionId: string;
  decisionQuestion: string;
  watchId: string | null;
  watchTitle: string | null;
  watchFormat: SourceFormat | null;
  signaledAt: string;
  resultingRunId: string | null;
};

type UpdateRow = {
  id: string; item: EvidenceInput; imported_at: Date; status: UpdateStatus; match_terms: string[]; triage: UpdateTriage | null;
  decision_id: string; decision_question: string; watch_id: string | null; watch_title: string | null; watch_format: SourceFormat | null;
  created_at: Date; resulting_run_id: string | null;
};

export async function listUpdates(workspace: string, filter: { decision?: string; statuses?: UpdateStatus[]; limit?: number } = {}): Promise<Update[]> {
  const found = await rows<UpdateRow>(
    "SELECT e.id, e.item, e.imported_at, s.status, s.match_terms, s.triage, s.decision_id, d.draft->>'question' AS decision_question, " +
    'w.id AS watch_id, w.title AS watch_title, w.format AS watch_format, s.created_at, s.resulting_run_id ' +
    'FROM decision_signals s JOIN decisions d ON d.id=s.decision_id JOIN evidence_versions e ON e.id=s.evidence_id ' +
    'LEFT JOIN watches w ON w.id=e.watch_id ' +
    'WHERE d.workspace_id=$1 AND e.workspace_id=$1 AND (e.expires_at IS NULL OR e.expires_at>now()) ' +
    'AND ($2::uuid IS NULL OR s.decision_id=$2) AND ($3::text[] IS NULL OR s.status=ANY($3::text[])) ' +
    'ORDER BY s.created_at DESC, e.imported_at DESC LIMIT $4',
    [workspace, filter.decision ?? null, filter.statuses ?? null, filter.limit ?? 60],
  );
  return found.map(row => ({
    ...toEvidence(row), status: row.status, matchTerms: row.match_terms, triage: row.triage,
    decisionId: row.decision_id, decisionQuestion: row.decision_question ?? '', watchId: row.watch_id,
    watchTitle: row.watch_title, watchFormat: row.watch_format, signaledAt: new Date(row.created_at).toISOString(),
    resultingRunId: row.resulting_run_id,
  }));
}

async function lockedEvidence(client: PoolClient, workspace: string, evidence: string) {
  const found = (await client.query<{ item: EvidenceInput }>(
    'SELECT item FROM evidence_versions WHERE workspace_id=$1 AND id=$2 AND (expires_at IS NULL OR expires_at>now()) FOR UPDATE',
    [workspace, evidence],
  )).rows[0];
  if (!found) throw new CookinError('Update not found.', 404);
  return found.item;
}

async function setStatus(client: PoolClient, workspace: string, decision: string, evidence: string, status: UpdateStatus, from: UpdateStatus[]) {
  const updated = await client.query(
    'UPDATE decision_signals s SET status=$4, reviewed_at=now() FROM decisions d ' +
    'WHERE d.id=s.decision_id AND d.workspace_id=$1 AND s.decision_id=$2 AND s.evidence_id=$3 AND s.status=ANY($5::text[]) RETURNING s.evidence_id',
    [workspace, decision, evidence, status, from],
  );
  if (!updated.rowCount) throw new CookinError('Update not found.', 404);
}

/** Adds the evidence to the decision's saved draft so the next preview can use it. */
async function attachToDraft(client: PoolClient, workspace: string, decision: string, evidence: string) {
  const record = (await client.query<{ draft: DecisionInput }>(
    'SELECT draft FROM decisions WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [workspace, decision],
  )).rows[0];
  if (!record) throw new CookinError('Decision not found.', 404);
  const draft = { ...record.draft, evidenceIds: [...new Set([...record.draft.evidenceIds, evidence])] };
  await client.query('UPDATE decisions SET draft=$3, updated_at=now() WHERE workspace_id=$1 AND id=$2',
    [workspace, decision, JSON.stringify(decisionInput.parse(draft))]);
}

const headlineOnly = (item: EvidenceInput) => item.coverage === 'metadata' || !item.excerpts.length;
const HEADLINE_ONLY = 'This update has only a headline. Add supporting text before using it as evidence.';

/** "Add as evidence" (attached) or a plain review (reviewed). */
export function reviewUpdate(workspace: string, decision: string, evidence: string, status: 'reviewed' | 'attached') {
  return transaction(async client => {
    const item = await lockedEvidence(client, workspace, evidence);
    if (status === 'attached' && headlineOnly(item)) throw new CookinError(HEADLINE_ONLY);
    // A plain review never demotes an update that is already attached to the draft.
    await setStatus(client, workspace, decision, evidence, status,
      status === 'attached' ? ['new', 'reviewed', 'attached', 'dismissed'] : ['new', 'reviewed', 'dismissed']);
    if (status === 'attached') await attachToDraft(client, workspace, decision, evidence);
    return { ok: true };
  });
}

/**
 * "Review impact": in one transaction, allow Cookin AI to read this update,
 * mark it attached and add it to the decision draft. The browser then opens a
 * Thinking chat about it. Demo workspaces keep AI permission off.
 */
export function reviewImpact(workspace: { id: string; demo: boolean }, decision: string, evidence: string) {
  return transaction(async client => {
    const item = await lockedEvidence(client, workspace.id, evidence);
    if (headlineOnly(item)) throw new CookinError(HEADLINE_ONLY);
    await setStatus(client, workspace.id, decision, evidence, 'attached', ['new', 'reviewed', 'attached', 'dismissed']);
    if (!workspace.demo) {
      await client.query("UPDATE evidence_versions SET item=jsonb_set(item, '{modelAllowed}', 'true'::jsonb) WHERE workspace_id=$1 AND id=$2",
        [workspace.id, evidence]);
    }
    await attachToDraft(client, workspace.id, decision, evidence);
    return { ok: true, decision, evidence };
  });
}

/** Hides an update from this decision. Nothing else changes. */
export function dismissUpdate(workspace: string, decision: string, evidence: string) {
  return transaction(async client => {
    await setStatus(client, workspace, decision, evidence, 'dismissed', ['new', 'reviewed']);
    return { ok: true };
  });
}

/** Brings a dismissed update back to the inbox as new. Nothing else changes. */
export function restoreUpdate(workspace: string, decision: string, evidence: string) {
  return transaction(async client => {
    await setStatus(client, workspace, decision, evidence, 'new', ['dismissed']);
    return { ok: true };
  });
}

/**
 * Decision memory: the first saved run that includes a reviewed update records
 * it as "Revised after". Later runs never overwrite the link.
 */
export async function linkResultingRun(client: PoolClient, decision: string, run: string, evidenceIds: string[]) {
  if (!evidenceIds.length) return;
  await client.query(
    "UPDATE decision_signals SET resulting_run_id=$2 WHERE decision_id=$1 AND evidence_id=ANY($3::uuid[]) " +
    "AND status IN ('reviewed','attached') AND resulting_run_id IS NULL",
    [decision, run, evidenceIds],
  );
}

/** The updates a saved run is recorded as "Revised after" (evidence IDs). */
export async function runRevisions(client: PoolClient, run: string) {
  return (await client.query<{ evidence_id: string }>(
    'SELECT evidence_id FROM decision_signals WHERE resulting_run_id=$1 ORDER BY created_at', [run],
  )).rows.map(row => row.evidence_id);
}
