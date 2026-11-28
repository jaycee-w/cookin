import type { ChartPreset } from '../../shared/decision-schema';
import { CookinError, appOrigin, type Identity, type Workspace } from '../workspaces/workspace-access';
import { connectionSecret } from '../integrations/provider-connections';
import { first, rows } from '../infrastructure/postgres';
import { getRun, type Run } from './decision-records';
import { deliverIntegration, integrationConnection } from '../integrations/team-connectors';
import { providerFetch } from '../infrastructure/source-network';

export function reportView(run: Run) {
  const { provenance, ...publicInput } = run.input;
  return { id: run.id, input: {
    ...publicInput, evidenceIds: [], topic: '',
    options: run.input.options.map(option => ({ ...option, description: '' })),
  }, result: run.result!, hasProvenance: Boolean(provenance), createdAt: new Date(run.created_at).toISOString() };
}

export const grants = (workspace: string, runId: string) => rows<{ email: string; revoked_at: Date | null }>(
  'SELECT a.email,a.revoked_at FROM report_access a JOIN runs r ON r.id=a.run_id WHERE r.workspace_id=$1 AND a.run_id=$2 ORDER BY a.email',
  [workspace, runId],
);

export async function grantAccess(workspace: string, actor: string, runId: string, email: string, revoke: boolean) {
  const run = await getRun(workspace, runId);
  if (!run || run.status !== 'complete') throw new CookinError('Complete the simulation before sharing.');
  if (revoke) {
    await rows('UPDATE report_access SET revoked_at=now() WHERE run_id=$1 AND email=$2 AND revoked_at IS NULL', [run.id, email]);
  } else {
    await rows('INSERT INTO report_access (run_id,email,granted_by) VALUES ($1,$2,$3) ' +
      'ON CONFLICT (run_id,email) DO UPDATE SET revoked_at=NULL,granted_by=excluded.granted_by', [run.id, email, actor]);
  }
  return grants(workspace, runId);
}

export function findReport(runId: string, email: string) {
  return first<Run>(
    "SELECT r.* FROM runs r WHERE r.id=$1 AND r.status='complete' AND " +
    '(EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=r.workspace_id AND m.email=$2) ' +
    'OR EXISTS(SELECT 1 FROM report_access a WHERE a.run_id=r.id AND a.email=$2 AND a.revoked_at IS NULL))',
    [runId, email],
  );
}

function csvCell(value: string) {
  const plain = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + plain.replace(/"/g, '""') + '"';
}

export function chartCsv(run: Run) {
  const table = ['Option,Target hit rate'];
  for (const option of run.result?.options ?? []) table.push(csvCell(option.name) + ',' + (Math.round(option.targetHit * 1000) / 10));
  return table.join('\n');
}

type Delivery = { id: string; status: string; receipt: { url?: string; id?: string; error?: string } | null };

export async function deliver(args: {
  workspace: Workspace; actor: Identity; runId: string; requestId: string;
  provider: 'slack' | 'linear' | 'notion' | 'datawrapper';
  connectionId: string; destination: string;
}) {
  const { workspace, actor, runId, requestId, provider, connectionId, destination } = args;
  const run = await getRun(workspace.id, runId);
  if (!run || run.status !== 'complete') throw new CookinError('Complete the simulation before sharing.');
  const connection = await integrationConnection(workspace.id, actor.id, connectionId, provider);
  if (provider === 'datawrapper' && !workspace.datawrapper_approved) throw new CookinError('An admin must approve Datawrapper exports first.');
  if (provider !== 'datawrapper' && !(await grants(workspace.id, runId)).some(grant => !grant.revoked_at)) {
    throw new CookinError('Grant access to at least one intended recipient before sending.');
  }
  const record = await first<Delivery>(
    "INSERT INTO deliveries (workspace_id,run_id,author_id,provider,destination,request_id,status) VALUES ($1,$2,$3,$4,$5,$6,'sending') ON CONFLICT (workspace_id,request_id) DO NOTHING RETURNING id,status,receipt",
    [workspace.id, runId, actor.id, provider, destination, requestId],
  );
  if (!record) return first<Delivery>('SELECT id,status,receipt FROM deliveries WHERE workspace_id=$1 AND run_id=$2 AND request_id=$3', [workspace.id, runId, requestId]);
  let receipt: Delivery['receipt'] = null;
  try {
    if (provider === 'datawrapper') {
      const headers = { Authorization: 'Bearer ' + connectionSecret(connection).token };
      const created = await providerFetch<{ id: string }>('https://api.datawrapper.de/v3/charts', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Cookin’ · Simulated target hit rate (%)', type: 'd3-bars' }),
      });
      if (!/^[A-Za-z0-9_-]+$/.test(created.id)) throw new Error('Datawrapper returned an invalid draft identifier.');
      receipt = { id: created.id, url: 'https://app.datawrapper.de/chart/' + created.id + '/visualize' };
      await rows('UPDATE deliveries SET receipt=$2 WHERE id=$1', [record.id, JSON.stringify(receipt)]);
      const upload = await fetch('https://api.datawrapper.de/v3/charts/' + created.id + '/data', {
        method: 'PUT', headers: { ...headers, 'Content-Type': 'text/csv' },
        body: chartCsv(run), redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      if (!upload.ok) throw new Error('Datawrapper created the draft but could not upload the comparison table.');
    } else {
      receipt = await deliverIntegration(provider, connection, destination, appOrigin() + '/reports/' + run.id);
    }
    return first<Delivery>("UPDATE deliveries SET status='sent',receipt=$2 WHERE id=$1 RETURNING id,status,receipt", [record.id, JSON.stringify(receipt)]);
  } catch (error) {
    return first<Delivery>("UPDATE deliveries SET status=$2,receipt=$3 WHERE id=$1 RETURNING id,status,receipt", [
      record.id, receipt ? 'partial' : 'uncertain',
      JSON.stringify({ ...receipt, error: error instanceof CookinError ? error.message : 'Check the destination before sending again.' }),
    ]);
  }
}

export const savePreset = (workspace: string, preset: ChartPreset) => rows(
  'INSERT INTO chart_presets (workspace_id,preset) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET preset=excluded.preset,updated_at=now()',
  [workspace, JSON.stringify(preset)],
);
