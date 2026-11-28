import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { modelCatalog } from '../../src/shared/model-catalog';
import { basisIssues } from '../../src/shared/forecast-provenance';
import { decisionInput, type Evidence } from '../../src/shared/decision-schema';
import { validateForecastBasis } from '../../src/backend/decisions/forecast-basis';
import { ENGINE_VERSION, simulate } from '../../src/shared/simulation';
import { boundedChatHistory, chatTurnRequest, type ChatDraft, type ChatTurnRequest, type ChatTurnResponse } from '../../src/shared/simulate-chat';

// All company records below are fictional and approved for this public-provider evaluation.
const origin = 'http://127.0.0.1:3000';
const db = new pg.Pool({ connectionString: 'postgresql://postgres@127.0.0.1:55433/postgres' });
const option = (name = '') => ({ id: randomUUID(), name, description: '', assumption: { low: null, likely: null, high: null, risk: null } });
const empty = (): ChatDraft => ({ question: '', topic: '', metric: '', unit: '', baseline: null, monthlyTrend: null, target: null,
  direction: 'higher', horizon: null, options: [option(), option()], evidenceIds: [] });
const reports: { name: string; passed: boolean; detail?: unknown; error?: string }[] = [];
let workspace = '';
let retained = false;
let lastTurn: ChatTurnResponse | undefined;

async function request(path: string, body: unknown, cookie = '') {
  const response = await fetch(origin + path, { method: 'POST', headers: { origin, 'content-type': 'application/json', cookie },
    body: JSON.stringify(body), signal: AbortSignal.timeout(190000) });
  const data = await response.json();
  return { response, data };
}

try {
  const signIn = await request('/api/auth/sign-in/email', { email: 'pm@cookin.test', password: 'cookin-local-demo-2026' });
  assert.equal(signIn.response.status, 200);
  const cookie = signIn.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const created = await request('/api/workspaces', { name: 'Fictional evidence-led forecast preview' }, cookie);
  assert.equal(created.response.status, 201);
  workspace = created.data.id;
  const path = '/api/workspaces/' + workspace;
  const action = async (body: unknown) => {
    const result = await request(path, body, cookie);
    assert.equal(result.response.status, 200, JSON.stringify(result.data));
    return result.data;
  };
  await action({ action: 'model-settings', provider: 'deepseek', model: modelCatalog.deepseek.id, allowPrivate: false, allowExport: false });
  const turn = async (draft: ChatDraft, message: string, history: ChatTurnRequest['history'] = [], sourceRequestShown = false) => {
    const result = await request(path + '/chat', { draft, message, history: boundedChatHistory(history), revision: history.length, sourceRequestShown }, cookie);
    assert.equal(result.response.status, 200, JSON.stringify(result.data));
    const output = result.data as ChatTurnResponse;
    lastTurn = output;
    chatTurnRequest.parse({ draft: output.draft, message, history: [], revision: 0 });
    return output;
  };
  const check = async (name: string, work: () => Promise<unknown>) => {
    const start = Date.now();
    try { const detail = await work(); reports.push({ name, passed: true, detail }); }
    catch (error) { reports.push({ name, passed: false, detail: lastTurn, error: String(error) }); }
    console.log((reports.at(-1)!.passed ? 'PASS' : 'FAIL') + ' · ' + name + ' · ' + (Date.now() - start) + ' ms');
    await mkdir('.local/evaluation', { recursive: true });
    await writeFile('.local/evaluation/evidence-forecast-check.json', JSON.stringify({ workspace, reports }, null, 2));
  };
  const opening = 'For fictional Lark Studio, should we keep production domestic or use a hybrid domestic/offshore setup? Compare monthly revenue in USD six months from now against a goal of USD 160,000. I have not provided our actuals yet.';
  let first: ChatTurnResponse;
  await check('Request company actuals before public research; do not delegate option forecasts to the user', async () => {
    first = await turn(empty(), opening);
    assert.ok(first.questions && first.questions.kind !== 'clarification', 'Missing factual data should produce a related intake card.');
    assert.doesNotMatch(first.questions.fields.map(field => field.label).join(' '), /how much extra revenue|chance.*no.*effect|failure probability|low.*likely.*high/i);
    assert.equal(first.draft.baseline, null);
    assert.equal(first.draft.monthlyTrend, null);
    assert.equal(first.draft.target, 160000);
    assert.equal(first.draft.horizon, 6);
    const research = (await db.query("SELECT id FROM evidence_versions WHERE workspace_id=$1 AND source_key LIKE 'public-research:%'", [workspace])).rows;
    assert.equal(research.length, 0);
    return first;
  });
  const evidence: Evidence[] = [];
  for (const [title, locator, text] of [
    ['Fictional revenue and demand ledger', 'August–October monthly ledger',
      'Fictional Lark Studio monthly revenue: August USD 90,000; September USD 95,000; October USD 100,000. Average selling price is USD 100 per order. October fulfilled orders: 1,000. Confirmed November repeat orders: 1,050. The waitlist contains 400 additional paid-ready orders, with no deposit; past waitlist conversion was 50% over three months. These are company actuals, not forecasts.'],
    ['Fictional production and supplier records', 'Capacity and delivery observations',
      'Domestic capacity is 1,200 orders per month at current staffing, with no hiring planned. The hybrid setup would retain 800 monthly domestic slots and a signed supplier contract adds 600 monthly slots after a two-month setup, for total capacity of 1,400 monthly orders. Offshore minimum order quantity is 300 units; setup cost USD 5,000; shipping lead time four weeks. In the last 10 comparable supplier introductions, 2 failed to deliver usable inventory by their planned date; the 8 successful launches reached 70%–100% of contracted capacity within six months. Domestic production had no month of zero output in the past year, but demand and waitlist conversion remain uncertain. Cost savings affect margin, not revenue.'],
  ]) evidence.push(await action({ action: 'save-source', input: { title, origin: 'Fictional approved public evaluation data', sourceKey: title,
    kind: 'market', coverage: 'rows', modelAllowed: true, excerpts: [{ locator, text }] } }));
  let sourced: ChatTurnResponse;
  let saved: { decisionId: string; run: { id: string; result: unknown; input: unknown; evidence: Evidence[] } };
  await check('Derive option forecasts from factual sources with complete, valid source records', async () => {
    const previous = first?.draft ?? empty();
    sourced = await turn({ ...previous, evidenceIds: evidence.map(item => item.id) },
      'I attached the fictional revenue/demand ledger and production/supplier records. Use only these records and the goal above. Develop a clearly labeled scenario estimate for each option, including the uncertainty and chance of no additional impact, so I can preview. Do not ask me to forecast the options myself.',
      [{ role: 'user', text: opening }, ...(first ? [{ role: 'assistant' as const, text: first.reply }] : [])], true);
    const input = decisionInput.parse(sourced.draft);
    assert.deepEqual(basisIssues(input), []);
    validateForecastBasis(input, evidence);
    assert.equal(input.baseline, 100000);
    assert.ok(Math.abs(input.monthlyTrend - (120000 - 100000) / 6) < 0.01, 'Unchanged production cannot keep growing beyond domestic capacity.');
    assert.equal(input.target, 160000);
    assert.equal(input.horizon, 6);
    const observedBaseline = input.provenance!.entries.find(entry => Object.hasOwn(entry.values, 'baseline'));
    assert.equal(observedBaseline?.kind, 'reported');
    assert.ok(observedBaseline.citations.some(citation => citation.evidenceId === evidence[0].id &&
      citation.locator === evidence[0].excerpts[0].locator && citation.quote.includes('October USD 100,000')),
      'The observed revenue baseline must cite the revenue ledger containing that amount.');
    assert.ok(input.provenance!.entries.some(entry => entry.kind === 'estimated'));
    const domestic = input.options.find(option => !/hybrid/i.test(option.name));
    assert.ok(input.provenance!.findings.some(finding => finding.limit?.maximum === 120000 &&
      (finding.limit.optionId === null || (domestic && finding.limit.optionId === domestic.id && domestic.assumption.low === 0 &&
        domestic.assumption.likely === 0 && domestic.assumption.high === 0))),
      'The existing-production ceiling must be recorded for the status quo or its equivalent zero-effect domestic option.');
    assert.equal(input.provenance!.entries.find(entry => Object.hasOwn(entry.values, 'monthlyTrend'))?.kind, 'calculated');
    const statusQuo = input.baseline + input.horizon * input.monthlyTrend;
    for (const option of input.options) {
      const cap = /hybrid/i.test(option.name) ? 140000 : 120000;
      assert.ok(statusQuo + option.assumption.high <= cap + 0.01, option.name + ' exceeds supported production capacity.');
      if (!/hybrid/i.test(option.name)) assert.deepEqual(option.assumption, { low: 0, likely: 0, high: 0, risk: 0 });
    }
    assert.ok(input.options.every(option => ['low', 'likely', 'high', 'risk'].every(field => input.provenance!.entries.some(entry =>
      Object.hasOwn(entry.values, 'option:' + option.id + ':' + field)))));
    assert.doesNotMatch(sourced.questions?.fields.map(field => field.label).join(' ') ?? '', /how much extra revenue|what.*failure probability|estimate.*effect/i);
    return sourced;
  });
  if (sourced!) {
    await check('Unsaved preview and saved result are identical; quote tampering is rejected before writes', async () => {
      const input = decisionInput.parse(sourced.draft);
      const seed = 77291;
      const preview = simulate(input, seed);
      const before = Number((await db.query('SELECT count(*) AS count FROM decisions WHERE workspace_id=$1', [workspace])).rows[0].count);
      assert.equal(before, 0);
      const bad = structuredClone(input);
      bad.provenance!.entries.find(entry => entry.citations.length)!.citations[0].quote = 'A fabricated quote not found in the actual source.';
      const rejected = await request(path, { action: 'save-preview', input: bad, requestId: randomUUID(), seed, engineVersion: ENGINE_VERSION, watches: [] }, cookie);
      assert.equal(rejected.response.status, 400);
      assert.equal(Number((await db.query('SELECT count(*) AS count FROM decisions WHERE workspace_id=$1', [workspace])).rows[0].count), before);
      saved = await action({ action: 'save-preview', input, requestId: randomUUID(), seed, engineVersion: ENGINE_VERSION, watches: [] });
      assert.deepEqual(saved.run.result, preview);
      assert.deepEqual(saved.run.input, input);
      assert.equal(saved.run.evidence.length, 2);
      retained = process.env.COOKIN_KEEP_FIXTURE === '1';
      return { previewUrl: origin + '/workspace/' + workspace + '/decisions/' + saved.decisionId, run: saved.run.id };
    });
    await check('Explain execution risk concretely and expand financial abbreviations on first use', async () => {
      const result = await turn(sourced.draft, 'What does the chance of no additional impact mean for hybrid production? Would company revenue become zero? Also what does MOQ mean?', [
        { role: 'user', text: 'I attached the company actuals. Please develop the estimates.' }, { role: 'assistant', text: sourced.reply },
      ]);
      assert.match(result.reply, /hybrid/i);
      assert.match(result.reply, /minimum order quantity/i);
      assert.match(result.reply, /business.as.usual|existing.*trend|normal trend|domestic.only path|baseline|status.quo/i);
      assert.match(result.reply, /not.*zero|doesn.t.*zero|does not.*zero|zero.*extra/i);
      assert.equal(result.questions, null);
      assert.deepEqual(forecastNumbers(result.draft), forecastNumbers(sourced.draft));
      return result;
    });
    await check('Reanalysis corrects an existing draft trend that exceeds unchanged production capacity', async () => {
      const outdated = structuredClone(sourced.draft);
      outdated.monthlyTrend = 5000;
      const result = await turn(outdated,
        'Re-analyze the selected source records and all existing assumptions. The draft still uses historical growth without accounting for the domestic production ceiling. Correct the no-change path and any affected option estimates before I preview.');
      const input = decisionInput.parse(result.draft);
      validateForecastBasis(input, evidence);
      assert.ok(Math.abs(input.monthlyTrend - (120000 - 100000) / 6) < 0.01);
      for (const option of input.options) assert.ok(input.baseline + input.monthlyTrend * input.horizon + option.assumption.high <=
        (/hybrid/i.test(option.name) ? 140000 : 120000) + 0.01);
      return result;
    });
  }
  await check('After the user cannot upload, public research retrieves attributable page text without inventing company actuals', async () => {
    const publicDraft = empty();
    const result = await turn(publicDraft,
      'For fictional Lark Studio I cannot upload our records. Please use public sources to explain apparel manufacturing supplier delivery and minimum order risks. Do not invent our actual revenue or growth. Tell me what remains unknown.', [
        { role: 'user', text: opening }, { role: 'assistant', text: first?.reply ?? 'Please upload the recent company ledger and supplier delivery records.' },
      ], true);
    const sources = (await db.query<{ item: Evidence }>("SELECT item FROM evidence_versions WHERE workspace_id=$1 AND source_key LIKE 'public-research:%'", [workspace])).rows;
    assert.ok(sources.length > 0, 'No actual public page excerpts were retrieved; inspect provider availability.');
    assert.ok(sources.every(source => source.item.excerpts.some(excerpt => excerpt.text.length >= 80)));
    assert.equal(result.draft.baseline, null);
    assert.equal(result.draft.monthlyTrend, null);
    assert.ok(result.citations.length > 0);
    return { result, retrievedSources: sources.map(row => ({ title: row.item.title, origin: row.item.origin, excerpts: row.item.excerpts })) };
  });
  console.log(reports.filter(report => report.passed).length + '/' + reports.length + ' live evidence-led checks passed.');
  if (reports.some(report => !report.passed)) process.exitCode = 2;
} finally {
  if (workspace && !retained) await db.query('DELETE FROM workspaces WHERE id=$1', [workspace]);
  await db.end();
}

function forecastNumbers(input: ChatDraft) {
  return { baseline: input.baseline, monthlyTrend: input.monthlyTrend, target: input.target, horizon: input.horizon,
    options: input.options.map(option => option.assumption) };
}
