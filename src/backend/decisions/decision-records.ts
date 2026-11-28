import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { decisionInput, defaultChart, type Assessment, type ChartPreset, type DecisionInput, type Evidence } from '../../shared/decision-schema';
import type { StoredModelProvider } from '../../shared/model-catalog';
import { sampleAssessment } from '../../shared/packaging-sample';
import { ENGINE_VERSION, horizonDate, simulate, type Simulation } from '../../shared/simulation';
import type { Identity, Workspace } from '../workspaces/workspace-access';
import { CookinError } from '../infrastructure/http-error';
import { first, rows, transaction } from '../infrastructure/postgres';
import { listEvidence, toEvidence } from '../evidence/evidence-store';
import { assess, modelEvidence, modelPromptVersions } from './model-assessment';
import { approvedModel } from './model-connection';
import { modelSafeInput, validateForecastBasis } from './forecast-basis';

export type Run = {
  id: string; decision_id: string; workspace_id: string; input: DecisionInput; evidence: Evidence[];
  status: 'queued' | 'estimating' | 'review' | 'complete' | 'failed'; result: Simulation | null;
  assessment: Assessment | null; provider: StoredModelProvider | null; model: string | null; prior_run_id: string | null;
  created_at: Date; updated_at: Date; seed: string; error: string | null;
  usage: { estimatedUsd?: number; attempts?: number; privateApproved?: boolean } | null;
};

export type Decision = {
  id: string; draft: DecisionInput; updated_at: Date; based_on_id: string | null; based_on_question?: string | null;
  committed_run_id: string | null; committed_option_id: string | null; rationale: string | null;
  review_on: string | null; new_signals?: number; is_due?: boolean;
};

export const listDecisions = (workspace: string) => rows<Decision>(
  "SELECT d.*, (SELECT count(*)::int FROM decision_signals s JOIN evidence_versions e ON e.id=s.evidence_id WHERE s.decision_id=d.id AND s.status='new' AND (e.expires_at IS NULL OR e.expires_at>now())) AS new_signals," +
  ' (d.review_on<=current_date AND NOT EXISTS (SELECT 1 FROM outcomes o WHERE o.run_id=d.committed_run_id AND o.observed_on>=o.horizon_on)) AS is_due' +
  ' FROM decisions d WHERE d.workspace_id=$1 ORDER BY d.updated_at DESC', [workspace],
);

export const findDecision = (workspace: string, id: string) => first<Decision>(
  "SELECT d.*, d.review_on::text AS review_on, parent.draft->>'question' AS based_on_question FROM decisions d LEFT JOIN decisions parent ON parent.id=d.based_on_id WHERE d.workspace_id=$1 AND d.id=$2",
  [workspace, id],
);

export const getRun = (workspace: string, id: string) =>
  first<Run>('SELECT * FROM runs WHERE workspace_id=$1 AND id=$2', [workspace, id]);
export const listRuns = (workspace: string, decision: string) =>
  rows<Run>('SELECT * FROM runs WHERE workspace_id=$1 AND decision_id=$2 ORDER BY created_at DESC', [workspace, decision]);

export const getPreset = async (workspace: string) =>
  (await first<{ preset: ChartPreset }>('SELECT preset FROM chart_presets WHERE workspace_id=$1', [workspace]))?.preset ?? defaultChart;

export async function selectedEvidence(workspace: string, input: DecisionInput, decision?: string) {
  const unique = [...new Set(input.evidenceIds)];
  const selected = await listEvidence(workspace, unique);
  if (selected.length !== unique.length) throw new CookinError('One of the selected evidence items is no longer available.');
  if (selected.some(item => item.coverage === 'metadata')) throw new CookinError('Attach an attributable excerpt before using a metadata-only signal.');
  if (decision && unique.length && await first(
    "SELECT 1 FROM decision_signals s JOIN decisions d ON d.id=s.decision_id WHERE d.workspace_id=$1 AND s.decision_id=$2 AND s.evidence_id=ANY($3::uuid[]) AND s.status='new' LIMIT 1",
    [workspace, decision, unique],
  )) throw new CookinError('Review new watchlist signals before using them in the forecast.');
  return selected;
}

export async function saveDecision(workspace: string, author: string, input: DecisionInput, existing?: string, basedOn?: string) {
  if (basedOn && !await findDecision(workspace, basedOn)) throw new CookinError('The original decision is unavailable.', 404);
  const evidence = await selectedEvidence(workspace, input, existing);
  validateForecastBasis(input, evidence);
  const saved = await first<{ id: string }>(existing
    ? 'UPDATE decisions SET draft=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id'
    : 'INSERT INTO decisions (workspace_id,author_id,draft,based_on_id) VALUES ($1,$2,$3,$4) RETURNING id',
  existing ? [workspace, existing, JSON.stringify(input)] : [workspace, author, JSON.stringify(input), basedOn ?? null]);
  if (!saved) throw new CookinError('Decision not found.', 404);
  return saved;
}

export async function previewModel(workspace: Workspace, input: DecisionInput, priorId?: string, decisionId?: string) {
  const model = await approvedModel(workspace);
  if (!model) throw new CookinError('An admin must connect a model in Settings. You can also enter assumptions manually.');
  if (input.provenance?.private && !model.privateAllowed) throw new CookinError('This draft needs a workspace-approved private model.');
  const evidence = modelEvidence(await selectedEvidence(workspace.id, input, decisionId), model.privateAllowed);
  const prior = priorId ? await getRun(workspace.id, priorId) : null;
  if (priorId && (!prior || prior.decision_id !== decisionId || prior.status !== 'complete')) throw new CookinError('Select a completed run from this decision.');
  if (prior?.input.provenance?.private && !model.privateAllowed) throw new CookinError('The previous run requires an approved private model.');
  const priorEvidence = prior ? modelEvidence(await listEvidence(workspace.id, prior.input.evidenceIds), model.privateAllowed) : [];
  return {
    provider: model.provider, model: model.model, privateAllowed: model.privateAllowed, input: modelSafeInput(input, evidence.map(item => item.id)), evidence,
    priorInput: prior ? modelSafeInput(prior.input, priorEvidence.map(item => item.id)) : null,
    priorEvidenceTitles: priorEvidence.map(item => item.title),
  };
}

export async function createRun(args: {
  workspace: Workspace; user: Identity; decision: string; input: DecisionInput; request: string;
  mode: 'estimate' | 'simulate' | 'sample-assessment'; prior?: string; review?: string; reviewedPayload?: string;
}) {
  const { workspace, user, decision, input, request, mode, prior, review } = args;
  if (!await findDecision(workspace.id, decision)) throw new CookinError('Decision not found.', 404);
  const priorRun = prior ? await getRun(workspace.id, prior) : undefined;
  if (prior && (!priorRun || priorRun.decision_id !== decision || priorRun.status !== 'complete')) throw new CookinError('Select an earlier completed run from this decision.');
  if (review && mode === 'simulate') {
    const run = await getRun(workspace.id, review);
    if (!run || run.decision_id !== decision) throw new CookinError('Assessment not found.', 404);
    if (run.status === 'complete') return run;
    if (run.status !== 'review') throw new CookinError('Wait until the assessment is ready for review.');
    const replaceAssumptions = (value: DecisionInput) => {
      const { provenance: _provenance, ...core } = value;
      return { ...core, options: value.options.map(({ assumption: _assumption, ...option }) => option) };
    };
    if (JSON.stringify(replaceAssumptions(decisionInput.parse(run.input))) !==
        JSON.stringify(replaceAssumptions(input))) throw new CookinError('Use manual assumptions or start a new assessment after changing the draft or evidence.');
    const overrides = new Map(input.options.map(option => [option.id, option.assumption]));
    const confirmed = decisionInput.parse({ ...run.input, provenance: input.provenance ?? run.input.provenance, options: run.input.options.map(option => ({
      ...option, assumption: overrides.get(option.id) ?? option.assumption,
    })) });
    validateForecastBasis(confirmed, run.evidence);
    return await first<Run>("UPDATE runs SET status='complete',input=$3,result=$4,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND status='review' RETURNING *",
      [workspace.id, run.id, JSON.stringify(confirmed), JSON.stringify(simulate(confirmed, Number(run.seed)))]) ?? await getRun(workspace.id, run.id);
  }
  const evidence = await selectedEvidence(workspace.id, input, decision);
  if (mode === 'simulate') validateForecastBasis(input, evidence);
  const prepared = mode === 'estimate' ? await previewModel(workspace, input, prior, decision) : null;
  const fixture = mode === 'sample-assessment' ? sampleAssessment(input, evidence) : null;
  if (prepared && args.reviewedPayload !== JSON.stringify(prepared)) {
    throw new CookinError('The draft, evidence, or provider changed. Open a new request preview.');
  }
  const seed = priorRun ? Number(priorRun.seed) : randomInt(0, 2 ** 32);
  const created = await first<Run>(
    'INSERT INTO runs (workspace_id,decision_id,author_id,request_id,input,evidence,prior_run_id,provider,model,prompt_version,engine_version,seed,status,result,usage,assessment) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (decision_id,request_id) DO NOTHING RETURNING *',
    [workspace.id, decision, user.id, request, JSON.stringify(input), JSON.stringify(evidence), prior ?? null,
      prepared?.provider ?? null, prepared?.model ?? null, prepared ? modelPromptVersions[prepared.provider] : null, ENGINE_VERSION, seed,
      mode === 'estimate' ? 'queued' : fixture ? 'review' : 'complete', mode === 'simulate' ? JSON.stringify(simulate(input, seed)) : null,
      prepared ? JSON.stringify({ privateApproved: prepared.privateAllowed }) : null, fixture ? JSON.stringify(fixture) : null],
  );
  return created ?? await first<Run>('SELECT * FROM runs WHERE workspace_id=$1 AND decision_id=$2 AND request_id=$3', [workspace.id, decision, request]);
}

export async function estimateRun(id: string) {
  const run = await first<Run>("UPDATE runs SET status='estimating',updated_at=now() WHERE id=$1 AND status='queued' RETURNING *", [id]);
  if (!run) return;
  try {
    const workspace = await first<Workspace>('SELECT * FROM workspaces WHERE id=$1', [run.workspace_id]);
    const model = workspace && await approvedModel(workspace);
    if (!model || model.provider !== run.provider || model.model !== run.model) throw new Error('The workspace model changed. Start a new assessment.');
    const privateAllowed = Boolean(run.usage?.privateApproved);
    if (privateAllowed && !model.privateAllowed) throw new Error('Private evidence approval was changed. Review the request again.');
    if (run.input.provenance?.private && !model.privateAllowed) throw new Error('This draft needs an approved private model.');
    const prior = run.prior_run_id ? await getRun(run.workspace_id, run.prior_run_id) : null;
    if (prior?.input.provenance?.private && !model.privateAllowed) throw new Error('The prior run needs an approved private model.');
    const priorEvidence = prior ? modelEvidence(await listEvidence(run.workspace_id, prior.input.evidenceIds), privateAllowed) : [];
    const selected = modelEvidence(run.evidence, privateAllowed);
    if (selected.length) {
      const approved = new Set(modelEvidence(await listEvidence(run.workspace_id, selected.map(item => item.id)), privateAllowed).map(item => item.id));
      if (selected.some(item => !approved.has(item.id))) throw new Error('Evidence approval changed. Review the model request again.');
    }
    const output = await assess({
      ...model, input: modelSafeInput(run.input, selected.map(item => item.id)), evidence: selected,
      prior: prior ? { input: modelSafeInput(prior.input, priorEvidence.map(item => item.id)), evidence: prior.evidence.filter(item => priorEvidence.some(source => source.id === item.id)) } : undefined,
    });
    await rows("UPDATE runs SET status='review',assessment=$2,model=$3,usage=$4,updated_at=now() WHERE id=$1 AND status='estimating'",
      [run.id, JSON.stringify(output.result), output.model, JSON.stringify(output.usage)]);
  } catch (error) {
    await rows("UPDATE runs SET status='failed',error=$2,updated_at=now() WHERE id=$1 AND status='estimating'",
      [run.id, error instanceof Error ? error.message.slice(0, 240) : 'Assessment failed.']);
  }
}

export async function listSignals(workspace: string, decision: string) {
  const list = await rows<Parameters<typeof toEvidence>[0] & { status: string }>(
    'SELECT e.id,e.item,e.imported_at,s.status FROM decision_signals s JOIN evidence_versions e ON e.id=s.evidence_id ' +
    'WHERE s.decision_id=$1 AND e.workspace_id=$2 AND (e.expires_at IS NULL OR e.expires_at>now()) ORDER BY s.created_at DESC LIMIT 30', [decision, workspace],
  );
  return list.map(row => ({ ...toEvidence(row), status: row.status }));
}

export type Choice = {
  id: string; run_id: string; option_id: string; rationale: string;
  recorded_at: Date; review_on: string; author: string | null;
};

export const listChoices = (workspace: string, decision: string) => rows<Choice>(
  'SELECT c.*,c.review_on::text AS review_on,u.name AS author FROM decision_choices c JOIN decisions d ON d.id=c.decision_id ' +
  'LEFT JOIN "user" u ON u.id=c.author_id WHERE d.workspace_id=$1 AND d.id=$2 ORDER BY c.recorded_at DESC',
  [workspace, decision],
);

export async function recordChoice(workspace: string, author: string, decision: string, runId: string, option: string, rationale: string, request: string) {
  const run = await getRun(workspace, runId);
  if (!run || run.decision_id !== decision || run.status !== 'complete' || !run.input.options.some(o => o.id === option)) throw new CookinError('Select an option from the completed run.');
  const due = horizonDate(run.created_at, run.input.horizon);
  await transaction(async client => {
    // Lock the decision so simultaneous commits have a consistent latest choice and history.
    const record = await client.query('SELECT id FROM decisions WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [workspace, decision]);
    if (!record.rowCount) throw new CookinError('Decision not found.', 404);
    const event = await client.query('INSERT INTO decision_choices (decision_id,run_id,option_id,author_id,rationale,review_on,request_id) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (decision_id,request_id) DO NOTHING', [decision, runId, option, author, rationale, due, request]);
    if (event.rowCount) await client.query('UPDATE decisions SET committed_run_id=$3,committed_option_id=$4,rationale=$5,committed_at=now(),review_on=$6,updated_at=now() WHERE workspace_id=$1 AND id=$2',
      [workspace, decision, runId, option, rationale, due]);
  });
}

export const outcomeInput = z.object({
  value: z.number().finite().min(-1e12).max(1e12), date: z.iso.date(), evidenceId: z.uuid(), notes: z.string().max(1500),
});

export type Outcome = {
  id: string; observed_value: number; observed_on: string; horizon_on: string; notes: string;
  evidence_id: string; run_id: string; option_id: string;
};

export const listOutcomes = (workspace: string, decision: string) => rows<Outcome>(
  'SELECT id,observed_value,observed_on::text,horizon_on::text,notes,evidence_id,run_id,option_id FROM outcomes WHERE workspace_id=$1 AND decision_id=$2 ORDER BY observed_on DESC,created_at DESC',
  [workspace, decision],
);

export async function recordOutcome(workspace: string, user: string, decisionId: string, request: string, input: z.infer<typeof outcomeInput>) {
  const decision = await findDecision(workspace, decisionId);
  if (!decision?.committed_run_id || !decision.committed_option_id) throw new CookinError('Record the team’s choice before adding an outcome.');
  const run = await getRun(workspace, decision.committed_run_id);
  if (!run || !run.result) throw new CookinError('The committed run is unavailable.');
  if (input.date < new Date(run.created_at).toISOString().slice(0, 10) || input.date > new Date().toISOString().slice(0, 10)) {
    throw new CookinError('Enter an observation date between the run date and today.');
  }
  const evidence = (await listEvidence(workspace, [input.evidenceId]))[0];
  if (!evidence || evidence.coverage === 'metadata') throw new CookinError('Select evidence for the observed value.');
  await rows('INSERT INTO outcomes (workspace_id,decision_id,run_id,option_id,author_id,request_id,observed_value,observed_on,horizon_on,evidence_id,notes) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (decision_id,request_id) DO NOTHING',
  [workspace, decisionId, run.id, decision.committed_option_id, user, request, input.value, input.date, horizonDate(run.created_at, run.input.horizon), input.evidenceId, input.notes]);
}
