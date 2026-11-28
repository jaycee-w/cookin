import { z } from 'zod';
import { chartPreset, decisionInput, evidenceInput, id } from '../../shared/decision-schema';
import { modelCatalog } from '../../shared/model-catalog';
import { watchInput } from '../../shared/watch-schema';
import { sampleDecision, sampleEvidence } from '../../shared/packaging-sample';
import { CookinError, requireAdmin, type Identity, type Workspace } from './workspace-access';
import { pendingAction, saveConnection, tokenHash } from '../integrations/provider-connections';
import { first, rows, transaction } from '../infrastructure/postgres';
import { createRun, findDecision, getRun, outcomeInput, previewModel, recordChoice, recordOutcome, saveDecision } from '../decisions/decision-records';
import { countDemoWrite } from './demo-sessions';
import { listEvidence, previewWeb, storeEvidence } from '../evidence/evidence-store';
import { integrationStart, oauthProviders, previewIntegration } from '../integrations/team-connectors';
import { dispatch } from '../infrastructure/job-dispatch';
import { privateModelEnabled } from '../decisions/model-assessment';
import { deliver, grantAccess, grants, savePreset } from '../decisions/saved-reports';
import { followWatch, refreshWatch, saveWatch } from '../evidence/source-watches';
import { savePreview, savePreviewInput } from '../decisions/save-preview';

const email = z.email().transform(value => value.toLowerCase());
const token = z.string().min(15).max(160);
const xAction = <T extends string, S extends z.ZodRawShape>(action: T, shape: S) => z.object({ action: z.literal(action), ...shape });
const actionSchema = z.discriminatedUnion('action', [
  xAction('save-preview', savePreviewInput.shape),
  xAction('save-decision', { input: decisionInput, id: id.optional(), basedOn: id.optional() }),
  xAction('preview-model', { input: decisionInput, prior: id.optional(), decision: id }),
  xAction('create-run', { input: decisionInput, decision: id, requestId: id, mode: z.enum(['estimate', 'simulate']), prior: id.optional(), review: id.optional(), modelPreviewToken: token.optional(), publicConfirmed: z.boolean().optional() }),
  xAction('run-status', { id }),
  xAction('choice', { requestId: id, decision: id, run: id, option: id, rationale: z.string().trim().min(3).max(2000) }),
  xAction('outcome', { decision: id, requestId: id, input: outcomeInput }),
  xAction('review-signal', { decision: id, evidence: id, status: z.enum(['reviewed', 'attached']) }),
  xAction('preview-source', { provider: z.enum(['web', 'linear', 'notion', 'slack']), locator: z.string().trim().min(1).max(700), connection: id.optional() }),
  xAction('evidence-approval', { id, allowed: z.boolean() }),
  xAction('save-source', { input: evidenceInput, previewToken: token.optional() }),
  xAction('save-watch', { input: watchInput, id: id.optional() }),
  xAction('follow-watch', { id, decision: id }),
  xAction('refresh-watch', { id }),
  xAction('invite', { email, remove: z.boolean().default(false) }),
  xAction('oauth-start', { provider: oauthProviders }),
  xAction('save-connection', {
    provider: z.enum(['deepseek', 'groq', 'datawrapper', 'youtube', 'json', 'postgres']),
    label: z.string().trim().min(1).max(100), key: z.string().trim().min(1).max(4000),
    view: z.string().trim().max(120).optional(), host: z.string().trim().toLowerCase().max(240).optional(),
  }),
  xAction('disconnect', { id }),
  xAction('ai-credential-mode', { mode: z.enum(['managed', 'own_key']) }),
  xAction('model-settings', { provider: z.enum(['deepseek','groq']).nullable(), model: z.string().max(60).nullable(), allowPrivate: z.boolean(), allowExport: z.boolean() }),
  xAction('grants', { run: id }),
  xAction('grant', { run: id, email, revoke: z.boolean().default(false) }),
  xAction('preset', { input: chartPreset }),
  xAction('deliver', {
    run: id, requestId: id, provider: z.enum(['slack','linear','notion','datawrapper']),
    connection: id, destination: z.string().trim().max(400),
  }),
]);

const demoWrites = new Set(['save-decision', 'create-run', 'choice', 'outcome', 'review-signal', 'save-source', 'refresh-watch', 'preset']);

export async function createWorkspace(user: Identity, raw: unknown) {
  const input = z.object({ name: z.string().trim().min(2).max(80), sample: z.boolean().optional() }).parse(raw);
  return transaction(async client => {
    const workspace = (await client.query<{ id: string }>('INSERT INTO workspaces (name,owner_id) VALUES ($1,$2) RETURNING id', [input.name, user.id])).rows[0];
    await client.query("INSERT INTO workspace_members (workspace_id,email,role) VALUES ($1,$2,'admin')", [workspace.id, user.email]);
    if (input.sample) {
      const ids = [];
      for (const item of sampleEvidence) ids.push((await storeEvidence(client, workspace.id, item)).id);
      await client.query('INSERT INTO decisions (workspace_id,author_id,draft) VALUES ($1,$2,$3)',
        [workspace.id, user.id, JSON.stringify({ ...sampleDecision, evidenceIds: ids.slice(0, 2) })]);
    }
    return workspace;
  });
}

export async function workspaceAction(workspace: Workspace, user: Identity, body: unknown) {
  const action = actionSchema.parse(body);
  const ws = workspace.id;
  if (workspace.demo && action.action !== 'run-status' && action.action !== 'save-preview') {
    if (!demoWrites.has(action.action)) throw new CookinError('Use a signed-in team workspace for this action.', 403);
    await countDemoWrite(ws);
  }
  switch (action.action) {
    case 'save-preview': return savePreview(workspace, user, action);
    case 'save-decision': return saveDecision(ws, user.id, action.input, action.id, action.basedOn);
    case 'preview-model': {
      if (!await findDecision(ws, action.decision)) throw new CookinError('Decision not found.', 404);
      const preview = await previewModel(workspace, action.input, action.prior, action.decision);
      const approval = await pendingAction(ws, 'model-preview', {
        decision: action.decision, preview: JSON.stringify(preview), privateApproved: preview.privateAllowed,
      }, user.id);
      return { ...preview, token: approval, priorId: action.prior };
    }
    case 'create-run': {
      let reviewedPayload: string | undefined;
      if (action.mode === 'estimate' && !workspace.demo) {
        const consent = action.modelPreviewToken && await first<{ payload: { preview: string; privateApproved: boolean } }>(
          'DELETE FROM pending_actions WHERE token_hash=$1 AND workspace_id=$2 AND user_id=$3 ' +
          "AND kind='model-preview' AND payload->>'decision'=$4 AND expires_at>now() RETURNING payload",
          [tokenHash(action.modelPreviewToken), ws, user.id, action.decision],
        );
        if (!consent || (!consent.payload.privateApproved && !action.publicConfirmed)) {
          throw new CookinError('Review and approve the model request before sending it.');
        }
        reviewedPayload = consent.payload.preview;
      }
      const run = await createRun({
        workspace, user, input: action.input, decision: action.decision, request: action.requestId,
        mode: workspace.demo && action.mode === 'estimate' ? 'sample-assessment' : action.mode,
        prior: action.prior, review: action.review, reviewedPayload,
      });
      if (!run) throw new CookinError('Could not create the run.');
      if (run.status === 'queued') {
        try { await dispatch('estimate', run.id); }
        catch {
          await rows("UPDATE runs SET status='failed',error='Could not queue this assessment. Try again or enter assumptions manually.' WHERE id=$1 AND status='queued'", [run.id]);
        }
      }
      return getRun(ws, run.id);
    }
    case 'run-status': {
      const run = await getRun(ws, action.id);
      if (!run) throw new CookinError('Run not found.', 404);
      return run;
    }
    case 'choice':
      await recordChoice(ws, user.id, action.decision, action.run, action.option, action.rationale, action.requestId);
      return { ok: true };
    case 'outcome':
      await recordOutcome(ws, user.id, action.decision, action.requestId, action.input);
      return { ok: true };
    case 'review-signal': {
      const evidence = (await listEvidence(ws, [action.evidence]))[0];
      if (!await findDecision(ws, action.decision) || !evidence) throw new CookinError('Signal not found.', 404);
      if (action.status === 'attached' && evidence.coverage === 'metadata') throw new CookinError('Add supporting text before attaching this signal.');
      return transaction(async client => {
        const signal = await client.query("UPDATE decision_signals SET status=$3,reviewed_at=now() WHERE decision_id=$1 AND evidence_id=$2 RETURNING evidence_id",
          [action.decision, action.evidence, action.status]);
        if (!signal.rowCount) throw new CookinError('Signal not found.', 404);
        if (action.status === 'attached') {
          const record = (await client.query<{ draft: z.infer<typeof decisionInput> }>(
            'SELECT draft FROM decisions WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [ws, action.decision],
          )).rows[0];
          const attached = { ...record.draft, evidenceIds: [...new Set([...record.draft.evidenceIds, action.evidence])] };
          await client.query('UPDATE decisions SET draft=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',
            [ws, action.decision, JSON.stringify(decisionInput.parse(attached))]);
        }
        return { ok: true };
      });
    }
    case 'preview-source': {
      if (action.provider === 'slack') {
        const found = await first<{ payload: unknown }>('SELECT payload FROM pending_actions WHERE token_hash=$1 AND workspace_id=$2 AND kind=\'slack-import\' AND expires_at>now()',
          [tokenHash(action.locator), ws]);
        if (!found) throw new CookinError('This Slack preview expired. Use the Slack shortcut again.');
        return { item: evidenceInput.parse(found.payload), token: action.locator };
      }
      const item = action.provider === 'web'
        ? await previewWeb(action.locator)
        : action.connection
          ? await previewIntegration(ws, user.id, action.provider, action.connection, action.locator)
          : null;
      if (!item) throw new CookinError('Choose an active integration.');
      const previewToken = await pendingAction(ws, 'source-import', { sourceKey: item.sourceKey, origin: item.origin, kind: item.kind }, user.id);
      return { item, token: previewToken };
    }
    case 'evidence-approval': {
      const updated = await first(
        "UPDATE evidence_versions SET item=jsonb_set(item,'{modelAllowed}',to_jsonb($3::boolean)) WHERE workspace_id=$1 AND id=$2 " +
        "AND item->>'coverage'<>'metadata' AND (expires_at IS NULL OR expires_at>now()) RETURNING id",
        [ws, action.id, action.allowed],
      );
      if (!updated) throw new CookinError('Evidence not found.', 404);
      return { ok: true };
    }
    case 'save-source': {
      return transaction(async client => {
        const { input, previewToken } = action;
        if (previewToken) {
          const preview = (await client.query<{ payload: { sourceKey: string; origin: string; kind: string } }>(
            'DELETE FROM pending_actions WHERE token_hash=$1 AND workspace_id=$2 AND expires_at>now() ' +
            "AND ((kind='source-import' AND user_id=$3) OR kind='slack-import') RETURNING payload",
            [tokenHash(previewToken), ws, user.id],
          )).rows[0];
          if (!preview || preview.payload.sourceKey !== input.sourceKey || preview.payload.origin !== input.origin || preview.payload.kind !== input.kind) {
            throw new CookinError('This preview expired or the source identity changed. Preview it again.');
          }
        }
        return storeEvidence(client, ws, workspace.demo ? { ...input, modelAllowed: false } : input);
      });
    }
    case 'save-watch':
      requireAdmin(workspace);
      return saveWatch(ws, action.input, action.id);
    case 'follow-watch':
      requireAdmin(workspace);
      return followWatch(ws, action.id, action.decision);
    case 'refresh-watch':
      if (!await first("SELECT id FROM watches WHERE workspace_id=$1 AND id=$2 AND (NOT $3::boolean OR kind='sample')", [ws, action.id, workspace.demo])) throw new CookinError('Watch not found.', 404);
      if (workspace.demo) {
        await refreshWatch(action.id, ws);
        return { ok: true, immediate: true };
      }
      await dispatch('watch', action.id, ws);
      return { ok: true, immediate: process.env.COOKIN_LOCAL_DEV === '1' };
    case 'invite':
      requireAdmin(workspace);
      if (action.remove) {
        await rows("DELETE FROM workspace_members WHERE workspace_id=$1 AND email=$2 AND role='editor'", [ws, action.email]);
      } else {
        await rows("INSERT INTO workspace_members (workspace_id,email,role) VALUES ($1,$2,'editor') ON CONFLICT DO NOTHING", [ws, action.email]);
      }
      return { ok: true };
    case 'oauth-start': return { url: await integrationStart(action.provider, workspace, user) };
    case 'save-connection':
      requireAdmin(workspace);
      if (action.provider === 'postgres' && !action.view) throw new CookinError('A schema-qualified view is required.');
      if (action.provider === 'json' && !action.host?.match(/^[a-z0-9.-]+$/)) throw new CookinError('Enter the approved HTTPS hostname for this token.');
      return saveConnection({
        workspace: ws, provider: action.provider, label: action.label, secret: { token: action.key },
        external: ['json', 'postgres'].includes(action.provider) ? action.label : undefined,
        configuration: action.provider === 'postgres' ? { view: action.view! } : action.provider === 'json' ? { host: action.host! } : undefined,
      });
    case 'disconnect':
      await rows('DELETE FROM connections WHERE workspace_id=$1 AND id=$2 AND (owner_id=$3 OR ($4 AND owner_id IS NULL))',
        [ws, action.id, user.id, workspace.role === 'admin']);
      return { ok: true };
    case 'ai-credential-mode':
      // Admins choose Cookin-provided AI or their own key. Approval and suspension stay operator-owned.
      requireAdmin(workspace);
      await rows(
        'INSERT INTO workspace_ai_access (workspace_id, credential_mode, updated_by) VALUES ($1,$2,$3) ' +
        'ON CONFLICT (workspace_id) DO UPDATE SET credential_mode=EXCLUDED.credential_mode, updated_by=EXCLUDED.updated_by, updated_at=now()',
        [ws, action.mode, user.id]);
      return { ok: true };
    case 'model-settings':
      requireAdmin(workspace);
      if (action.provider && modelCatalog[action.provider].id !== action.model) throw new CookinError('Choose a supported model.');
      if (action.allowPrivate && (action.provider !== 'groq' || !action.model || !privateModelEnabled(action.model))) {
        throw new CookinError('This model must pass the quality benchmark before private evidence can be enabled.');
      }
      await rows('UPDATE workspaces SET model_provider=$2,model_name=$3,private_model_approved=$4,datawrapper_approved=$5 WHERE id=$1',
        [ws, action.provider, action.provider ? action.model : null, action.allowPrivate, action.allowExport]);
      return { ok: true };
    case 'grants': return grants(ws, action.run);
    case 'grant': return grantAccess(ws, user.id, action.run, action.email, action.revoke);
    case 'preset':
      requireAdmin(workspace);
      await savePreset(ws, action.input);
      return { ok: true };
    case 'deliver':
      return deliver({ workspace, actor: user, runId: action.run, requestId: action.requestId, provider: action.provider, connectionId: action.connection, destination: action.destination });
  }
}
