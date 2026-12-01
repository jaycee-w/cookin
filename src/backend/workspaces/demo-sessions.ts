import type { PoolClient } from 'pg';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sampleDecision, sampleEvidence, sampleOutcomeEvidence, sampleResult, sampleSeed } from '../../shared/packaging-sample';
import { ENGINE_VERSION } from '../../shared/simulation';
import { databaseConfigured, first, rows, transaction } from '../infrastructure/postgres';
import { CookinError } from '../infrastructure/http-error';
import { storeEvidence } from '../evidence/evidence-store';
import { refreshWatch } from '../sources/source-refresh';

export const demoCookie = 'cookin_demo';
export const demoActor = { id: 'cookin-demo', email: 'demo@cookin.invalid', name: 'Demo PM' };
const demoLifetime = 86400;
const sessionHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function findDemoSession(token?: string, workspaceId?: string) {
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !databaseConfigured()) return null;
  return first<{ workspace_id: string; expires_at: Date }>(
    'SELECT workspace_id,expires_at FROM demo_sessions WHERE token_hash=$1 AND expires_at>now() AND ($2::uuid IS NULL OR workspace_id=$2)',
    [sessionHash(token), workspaceId ?? null],
  );
}

/**
 * The sample's fictional source has already been checked once when a visitor
 * arrives, so its update is waiting on the decision page. This runs the normal
 * refresh (no network: the sample adapter returns a fixed item) and only for a
 * sample source that has never been checked.
 */
async function deliverSampleUpdate(workspaceId: string) {
  const watch = await first<{ id: string }>(
    "SELECT id FROM watches WHERE workspace_id=$1 AND kind='sample' AND last_checked_at IS NULL LIMIT 1", [workspaceId],
  );
  if (!watch) return;
  try {
    await refreshWatch(watch.id, { workspace: workspaceId });
  } catch (error) {
    // The sample still opens; Check now on the decision page delivers the update instead.
    console.error('Could not check the sample source', error);
  }
}

/**
 * Opens this browser's sample workspace, or a new one. `fresh` discards the
 * browser's current sample (deleting that workspace) and starts a clean one.
 */
export async function startDemo(token?: string, options: { fresh?: boolean } = {}) {
  if (!databaseConfigured()) throw new CookinError('The sample workspace is currently unavailable.', 503);
  const existing = await findDemoSession(token);
  if (existing && !options.fresh) {
    const decision = await first<{ id: string }>('SELECT id FROM decisions WHERE workspace_id=$1 ORDER BY created_at LIMIT 1', [existing.workspace_id]);
    if (decision) {
      await deliverSampleUpdate(existing.workspace_id);
      return { token: token!, expires: existing.expires_at, workspaceId: existing.workspace_id, decisionId: decision.id };
    }
  }

  const secret = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + demoLifetime * 1000);
  const session = await transaction(async client => {
    // Serialize allocation so simultaneous public visitors cannot exceed the capacity limit.
    await client.query('SELECT pg_advisory_xact_lock(177001)');
    // Starting over frees this browser's previous sample (the cascade removes its decisions, runs and session).
    if (existing) await client.query('DELETE FROM workspaces WHERE id=$1', [existing.workspace_id]);
    const capacity = (await client.query<{ full: boolean }>('SELECT count(*) >= 200 AS full FROM demo_sessions WHERE expires_at>now()')).rows[0];
    if (capacity.full) throw new CookinError('All sample workspaces are in use. Try the quick walkthrough below.', 429);

    const workspaceId = (await client.query<{ id: string }>(
      'INSERT INTO workspaces (name,owner_id) VALUES ($1,$2) RETURNING id', ['Packaging demo', demoActor.id],
    )).rows[0].id;
    await client.query("INSERT INTO workspace_members (workspace_id,email,role) VALUES ($1,$2,'admin')", [workspaceId, demoActor.email]);
    const evidence = [];
    for (const item of sampleEvidence.slice(0, 2)) evidence.push(await storeEvidence(client, workspaceId, item));
    await storeEvidence(client, workspaceId, sampleOutcomeEvidence);

    const draft = { ...sampleDecision, evidenceIds: evidence.map(item => item.id) };
    const decisionId = (await client.query<{ id: string }>(
      'INSERT INTO decisions (workspace_id,author_id,draft) VALUES ($1,$2,$3) RETURNING id',
      [workspaceId, demoActor.id, JSON.stringify(draft)],
    )).rows[0].id;
    // Give the original forecast a past horizon so the sample outcome can be reviewed today.
    await client.query(
      "INSERT INTO runs (workspace_id,decision_id,author_id,request_id,input,evidence,engine_version,seed,status,result,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'complete',$9,now()-interval '6 months')",
      [workspaceId, decisionId, demoActor.id, randomUUID(), JSON.stringify(draft), JSON.stringify(evidence), ENGINE_VERSION, sampleSeed, JSON.stringify(sampleResult)],
    );

    const watchId = (await client.query<{ id: string }>(
      "INSERT INTO watches (workspace_id,title,kind,locator,topics,cadence,active) VALUES ($1,'Fieldwork release notes','sample','sample-market',ARRAY['reports'],'weekly',false) RETURNING id",
      [workspaceId],
    )).rows[0].id;
    await client.query('INSERT INTO watch_targets (watch_id,decision_id) VALUES ($1,$2)', [watchId, decisionId]);
    await client.query('INSERT INTO demo_sessions (workspace_id,token_hash,expires_at) VALUES ($1,$2,$3)', [workspaceId, sessionHash(secret), expires]);
    return { token: secret, expires, workspaceId, decisionId };
  });
  await deliverSampleUpdate(session.workspaceId);
  return session;
}

export async function countDemoWrite(workspace: string, client?: PoolClient) {
  const sql = 'UPDATE demo_sessions SET writes_remaining=writes_remaining-1 WHERE workspace_id=$1 AND expires_at>now() AND writes_remaining>0 RETURNING workspace_id';
  const result = client ? (await client.query(sql, [workspace])).rows[0] : await first(sql, [workspace]);
  if (!result) throw new CookinError('This sample workspace expired or reached its edit limit.', 429);
}

export async function deleteExpiredDemos() {
  await rows('DELETE FROM workspaces WHERE id IN (SELECT workspace_id FROM demo_sessions WHERE expires_at<=now())');
}
