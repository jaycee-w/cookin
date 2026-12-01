import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { DecisionInput } from '../../src/shared/decision-schema';
import { modelCatalog } from '../../src/shared/model-catalog';
import { sampleAssessment, sampleEvidence, withSuggestedAssumptions } from '../../src/shared/packaging-sample';
import { ENGINE_VERSION, simulate } from '../../src/shared/simulation';

const origin = 'http://127.0.0.1:3000';
const database = new pg.Pool({ connectionString: 'postgresql://postgres@127.0.0.1:55433/postgres' });
const marker = randomUUID().slice(0, 8);
const password = 'cookin-local-demo-2026';
const owner = 'pm@cookin.test';
const guest = 'guest-' + marker + '@cookin.test';
const created: string[] = [];

async function post(path: string, body: unknown, cookie = '') {
  const response = await fetch(origin + path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
  });
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null };
}

async function signIn(email: string) {
  const result = await post('/api/auth/sign-in/email', { email, password });
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  const cookie = result.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  assert.ok(cookie);
  return cookie;
}

async function workspace(cookie: string, name: string) {
  const result = await post('/api/workspaces', { name, sample: true }, cookie);
  assert.equal(result.response.status, 201, JSON.stringify(result.body));
  created.push(result.body.id);
  return result.body.id as string;
}

let userWasCreated = false;
try {
  const anonymous = await fetch(origin + '/workspace', { redirect: 'manual' });
  assert.equal(anonymous.status, 307);
  const signUp = await post('/api/auth/sign-up/email', { email: guest, password, name: 'Smoke test guest' });
  assert.ok(signUp.response.ok, JSON.stringify(signUp.body));
  userWasCreated = true;
  await database.query('UPDATE "user" SET "emailVerified"=true WHERE email=$1', [guest]);
  const [member, outsider] = await Promise.all([signIn(owner), signIn(guest)]);
  const a = await workspace(member, 'Smoke test A ' + marker);
  const b = await workspace(outsider, 'Smoke test B ' + marker);
  const action = (body: unknown, cookie = member, workspace = a) => post('/api/workspaces/' + workspace, body, cookie);
  const decision = (await database.query('SELECT id,draft FROM decisions WHERE workspace_id=$1', [a])).rows[0];
  const otherDecision = (await database.query('SELECT id,draft FROM decisions WHERE workspace_id=$1', [b])).rows[0];
  const foreignDraft = { ...decision.draft, evidenceIds: [otherDecision.draft.evidenceIds[0]] };
  assert.equal((await action({ action: 'save-decision', id: decision.id, input: foreignDraft })).response.status, 400);
  assert.doesNotMatch(await (await fetch(origin + '/workspace/' + a + '/decisions/' + decision.id,
    { redirect: 'manual', headers: { cookie: outsider } })).text(), /Simulate conversation/);
  // Every saved run goes through save-preview (the legacy create-run path was retired in Phase 7).
  const request = { action: 'save-preview', decision: decision.id, input: decision.draft, requestId: randomUUID(),
    seed: 20261128, engineVersion: ENGINE_VERSION, watches: [] };
  const saved = await action(request);
  assert.equal(saved.response.status, 200, JSON.stringify(saved.body));
  const first = saved.body.run;
  assert.equal(first.status, 'complete');
  assert.equal(first.result.draws, 1500);
  assert.equal((await action(request)).body.run.id, first.id);
  for (const retired of ['create-run', 'run-status', 'preview-model']) {
    assert.equal((await action({ action: retired, id: first.id })).response.status, 400, retired + ' should be retired');
  }
  // A member-only read of the run: outsiders get 404 until invited, and another workspace sees nothing of it.
  const teamRunRead = { action: 'grants', run: first.id };
  const foreign = await action(teamRunRead, outsider, b);
  assert.equal(foreign.response.status, 200);
  assert.deepEqual(foreign.body, []);
  assert.equal((await action(teamRunRead, outsider)).response.status, 404);

  const sharePath = origin + '/reports/' + first.id;
  const report = () => fetch(sharePath, { headers: { cookie: outsider } });
  const signedOutReport = await fetch(sharePath, { redirect: 'manual' });
  assert.equal(signedOutReport.status, 307);
  const signInRedirect = new URL(signedOutReport.headers.get('location')!, origin);
  assert.equal(signInRedirect.pathname, '/sign-in');
  assert.equal(signInRedirect.searchParams.get('next'), new URL(sharePath).pathname);
  assert.doesNotMatch(await (await report()).text(), /Shared decision report<\/p>/);

  assert.equal((await action({ action: 'invite', email: guest.toUpperCase() })).response.status, 200);
  assert.equal((await action(teamRunRead, outsider)).response.status, 200);
  assert.equal((await action({ action: 'invite', email: guest, remove: true }, outsider)).response.status, 403);
  assert.match(await (await report()).text(), /Shared decision report<\/p>/);
  assert.equal((await action({ action: 'invite', email: guest, remove: true })).response.status, 200);
  assert.equal((await action(teamRunRead, outsider)).response.status, 404);
  assert.doesNotMatch(await (await report()).text(), /Shared decision report<\/p>/);

  const grant = await action({ action: 'grant', run: first.id, email: guest });
  assert.equal(grant.response.status, 200);
  const shared = await (await report()).text();
  assert.match(shared, /Shared decision report<\/p>/);
  assert.doesNotMatch(shared, /October expansion calls|Reporting adoption by plan|Keep advanced reports available/);
  assert.equal((await action(teamRunRead, outsider)).response.status, 404);
  assert.equal((await action({ action: 'grant', run: first.id, email: guest, revoke: true })).response.status, 200);
  assert.doesNotMatch(await (await report()).text(), /Shared decision report<\/p>/);

  const source = { title: 'Fictional report observed', origin: 'Local smoke test', sourceKey: 'smoke:' + marker,
    kind: 'internal', coverage: 'rows', excerpts: [{ locator: 'Revenue row 2', text: 'Observed MRR: 1058700 USD' }] };
  const evidence = await action({ action: 'save-source', input: source });
  assert.equal(evidence.response.status, 200, JSON.stringify(evidence.body));
  assert.equal((await action({ action: 'save-source', input: source })).body.id, evidence.body.id);
  assert.equal((await action({ action: 'evidence-approval', id: evidence.body.id, allowed: true })).response.status, 200);
  // Re-importing unchanged content applies that import's "Allow AI to read" choice, both ways.
  const permission = async (sourceKey: string) => (await action({ action: 'evidence-permission', sourceKey })).body.allowed;
  assert.equal(await permission(source.sourceKey), true);
  assert.equal(await permission('smoke:never-imported-' + marker), false);
  const revoked = await action({ action: 'save-source', input: { ...source, modelAllowed: false } });
  assert.deepEqual([revoked.body.id, revoked.body.modelAllowed, await permission(source.sourceKey)], [evidence.body.id, false, false]);
  const granted = await action({ action: 'save-source', input: { ...source, modelAllowed: true } });
  assert.deepEqual([granted.body.id, granted.body.modelAllowed, await permission(source.sourceKey)], [evidence.body.id, true, true]);

  const choice = await action({ action: 'choice', requestId: randomUUID(), decision: decision.id, run: first.id,
    option: decision.draft.options[2].id, rationale: 'The team reserved scheduled exports for Enterprise.' });
  assert.equal(choice.response.status, 200, JSON.stringify(choice.body));
  const outcome = await action({ action: 'outcome', decision: decision.id, requestId: randomUUID(), input: {
    value: 1058700, date: new Date().toISOString().slice(0, 10), notes: 'Fictional observation', evidenceId: evidence.body.id,
  } });
  assert.equal(outcome.response.status, 200, JSON.stringify(outcome.body));
  const rerun = await action({ ...request, requestId: randomUUID(), prior: first.id });
  assert.equal(rerun.response.status, 200, JSON.stringify(rerun.body));
  assert.equal(rerun.body.run.prior_run_id, first.id);
  assert.equal(rerun.body.run.seed, first.seed);
  assert.deepEqual(rerun.body.run.result, first.result);

  const watch = await action({ action: 'save-watch', input: {
    title: 'Public source watch', kind: 'publisher', locator: 'https://www.anthropic.com/news', topics: ['claude'],
    cadence: 'daily', connectionId: null, active: true, decisionIds: [decision.id],
  } });
  assert.equal(watch.response.status, 200, JSON.stringify(watch.body));
  const reuseTarget = await action({ action: 'save-decision', input: decision.draft });
  assert.equal(reuseTarget.response.status, 200);
  const follow = { action: 'follow-watch', id: watch.body.id, decision: reuseTarget.body.id };
  assert.equal((await action({ ...follow, decision: otherDecision.id })).response.status, 400);
  assert.equal((await action(follow, outsider, b)).response.status, 400);
  assert.equal((await action({ action: 'invite', email: guest })).response.status, 200);
  assert.equal((await action(follow, outsider)).response.status, 200); // editors may follow sources (Phase 4)
  assert.equal((await action({ action: 'invite', email: guest, remove: true })).response.status, 200);
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await action(follow)).response.status, 200);
  const targets = await database.query('SELECT decision_id FROM watch_targets WHERE watch_id=$1', [watch.body.id]);
  assert.deepEqual(new Set(targets.rows.map(target => target.decision_id)), new Set([decision.id, reuseTarget.body.id]));
  assert.equal(targets.rowCount, 2);
  // A distinct locator: staging an already-followed locator reuses that source instead of creating one.
  const pendingNew = { kind: 'new', input: {
    title: 'Preview publisher watch', kind: 'publisher', locator: 'https://www.anthropic.com/research',
    topics: ['reports'], cadence: 'weekly', connectionId: null, active: false,
  } };
  const savePreview = {
    action: 'save-preview', input: decision.draft, requestId: randomUUID(), basedOn: decision.id,
    engineVersion: ENGINE_VERSION, seed: 478921, watches: [{ kind: 'existing', watchId: watch.body.id }, pendingNew],
  };
  const previewResult = simulate(savePreview.input, savePreview.seed);
  const previewCounts = async () => (await database.query(
    'SELECT (SELECT count(*)::int FROM decisions WHERE workspace_id=$1) AS decisions, ' +
    '(SELECT count(*)::int FROM runs WHERE workspace_id=$1) AS runs, ' +
    '(SELECT count(*)::int FROM watches WHERE workspace_id=$1) AS watches, ' +
    '(SELECT count(*)::int FROM watch_targets t JOIN watches w ON w.id=t.watch_id WHERE w.workspace_id=$1) AS targets',
    [a],
  )).rows[0];
  const beforePreview = await previewCounts();
  assert.equal((await action({ ...savePreview, engineVersion: 'old' })).response.status, 409);
  assert.equal((await action({ ...savePreview, input: foreignDraft })).response.status, 409);
  assert.equal((await action({ ...savePreview, watches: [
    ...savePreview.watches, { kind: 'new', input: { ...pendingNew.input, locator: 'http://example.com' } },
  ] })).response.status, 400);
  // Editors may stage sources, but only on hosts the workspace admitted; a refusal rolls back the whole save.
  const unadmitted = { kind: 'new', input: { ...pendingNew.input, kind: 'feed', locator: 'https://unadmitted-' + marker + '.example.org/feed' } };
  assert.equal((await action({ action: 'invite', email: guest })).response.status, 200);
  assert.equal((await action({ ...savePreview, watches: [unadmitted] }, outsider)).response.status, 403);
  assert.equal((await action({ action: 'invite', email: guest, remove: true })).response.status, 200);
  assert.deepEqual(await previewCounts(), beforePreview);

  const savedPreview = await action(savePreview);
  assert.equal(savedPreview.response.status, 200, JSON.stringify(savedPreview.body));
  assert.equal(savedPreview.body.run.decision_id, savedPreview.body.decisionId);
  assert.equal(savedPreview.body.run.seed, String(savePreview.seed));
  assert.deepEqual(savedPreview.body.run.result, previewResult);
  assert.deepEqual((await action(savePreview)).body, savedPreview.body);
  assert.equal((await action({ ...savePreview, seed: 3 })).response.status, 409);
  assert.deepEqual(await previewCounts(), {
    decisions: beforePreview.decisions + 1, runs: beforePreview.runs + 1,
    watches: beforePreview.watches + 1, targets: beforePreview.targets + 2,
  });
  const preservedTargets = await database.query('SELECT decision_id FROM watch_targets WHERE watch_id=$1', [watch.body.id]);
  assert.deepEqual(new Set(preservedTargets.rows.map(target => target.decision_id)),
    new Set([decision.id, reuseTarget.body.id, savedPreview.body.decisionId]));
  console.log('Passed atomic preview saves, stale engine and foreign evidence rejection, watch permissions, rollback, and idempotent retry.');
  const revisedInput = { ...savePreview.input, target: savePreview.input.target + 1 };
  const revisedPreview = { ...savePreview, input: revisedInput, requestId: randomUUID(), basedOn: undefined,
    decision: savedPreview.body.decisionId, prior: savedPreview.body.run.id, watches: [], seed: 891237 };
  const beforeRevision = await previewCounts();
  assert.equal((await action({ ...revisedPreview, decision: otherDecision.id })).response.status, 404);
  assert.equal((await action({ ...revisedPreview, prior: first.id })).response.status, 404);
  const updateSource = await action({ action: 'save-source', input: { title: 'Fictional new watch observation',
    origin: 'Fictional test', sourceKey: 'preview-revision:' + randomUUID(), kind: 'market', coverage: 'excerpt', modelAllowed: true,
    excerpts: [{ locator: 'Test update', text: 'A fictional new observation that has not been reviewed for this decision.' }] } });
  assert.equal(updateSource.response.status, 200);
  await database.query('UPDATE evidence_versions SET watch_id=$1 WHERE workspace_id=$2 AND id=$3', [watch.body.id, a, updateSource.body.id]);
  await database.query("INSERT INTO decision_signals (decision_id,evidence_id,status) VALUES ($1,$2,'reviewed'),($3,$2,'new')",
    [decision.id, updateSource.body.id, revisedPreview.decision]);
  const unreviewedRevision = await action({ ...revisedPreview, input: { ...revisedInput, evidenceIds: [updateSource.body.id] } });
  assert.equal(unreviewedRevision.response.status, 409);
  assert.match(unreviewedRevision.body.message, /Review the new source update/);
  assert.deepEqual(await previewCounts(), beforeRevision);
  const savedRevision = await action(revisedPreview);
  assert.equal(savedRevision.response.status, 200, JSON.stringify(savedRevision.body));
  assert.equal(savedRevision.body.decisionId, savedPreview.body.decisionId);
  assert.equal(savedRevision.body.run.prior_run_id, savedPreview.body.run.id);
  assert.deepEqual(savedRevision.body.run.result, simulate(revisedInput, revisedPreview.seed));
  assert.deepEqual(savedRevision.body.revisedAfter, []); // the new update is not in this run
  assert.deepEqual((await action(revisedPreview)).body, savedRevision.body);
  assert.equal((await action({ ...revisedPreview, decision: decision.id })).response.status, 409);
  assert.deepEqual((await database.query('SELECT result FROM runs WHERE id=$1', [savedPreview.body.run.id])).rows[0].result, savedPreview.body.run.result);
  assert.deepEqual(await previewCounts(), { ...beforeRevision, runs: beforeRevision.runs + 1 });
  console.log('Passed saved simulation versions, exact preview parity, source review, decision boundaries, and idempotent retry.');

  // Phase 4: host admission, company context, collections and the update inbox.
  assert.equal((await action({ action: 'detect-source', url: 'https://10.0.0.1/feed' })).response.status, 400);
  const contextInput = { companyBrief: 'Fictional B2B analytics company.', instructions: 'Report revenue in USD.' };
  assert.equal((await action({ action: 'invite', email: guest })).response.status, 200);
  const editorDetect = await action({ action: 'detect-source', url: unadmitted.input.locator }, outsider);
  assert.equal(editorDetect.response.status, 403, JSON.stringify(editorDetect.body));
  assert.equal((await action({ action: 'save-context', input: contextInput }, outsider)).response.status, 403);
  assert.equal((await action({ action: 'invite', email: guest, remove: true })).response.status, 200);
  assert.equal((await action({ action: 'save-context', input: contextInput }, outsider)).response.status, 404);
  assert.equal((await action({ action: 'save-context', input: contextInput })).response.status, 200);
  const storedContext = (await database.query('SELECT company_brief FROM workspace_context WHERE workspace_id=$1', [a])).rows[0];
  assert.equal(storedContext.company_brief, contextInput.companyBrief);
  const collection = await action({ action: 'save-source-set', input: { name: 'Smoke collection', kind: 'collection', watchIds: [watch.body.id], decisionIds: [] } });
  assert.equal(collection.response.status, 200, JSON.stringify(collection.body));
  assert.equal((await action({ action: 'follow-source-set', id: collection.body.id, decision: otherDecision.id })).response.status, 400);
  assert.equal((await action({ action: 'follow-source-set', id: collection.body.id, decision: revisedPreview.decision })).response.status, 200);
  const viaSet = await database.query('SELECT 1 FROM effective_watch_targets WHERE watch_id=$1 AND decision_id=$2', [watch.body.id, revisedPreview.decision]);
  assert.equal(viaSet.rowCount, 1);
  const update = { decision: revisedPreview.decision, evidence: updateSource.body.id };
  assert.equal((await action({ action: 'dismiss-update', ...update }, outsider, b)).response.status, 404);
  const draftBeforeDismiss = (await database.query('SELECT draft FROM decisions WHERE id=$1', [update.decision])).rows[0].draft;
  assert.equal((await action({ action: 'dismiss-update', ...update })).response.status, 200);
  assert.equal((await action({ action: 'dismiss-update', ...update })).response.status, 404);
  assert.deepEqual((await database.query('SELECT draft FROM decisions WHERE id=$1', [update.decision])).rows[0].draft, draftBeforeDismiss);
  // Restore brings a dismissed update back as new, only from dismissed, only in its own workspace.
  assert.equal((await action({ action: 'restore-update', ...update }, outsider, b)).response.status, 404);
  assert.equal((await action({ action: 'restore-update', ...update })).response.status, 200);
  assert.equal((await action({ action: 'restore-update', ...update })).response.status, 404);
  const restored = await database.query('SELECT status FROM decision_signals WHERE decision_id=$1 AND evidence_id=$2', [update.decision, update.evidence]);
  assert.equal(restored.rows[0].status, 'new');
  assert.equal((await action({ action: 'dismiss-update', ...update })).response.status, 200);
  // Check now on a decision page: decision-scoped and workspace-scoped (an empty subset reads nothing).
  const emptyCheck = await action({ action: 'check-sources', decision: update.decision, ids: [] });
  assert.equal(emptyCheck.response.status, 200, JSON.stringify(emptyCheck.body));
  assert.deepEqual(emptyCheck.body, { checked: [], remaining: 0, updates: [] });
  assert.equal((await action({ action: 'check-sources', decision: otherDecision.id, ids: [] })).response.status, 404);
  assert.equal((await action({ action: 'check-sources', decision: update.decision, ids: [] }, outsider, b)).response.status, 404);
  assert.equal((await action({ action: 'review-impact', decision: decision.id, evidence: updateSource.body.id }, outsider, b)).response.status, 404);
  assert.equal((await action({ action: 'review-impact', decision: decision.id, evidence: updateSource.body.id })).response.status, 200);
  const impact = await database.query("SELECT s.status, d.draft FROM decision_signals s JOIN decisions d ON d.id=s.decision_id WHERE s.decision_id=$1 AND s.evidence_id=$2",
    [decision.id, updateSource.body.id]);
  assert.equal(impact.rows[0].status, 'attached');
  assert.ok(impact.rows[0].draft.evidenceIds.includes(updateSource.body.id));
  const headline = await action({ action: 'save-source', input: { title: 'Fictional headline', origin: 'https://www.anthropic.com/news/fictional',
    sourceKey: 'smoke-headline:' + marker, kind: 'market', coverage: 'metadata', excerpts: [] } });
  assert.equal(headline.response.status, 200, JSON.stringify(headline.body));
  await database.query('UPDATE evidence_versions SET watch_id=$1 WHERE id=$2', [watch.body.id, headline.body.id]);
  await database.query('INSERT INTO decision_signals (decision_id,evidence_id) VALUES ($1,$2)', [decision.id, headline.body.id]);
  const headlineReview = await action({ action: 'review-impact', decision: decision.id, evidence: headline.body.id });
  assert.equal(headlineReview.response.status, 400);
  assert.match(headlineReview.body.message, /only a headline/);
  console.log('Passed source host admission, company context, collections, Review impact, headline-only refusal and dismissal.');
  if (process.env.COOKIN_SMOKE_LIVE_WATCH === '1') {
    assert.equal((await action({ action: 'refresh-watch', id: watch.body.id })).response.status, 200);
    const status = (await database.query('SELECT status,last_error FROM watches WHERE id=$1', [watch.body.id])).rows[0];
    assert.equal(status.status, 'ready', status.last_error);
    const discovered = (await database.query('SELECT id FROM evidence_versions WHERE watch_id=$1', [watch.body.id])).rows;
    assert.ok(discovered.length, 'The publisher returned no items');
    assert.equal((await action({ action: 'refresh-watch', id: watch.body.id })).response.status, 200);
    const repeated = (await database.query('SELECT count(*)::int AS items FROM evidence_versions WHERE watch_id=$1', [watch.body.id])).rows[0].items;
    assert.equal(repeated, discovered.length);
    console.log('Live Anthropic newsroom watch refreshed and deduplicated.');
  }
  const groqConnection = await action({ action: 'save-connection', provider: 'groq', label: 'Groq smoke test', key: 'local-smoke-placeholder' });
  assert.equal(groqConnection.response.status, 200, JSON.stringify(groqConnection.body));
  const groqSettings = await action({ action: 'model-settings', provider: 'groq', model: modelCatalog.groq.id, allowPrivate: false, allowExport: false });
  assert.equal(groqSettings.response.status, 200, JSON.stringify(groqSettings.body));
  console.log('Groq connection and model settings passed without a provider request.');
  // Phase 5: AI status and credential mode, without a provider request.
  const aiStatus = async (cookie = member, ws = a) => {
    const response = await fetch(origin + '/api/workspaces/' + ws + '/ai-status', { headers: { cookie } });
    return { status: response.status, body: await response.json() };
  };
  const managed = await aiStatus();
  assert.equal(managed.status, 200, JSON.stringify(managed.body));
  assert.ok(['cookin', 'none'].includes(managed.body.source), JSON.stringify(managed.body));
  assert.equal((await aiStatus(outsider)).status, 404);
  const ownKey = await action({ action: 'ai-credential-mode', mode: 'own_key' });
  assert.equal(ownKey.response.status, 200, JSON.stringify(ownKey.body));
  assert.equal((await aiStatus()).body.source, 'workspace');
  assert.equal((await action({ action: 'ai-credential-mode', mode: 'managed' })).response.status, 200);
  assert.equal((await action({ action: 'ai-credential-mode', mode: 'managed' }, outsider)).response.status, 404);
  console.log('AI status and credential mode passed without a provider request.');
  const preset = await action({ action: 'preset', input: { title: 'Workspace forecast', view: 'comparison',
    colors: ['#137663','#9b562a','#505aa0','#8b4760'], markers: ['circle','diamond','square','triangle-up'] } });
  assert.equal(preset.response.status, 200, JSON.stringify(preset.body));
  console.log('Passed local sign-in, workspace isolation, editor access and removal, report grants and revocation, imports and deduplication, same-seed reruns, decisions, outcomes, watches and presets.');

  async function openDemo(cookie?: string) {
    const session = await post('/api/demo/session', {}, cookie);
    assert.equal(session.response.status, 200, JSON.stringify(session.body));
    const cookieHeader = session.response.headers.getSetCookie()[0];
    assert.match(cookieHeader, /HttpOnly/i);
    const [, , workspaceId, , decisionId] = String(session.body.destination).split('/');
    if (!cookie) created.push(workspaceId);
    return { cookie: cookieHeader.split(';')[0], workspaceId, decisionId };
  }

  const sample = await openDemo();
  const otherSample = await openDemo();
  assert.deepEqual(await openDemo(sample.cookie), sample);
  assert.notEqual(sample.workspaceId, otherSample.workspaceId);
  const sampleAction = (body: unknown, cookie = sample.cookie) => action(body, cookie, sample.workspaceId);
  const original = (await database.query('SELECT id,seed,input FROM runs WHERE decision_id=$1', [sample.decisionId])).rows[0];
  // Session isolation is decided before any action runs; the sample's own report preview is the positive case.
  assert.match(await (await fetch(origin + '/reports/' + original.id, { headers: { cookie: sample.cookie } })).text(), /Sample workspace preview/);
  const sampleProbe = { action: 'grants', run: original.id };
  assert.equal((await sampleAction(sampleProbe, otherSample.cookie)).response.status, 401);
  assert.equal((await sampleAction(sampleProbe, member)).response.status, 404);
  assert.equal((await action(sampleProbe, sample.cookie, a)).response.status, 401);
  assert.equal((await sampleAction({ action: 'grant', run: original.id, email: guest })).response.status, 403);
  assert.equal((await sampleAction({ action: 'preview-source', provider: 'web', locator: 'https://www.anthropic.com/news' })).response.status, 403);

  const watchId = (await database.query("SELECT id FROM watches WHERE workspace_id=$1 AND kind='sample'", [sample.workspaceId])).rows[0].id;
  // The sample's fictional update is waiting on the decision page when the sample opens: no hidden Check now.
  const delivered = (await database.query('SELECT status FROM decision_signals WHERE decision_id=$1', [sample.decisionId])).rows;
  assert.deepEqual(delivered.map(row => row.status), ['new']);
  const sampleCheck = await sampleAction({ action: 'check-sources', decision: sample.decisionId });
  assert.equal(sampleCheck.response.status, 200, JSON.stringify(sampleCheck.body));
  assert.deepEqual(sampleCheck.body.checked.map((item: { id: string; result: { status: string } }) => [item.id, item.result.status]), [[watchId, 'ready']]);
  assert.equal(sampleCheck.body.updates.length, 1);
  for (let attempt = 0; attempt < 2; attempt++) {
    const refreshed = await sampleAction({ action: 'refresh-watch', id: watchId });
    assert.equal(refreshed.response.status, 200, JSON.stringify(refreshed.body));
    assert.equal(refreshed.body.ok, true);
  }
  const signals = (await database.query('SELECT evidence_id FROM decision_signals WHERE decision_id=$1', [sample.decisionId])).rows;
  assert.equal(signals.length, 1);
  const signal = signals[0].evidence_id;
  const updated: DecisionInput = { ...original.input, evidenceIds: [...original.input.evidenceIds, signal] };
  const sampleRun = { action: 'save-preview', decision: sample.decisionId, prior: original.id, seed: Number(original.seed),
    engineVersion: ENGINE_VERSION, watches: [] };
  const unreviewedSample = await sampleAction({ ...sampleRun, input: updated, requestId: randomUUID() });
  assert.equal(unreviewedSample.response.status, 409);
  assert.match(unreviewedSample.body.message, /review/);
  assert.equal((await sampleAction({ action: 'review-signal', decision: sample.decisionId, evidence: signal, status: 'attached' })).response.status, 200);
  // The Updates panel's Review impact in the sample: attaches without granting AI access.
  assert.equal((await sampleAction({ action: 'review-impact', decision: sample.decisionId, evidence: signal })).response.status, 200);
  assert.equal((await database.query("SELECT item->>'modelAllowed' AS allowed FROM evidence_versions WHERE id=$1", [signal])).rows[0].allowed, 'false');
  // The browser shows the prepared suggestion; loading it edits the draft, which is then saved like any preview.
  const suggestion = sampleAssessment(updated, [{ id: signal, sourceKey: sampleEvidence[2].sourceKey }]);
  assert.deepEqual(suggestion.options[1].citations, [signal]);
  const suggested = withSuggestedAssumptions(updated, suggestion);
  const revised = await sampleAction({ ...sampleRun, input: suggested, requestId: randomUUID() });
  assert.equal(revised.response.status, 200, JSON.stringify(revised.body));
  const revisedRun = revised.body.run;
  assert.equal(revisedRun.status, 'complete');
  assert.equal(revisedRun.prior_run_id, original.id);
  assert.equal(revisedRun.seed, original.seed);
  assert.deepEqual(revisedRun.result, simulate(suggested, Number(original.seed)));
  assert.equal(revisedRun.result.options.length, 3);
  assert.deepEqual(revised.body.revisedAfter, [signal]);
  // The demo's revised run now records "Revised after" like a team workspace's.
  const sampleSignal = (await database.query('SELECT resulting_run_id FROM decision_signals WHERE decision_id=$1 AND evidence_id=$2',
    [sample.decisionId, signal])).rows[0];
  assert.equal(sampleSignal.resulting_run_id, revisedRun.id);

  const sampleSave = { ...savePreview, requestId: randomUUID(), basedOn: sample.decisionId,
    input: suggested, watches: [{ kind: 'existing', watchId }] };
  assert.equal((await sampleAction({ ...sampleSave, watches: [pendingNew] })).response.status, 403);
  const sampleAtomic = await sampleAction(sampleSave);
  assert.equal(sampleAtomic.response.status, 200, JSON.stringify(sampleAtomic.body));
  const sampleTarget = await database.query('SELECT decision_id FROM watch_targets WHERE watch_id=$1 AND decision_id=$2',
    [watchId, sampleAtomic.body.decisionId]);
  assert.equal(sampleTarget.rowCount, 1);
  assert.deepEqual((await sampleAction(sampleSave)).body, sampleAtomic.body);

  const sampleChoice = await sampleAction({ action: 'choice', decision: sample.decisionId, requestId: randomUUID(),
    run: original.id, option: original.input.options[2].id, rationale: 'Keep advanced reports in Pro.' });
  assert.equal(sampleChoice.response.status, 200, JSON.stringify(sampleChoice.body));
  const billing = (await database.query("SELECT id FROM evidence_versions WHERE workspace_id=$1 AND source_key='sample-outcome'", [sample.workspaceId])).rows[0];
  const sampleOutcome = await sampleAction({ action: 'outcome', decision: sample.decisionId, requestId: randomUUID(), input: {
    value: 1058700, date: new Date().toISOString().slice(0, 10), evidenceId: billing.id, notes: 'Sample billing close',
  } });
  assert.equal(sampleOutcome.response.status, 200, JSON.stringify(sampleOutcome.body));
  const observation = (await database.query('SELECT observed_on>=horizon_on AS final FROM outcomes WHERE decision_id=$1', [sample.decisionId])).rows[0];
  assert.equal(observation.final, true);

  const previewUrl = origin + '/reports/' + revisedRun.id;
  const demoReport = await (await fetch(previewUrl, { headers: { cookie: sample.cookie } })).text();
  assert.match(demoReport, /Sample workspace preview/);
  assert.doesNotMatch(demoReport, /Fieldwork adds reporting/);
  assert.equal((await fetch(previewUrl, { redirect: 'manual', headers: { cookie: otherSample.cookie } })).status, 307);
  // "Start a fresh sample": a clean sample with its update waiting; the browser's previous sample is deleted.
  const fresh = await post('/api/demo/session', { fresh: true }, otherSample.cookie);
  assert.equal(fresh.response.status, 200, JSON.stringify(fresh.body));
  const [, , freshWorkspace, , freshDecision] = String(fresh.body.destination).split('/');
  created.push(freshWorkspace);
  assert.notEqual(freshWorkspace, otherSample.workspaceId);
  assert.equal((await database.query('SELECT 1 FROM workspaces WHERE id=$1', [otherSample.workspaceId])).rowCount, 0);
  assert.equal((await database.query("SELECT 1 FROM decision_signals WHERE decision_id=$1 AND status='new'", [freshDecision])).rowCount, 1);
  await database.query('UPDATE demo_sessions SET expires_at=now() WHERE workspace_id=$1', [sample.workspaceId]);
  assert.equal((await sampleAction(sampleProbe)).response.status, 401);
  console.log('Passed public sample session reuse and isolation, the delivered sample update, sample suggestion → same-seed revision with Revised after, outcome review, report access, a fresh sample, and expiry.');
} finally {
  for (const id of created) await database.query('DELETE FROM workspaces WHERE id=$1', [id]);
  if (userWasCreated) await database.query('DELETE FROM "user" WHERE email=$1', [guest]);
  await database.end();
}
