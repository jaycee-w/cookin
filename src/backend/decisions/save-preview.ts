import { createHash } from 'node:crypto';
import { z } from 'zod';
import { decisionInput, id } from '../../shared/decision-schema';
import { ENGINE_VERSION, simulate } from '../../shared/simulation';
import { MAX_PENDING_WATCHES, pendingWatch } from '../../shared/watch-schema';
import { listPreviewEvidence } from '../evidence/evidence-store';
import { followSet, followSource, saveSource, type LibraryActor } from '../sources/source-library';
import { linkResultingRun, runRevisions } from '../sources/update-inbox';
import { CookinError } from '../infrastructure/http-error';
import { transaction } from '../infrastructure/postgres';
import { countDemoWrite } from '../workspaces/demo-sessions';
import type { Identity, Workspace } from '../workspaces/workspace-access';
import type { Run } from './decision-records';
import { validateForecastBasis } from './forecast-basis';

export const savePreviewInput = z.object({
  input: decisionInput,
  requestId: id,
  seed: z.number().int().min(0).max(0xffffffff),
  engineVersion: z.string().min(1).max(80),
  basedOn: id.optional(),
  decision: id.optional(),
  prior: id.optional(),
  watches: z.array(pendingWatch).max(MAX_PENDING_WATCHES),
});

export async function savePreview(workspace: Workspace, user: Identity, payload: z.infer<typeof savePreviewInput>) {
  const { input, requestId, seed, engineVersion, basedOn, watches, decision: decisionId, prior } = payload;
  if ((prior && !decisionId) || (decisionId && basedOn)) throw new CookinError('Choose an existing decision or a new decision based on an earlier one.');
  const requestHash = createHash('sha256').update(JSON.stringify({ input, seed, engineVersion, basedOn, watches, decision: decisionId, prior })).digest('hex');
  const lock = createHash('sha256').update(JSON.stringify([workspace.id, user.id, requestId.toLowerCase()])).digest().readBigInt64BE(0);
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lock.toString()]);
    const membership = (await client.query<{ role: Workspace['role'] }>(
      'SELECT role FROM workspace_members WHERE workspace_id=$1 AND email=$2 FOR SHARE', [workspace.id, user.email],
    )).rows[0];
    if (!membership) throw new CookinError('Workspace not found.', 404);
    const priorSave = (await client.query<Run & { preview_request_hash: string }>(
      'SELECT * FROM runs WHERE workspace_id=$1 AND author_id=$2 AND request_id=$3 AND preview_request_hash IS NOT NULL',
      [workspace.id, user.id, requestId],
    )).rows[0];
    if (priorSave) {
      const { preview_request_hash: savedHash, ...run } = priorSave;
      if (savedHash !== requestHash) throw new CookinError('An earlier version of this preview was already saved. Open it from the Decision library.', 409);
      return { decisionId: run.decision_id, run, revisedAfter: await runRevisions(client, run.id) };
    }

    if (engineVersion !== ENGINE_VERSION) {
      throw new CookinError('The simulation engine was updated. Preview the forecast again before saving.', 409);
    }
    if (workspace.demo && watches.some(watch => watch.kind !== 'existing')) {
      throw new CookinError('Use a signed-in team workspace to add live sources.', 403);
    }
    if (basedOn && !(await client.query('SELECT id FROM decisions WHERE workspace_id=$1 AND id=$2 FOR KEY SHARE', [workspace.id, basedOn])).rowCount) {
      throw new CookinError('The original decision is unavailable.', 404);
    }
    if (decisionId && !(await client.query('SELECT id FROM decisions WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [workspace.id, decisionId])).rowCount) {
      throw new CookinError('Decision not found.', 404);
    }
    if (prior && !(await client.query("SELECT id FROM runs WHERE workspace_id=$1 AND decision_id=$2 AND id=$3 AND status='complete' FOR KEY SHARE", [workspace.id, decisionId, prior])).rowCount) {
      throw new CookinError('The previous simulation is unavailable.', 404);
    }

    const uniqueEvidenceIds = [...new Set(input.evidenceIds)];
    const evidence = await listPreviewEvidence(workspace.id, uniqueEvidenceIds, client);
    if (evidence.length !== uniqueEvidenceIds.length) {
      throw new CookinError('One of the selected evidence items is unavailable or is an update that still needs review.', 409);
    }
    if (decisionId && (await client.query("SELECT 1 FROM decision_signals WHERE decision_id=$1 AND evidence_id=ANY($2::uuid[]) AND status='new'", [decisionId, uniqueEvidenceIds])).rowCount) {
      throw new CookinError('Review the new source update before saving this simulation.', 409);
    }
    validateForecastBasis(input, evidence);

    if (workspace.demo) await countDemoWrite(workspace.id, client);
    const decision = decisionId ? (await client.query<{ id: string }>(
      'UPDATE decisions SET draft=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id',
      [workspace.id, decisionId, JSON.stringify(input)],
    )).rows[0] : (await client.query<{ id: string }>(
      'INSERT INTO decisions (workspace_id,author_id,draft,based_on_id) VALUES ($1,$2,$3,$4) RETURNING id',
      [workspace.id, user.id, JSON.stringify(input), basedOn ?? null],
    )).rows[0];

    // Staged follows: existing sources, collections and new sources (host rules apply to every member).
    const actor: LibraryActor = { workspace: workspace.id, userId: user.id, role: membership.role, demo: workspace.demo };
    const existingWatches = [...new Set(watches.flatMap(watch => watch.kind === 'existing' ? [watch.watchId] : []))].sort();
    for (const watchId of existingWatches) await followSource(client, actor, watchId, decision.id);
    for (const watch of watches) {
      if (watch.kind === 'set') await followSet(client, actor, watch.setId, decision.id);
      if (watch.kind === 'new') await saveSource(client, actor, { ...watch.input, decisionIds: [decision.id], setIds: [] });
    }

    const result = simulate(input, seed);
    const savedRun = (await client.query<Run & { preview_request_hash?: string }>(
      "INSERT INTO runs (workspace_id,decision_id,author_id,request_id,input,evidence,engine_version,seed,status,result,preview_request_hash,prior_run_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'complete',$9,$10,$11) RETURNING *",
      [workspace.id, decision.id, user.id, requestId, JSON.stringify(input), JSON.stringify(evidence), ENGINE_VERSION, seed, JSON.stringify(result), requestHash, prior ?? null],
    )).rows[0];
    if (decisionId) await linkResultingRun(client, decision.id, savedRun.id, uniqueEvidenceIds);
    const { preview_request_hash: _hash, ...run } = savedRun;
    // The updates this run is "Revised after", so the browser can confirm it without reloading.
    return { decisionId: decision.id, run, revisedAfter: await runRevisions(client, run.id) };
  });
}
