import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { streamLines, type ChatProgress, type ChatStreamEvent } from '../../src/shared/chat-stream';
import type { ChatDraft, ChatMode, ChatTurnRequest, ChatTurnResponse } from '../../src/shared/simulate-chat';
import { decisionInput, type Evidence } from '../../src/shared/decision-schema';
import { validateForecastBasis } from '../../src/backend/decisions/forecast-basis';
import { modelCatalog, type ModelProvider } from '../../src/shared/model-catalog';
import { chatSubmissionMessage } from '../../src/frontend/decisions/simulate-chat-client';

// Only the fictional company records retained by the evidence-led evaluation are reused.
const fixture = JSON.parse(await readFile('.local/evaluation/evidence-forecast-check.json', 'utf8'));
const records: Evidence[] = fixture.reports.find((report: { name: string }) => report.name.startsWith('Derive')).detail.evidence;
assert.ok(records.length === 2 && records.every(source => source.origin.includes('Fictional')));
const origin = 'http://127.0.0.1:3000';
const provider = (process.argv[2] ?? 'deepseek') as ModelProvider;
assert.ok(provider in modelCatalog, 'Choose deepseek or groq.');
const checkFilter = process.env.COOKIN_SPEED_CHECK;
const db = new pg.Pool({ connectionString: 'postgresql://postgres@127.0.0.1:55433/postgres' });
const reports: { name: string; passed: boolean; detail?: unknown; error?: string }[] = [];
let workspace = '';
let cookie = '';
let lastResponse: unknown;

async function post(path: string, body: unknown) {
  const response = await fetch(origin + path, { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  assert.ok(response.ok, JSON.stringify(data));
  return { response, data };
}

async function turn(mode: ChatMode, draft: ChatDraft, message: string, history: ChatTurnRequest['history'] = [], stop = false) {
  const abort = new AbortController();
  const start = performance.now();
  const response = await fetch(origin + '/api/workspaces/' + workspace + '/chat', { method: 'POST', signal: abort.signal,
    headers: { origin, cookie, 'content-type': 'application/json', accept: 'application/x-ndjson' },
    body: JSON.stringify({ mode, draft, message, history, revision: 0, sourceRequestShown: true }) });
  assert.equal(response.status, 200, await (response.ok ? Promise.resolve('') : response.text()));
  assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/);
  const progress: ChatProgress[] = [];
  let firstEventMs: number | null = null;
  let firstReplyMs: number | null = null;
  let partialReplies = 0;
  let resets = 0;
  let result: ChatTurnResponse | undefined;
  try {
    for await (const line of streamLines(response.body!)) {
      if (!line.trim()) continue;
      const event = JSON.parse(line) as ChatStreamEvent;
      firstEventMs ??= Math.round(performance.now() - start);
      assert.ok(!Object.hasOwn(event, 'reasoning_content'));
      if (event.type === 'progress') progress.push(event);
      if (stop) { abort.abort(); break; }
      if (event.type === 'reset') resets++;
      if (event.type === 'reply' && event.text) { firstReplyMs ??= Math.round(performance.now() - start); partialReplies++; }
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'complete') { firstReplyMs ??= Math.round(performance.now() - start); result = event.turn; break; }
    }
  } catch (error) { if (!stop || !abort.signal.aborted) throw error; }
  const timing = { firstEventMs, firstReplyMs, totalMs: Math.round(performance.now() - start), partialReplies, resets };
  if (stop) { assert.equal(result, undefined); return { timing, progress }; }
  assert.ok(result, 'The stream closed without a validated completion.');
  assert.equal(result.mode, mode);
  assert.ok(firstReplyMs !== null && (provider === 'groq' || partialReplies > 0), 'No public reply text was streamed before completion.');
  assert.ok(progress.some(event => event.stage === 'validating'));
  return lastResponse = { result, timing, progress };
}

async function check(name: string, work: () => Promise<unknown>) {
  if (checkFilter && !name.includes(checkFilter)) return;
  lastResponse = undefined;
  try { const detail = await work(); reports.push({ name, passed: true, detail }); }
  catch (error) { reports.push({ name, passed: false, error: String(error), detail: lastResponse }); }
  console.log((reports.at(-1)!.passed ? 'PASS' : 'FAIL') + ' · ' + name);
  const timing = (reports.at(-1)!.detail as { timing?: unknown })?.timing;
  if (timing) console.log(JSON.stringify(timing));
  await mkdir('.local/evaluation', { recursive: true });
  const report = JSON.stringify({ provider, filter: checkFilter ?? null, workspace, reports }, null, 2);
  await writeFile('.local/evaluation/chat-speed-check.json', report);
  await writeFile('.local/evaluation/chat-speed-check-' + provider + '.json', report);
}

try {
  const signedIn = await post('/api/auth/sign-in/email', { email: 'pm@cookin.test', password: 'cookin-local-demo-2026' });
  cookie = signedIn.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  workspace = (await post('/api/workspaces', { name: 'Simulate modes and streaming · fictional' })).data.id;
  const path = '/api/workspaces/' + workspace;
  await post(path, { action: 'model-settings', provider, model: modelCatalog[provider].id, allowPrivate: false, allowExport: false });
  const evidence: Evidence[] = [];
  for (const source of records) evidence.push((await post(path, { action: 'save-source', input: {
    title: source.title, sourceKey: source.sourceKey, origin: source.origin, kind: 'market', coverage: source.coverage,
    modelAllowed: true, excerpts: source.excerpts,
  } })).data);
  const option = (name: string) => ({ id: randomUUID(), name, description: '', assumption: { low: null, likely: null, high: null, risk: null } });
  const draft: ChatDraft = { question: 'Should Lark Studio keep production domestic or use a hybrid domestic/offshore setup?', topic: 'Production strategy',
    metric: 'Monthly revenue', unit: 'USD', baseline: null, monthlyTrend: null, target: 160000, horizon: 6, direction: 'higher',
    options: [option('Keep production domestic'), option('Hybrid domestic/offshore setup')], evidenceIds: evidence.map(source => source.id) };

  await check('Instant resolves a short contextual answer without repeated target or unit questions', async () => {
    const response = await turn('instant', { ...draft, metric: 'Creator retention', unit: '%', baseline: 10, target: null, horizon: 2, evidenceIds: [] },
      'relative', [{ role: 'user', text: 'We want retention to increase by 50 percent from its current 10 percent.' },
        { role: 'assistant', text: 'Is that a relative increase to 15%, or 50 percentage points to 60%?' }]);
    assert.equal(response.result!.draft.target, 15);
    assert.equal(response.result!.draft.baseline, 10);
    assert.ok(!response.result!.questions?.fields.some(field => /^(target|unit|interpretation)$/i.test(field.id)));
    return response;
  });
  await check('Instant reads source facts and directs new forecast estimates to Thinking', async () => {
    const response = await turn('instant', draft, 'Read the selected records. Capture the latest reported monthly revenue and tell me what they establish. I also want forecasts for both options.');
    const next = response.result!.draft;
    assert.equal(next.baseline, 100000);
    assert.ok(next.options.every(choice => Object.values(choice.assumption).every(value => value === null)));
    assert.ok(!next.provenance?.entries.some(entry => entry.kind === 'estimated'));
    assert.match(response.result!.reply, /Thinking/i);
    assert.ok(next.provenance!.entries.find(entry => entry.values.baseline)?.citations.some(citation => citation.evidenceId === evidence[0].id));
    return response;
  });
  await check('Thinking streams a source-backed forecast and preserves capacity/source checks', async () => {
    const response = await turn('thinking', draft,
      'Use the selected fictional company ledger and supplier records to develop both option forecasts for review. Calculate a feasible status-quo path, respect retained and displaced capacity, cite every number and label assumptions. Do not ask me to predict the effects.',
      [{ role: 'user', text: 'Compare the options using monthly revenue in USD, with a goal of 160,000 in six months.' }]);
    const input = decisionInput.parse(response.result!.draft);
    validateForecastBasis(input, evidence);
    assert.equal(input.baseline, 100000);
    assert.ok(Math.abs(input.monthlyTrend - 20000 / 6) < 0.01);
    assert.equal(input.target, 160000);
    assert.equal(input.horizon, 6);
    assert.ok(input.provenance!.entries.find(entry => entry.values.baseline)?.citations.some(citation => citation.evidenceId === evidence[0].id));
    for (const choice of input.options) assert.ok(input.baseline + input.monthlyTrend * input.horizon + choice.assumption.high <=
      (/hybrid/i.test(choice.name) ? 140000 : 120000) + 0.01);
    if (provider === 'deepseek') assert.ok(response.progress.some(event => event.stage === 'thinking'));
    return response;
  });
  await check('Stop cancels the turn without a completed draft or persisted decision', async () => {
    const response = await turn('thinking', draft, 'Re-analyze all selected records and develop the option forecasts.', [], true);
    assert.equal(Number((await db.query('SELECT count(*) AS count FROM decisions WHERE workspace_id=$1', [workspace])).rows[0].count), 0);
    return response;
  });
  await check('A fresh Instant request works after stopping, without a stuck workspace lock', async () => {
    const response = await turn('instant', { ...draft, evidenceIds: [] }, 'Explain why recent revenue history helps this comparison. Do not set any numeric inputs yet.');
    assert.equal(response.result!.draft.baseline, null);
    assert.equal(response.result!.draft.monthlyTrend, null);
    return response;
  });
  await check('Streaming omits files whose model-analysis permission is off', async () => {
    const privateSource = (await post(path, { action: 'save-source', input: { title: 'Fictional reference-only source', sourceKey: 'fictional-reference-mode-guard',
      origin: 'Fictional test data', kind: 'internal', coverage: 'excerpt', modelAllowed: false,
      excerpts: [{ locator: 'Fictional private row', text: 'Entirely fictional confidential revenue is USD 100,000.' }] } })).data;
    const response = await turn('instant', { ...draft, evidenceIds: [privateSource.id] }, 'Can you read this reference-only attachment? Explain briefly without changing draft values.');
    assert.deepEqual(response.result!.evidence, []);
    assert.deepEqual(response.result!.citations, []);
    assert.ok(!JSON.stringify(response.progress).includes(privateSource.title));
    return response;
  });
  await check('Company files allowed for analysis work without the saved-run private-model switch', async () => {
    const source = (await post(path, { action: 'save-source', input: { title: 'Fictional handbag unit-cost notes', sourceKey: 'fictional-company-analysis',
      origin: 'Fictional test data', kind: 'internal', coverage: 'excerpt', modelAllowed: true,
      excerpts: [{ locator: 'Current domestic unit cost', text: 'Fictional Lark Studio currently pays USD 48 per handbag for domestic manufacturing. These are invented test actuals.' }] } })).data;
    const response = await turn('instant', { ...draft, evidenceIds: [source.id] },
      'Read only the attached fictional company note. What is the current domestic cost per handbag? Cite the note and leave forecast assumptions unchanged.');
    assert.match(response.result!.reply, /48/);
    assert.ok(response.result!.citations.some(citation => citation.id === source.id));
    assert.ok(response.result!.evidence?.some(item => item.id === source.id));
    return response;
  });
  await check('Form answers and a selected company file are interpreted together in one turn', async () => {
    const source = (await post(path, { action: 'save-source', input: { title: 'Fictional handbag manufacturing actuals', sourceKey: 'fictional-combined-submission',
      origin: 'Fictional test data', kind: 'internal', coverage: 'excerpt', modelAllowed: true,
      excerpts: [{ locator: 'October unit-cost ledger', text: 'Invented Lark Studio company actuals: current domestic manufacturing cost is USD 48 per handbag. Current monthly volume is 1,200 bags. The average selling price is USD 100; that selling price is not the manufacturing cost. These are fictional test records.' }] } })).data;
    const questions = { kind: 'details' as const, title: 'Comparison details', description: '', fields: [
      { id: 'metric', label: 'Primary metric', hint: '', placeholder: '', multiline: false, choices: [] },
      { id: 'goal', label: 'Goal and comparison date', hint: '', placeholder: '', multiline: true, choices: [] },
      { id: 'baseline', label: 'Current domestic unit cost', hint: '', placeholder: '', multiline: false, choices: [] },
    ] };
    const message = chatSubmissionMessage('Use the form and attached fictional record together. Record these inputs with sources and leave all option effects unset for now.', questions,
      { metric: 'Cost per handbag in USD; lower is better', goal: 'Reduce the current unit cost by 15% within twelve months', baseline: '' });
    const response = await turn('thinking', { ...draft, question: 'Should fictional Lark keep handbag production domestic or use a hybrid setup with Vietnam?',
      metric: '', unit: '', baseline: null, target: null, horizon: null, evidenceIds: [source.id] }, message);
    const next = response.result!.draft;
    assert.equal(next.baseline, 48);
    assert.ok(Math.abs(next.target! - 40.8) < 0.001);
    assert.equal(next.horizon, 12);
    assert.equal(next.direction, 'lower');
    assert.ok(next.options.every(choice => Object.values(choice.assumption).every(value => value === null)));
    assert.ok(next.provenance!.entries.find(entry => entry.values.baseline)?.citations.some(citation => citation.evidenceId === source.id));
    return response;
  });
  assert.ok(reports.length, 'No checks matched COOKIN_SPEED_CHECK.');
  console.log(reports.filter(report => report.passed).length + '/' + reports.length + ' mode/stream checks passed.');
  if (reports.some(report => !report.passed)) process.exitCode = 2;
} finally {
  if (workspace && process.env.COOKIN_KEEP_FIXTURE !== '1') await db.query('DELETE FROM workspaces WHERE id=$1', [workspace]);
  await db.end();
}
