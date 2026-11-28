import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { z } from 'zod';
import { applyForecastBasis, modelSafeInput, validateCitations, validateForecastBasis } from '../../src/backend/decisions/forecast-basis';
import { searchPublicEvidence } from '../../src/backend/decisions/public-research';
import { reportView } from '../../src/backend/decisions/saved-reports';
import type { Run } from '../../src/backend/decisions/decision-records';
import type { providerFetch } from '../../src/backend/infrastructure/source-network';
import { basisIssues, basisProposal, forecastLimitIssues, manualBasis, riskExplanation } from '../../src/shared/forecast-provenance';
import type { Evidence, EvidenceInput } from '../../src/shared/decision-schema';
import { sampleDecision } from '../../src/shared/packaging-sample';
import { restoreChatDraft, type ChatDraft } from '../../src/shared/simulate-chat';
import { simulate } from '../../src/shared/simulation';

const source: Evidence = {
  id: randomUUID(), title: 'Fictional company actuals', origin: 'Fictional approved public fixture', sourceKey: 'basis-test',
  kind: 'market', coverage: 'rows', modelAllowed: true, imported_at: new Date().toISOString(),
  excerpts: [{ locator: 'Revenue history', text: 'Monthly revenue was USD 900,000 in August and USD 1,000,000 in September. Capacity is 12,000 orders.' }],
};
const citation = { evidenceId: source.id, locator: 'Revenue history', quote: 'Monthly revenue was USD 900,000 in August and USD 1,000,000 in September.' };
const context = { sources: [source], userMessages: ['The goal is 1.5 million in six months.'], producer: 'Test model' };
const proposal = (change: Partial<z.infer<typeof basisProposal>> = {}): z.infer<typeof basisProposal> => ({
  fields: ['baseline'], optionId: null, optionName: null, kind: 'reported', explanation: 'Latest observed monthly revenue.',
  citations: [citation], userMessage: null, assumptions: [], inputs: [], ...change,
});
const fixture = (): ChatDraft => ({ ...structuredClone(sampleDecision), evidenceIds: [] });

test('source-backed observations and model estimates retain their different classifications and exact quotes', () => {
  const previous = fixture();
  previous.baseline = 900000;
  const next = { ...previous, baseline: 1000000 };
  const result = applyForecastBasis(previous, next, [proposal(), proposal({
    fields: ['low', 'likely', 'high', 'risk'], optionId: next.options[1].id, kind: 'estimated',
    explanation: 'Scenario estimate constrained by company revenue and capacity.', assumptions: ['Capacity can be used after the launch.'], inputs: ['baseline'],
  })], [{ text: 'Capacity may limit the benefit of expansion.', kind: 'inference', citations: [citation], inputs: ['baseline'], limit: null }], context);
  assert.deepEqual(result.evidenceIds, [source.id]);
  assert.equal(result.provenance.entries.find(entry => entry.values.baseline)?.kind, 'reported');
  const estimate = result.provenance.entries.find(entry => entry.kind === 'estimated')!;
  assert.equal(estimate.dependencies.baseline, 1000000);
  assert.deepEqual(estimate.citations, [{ ...citation, quote: source.excerpts[0].text }]);
  assert.equal(result.provenance.findings[0].kind, 'inference');
  assert.deepEqual(basisIssues(result), []);
  validateForecastBasis(restoreChatDraft(result), [source]);
  assert.deepEqual(manualBasis(undefined, restoreChatDraft(result)).provenance, result.provenance);
  assert.throws(() => applyForecastBasis(previous, next, [proposal({ citations: [{ evidenceId: source.id, locator: 'Revenue ledger' }] })], [], context), /same source/);
  const changedOption = structuredClone(result);
  changedOption.options[1].description = 'Use a completely different supplier.';
  assert.ok(basisIssues(changedOption).includes('option:' + changedOption.options[1].id + ':likely'));
  const withoutSource = manualBasis(restoreChatDraft(result), { ...restoreChatDraft(result), evidenceIds: [] });
  assert.deepEqual(withoutSource.provenance!.findings, []);
});

test('a valid locator from another source cannot silently select an unrelated excerpt', () => {
  const unrelated = { ...source, id: randomUUID(), title: 'Supplier records', excerpts: [{ locator: 'Capacity', text: 'Capacity is 12,000 orders.' }] };
  const previous = fixture();
  assert.throws(() => applyForecastBasis(previous, { ...previous, baseline: 1000000 }, [proposal({
    citations: [{ evidenceId: unrelated.id, locator: 'Revenue history' }],
  })], [], { ...context, sources: [source, unrelated] }), /same source/);
});

test('changed numbers require a basis, and reported/estimated numbers cannot be supported by fabricated or empty quotes', () => {
  const previous = fixture();
  const changed = { ...previous, baseline: 1100000 };
  assert.throws(() => applyForecastBasis(previous, changed, [], [], context), /changed values/);
  for (const bad of [{ ...citation, evidenceId: randomUUID() }, { ...citation, locator: 'Made-up page' },
    { ...citation, quote: 'The company revenue was 99 million.' }, { ...citation, quote: '   ' }]) {
    assert.throws(() => validateCitations([bad], [source]), /available selected excerpt/);
  }
  assert.equal(basisProposal.safeParse(proposal({ citations: [{ evidenceId: source.id, locator: ' ' }] })).success, false);
  const estimated = applyForecastBasis(previous, changed, [proposal({ kind: 'estimated', assumptions: [] })], [], context);
  assert.deepEqual(estimated.provenance.entries.at(-1)!.assumptions, [proposal().explanation]);
  const repeated = applyForecastBasis(previous, changed, [proposal(), proposal()], [], context);
  assert.equal(repeated.provenance.entries.filter(entry => Object.hasOwn(entry.values, 'baseline')).length, 1);
});

test('company actuals described in chat can support labeled estimates without forcing another upload', () => {
  const previous = fixture();
  const actuals = 'Our monthly revenue is 1 million USD and production capacity is 12,000 orders.';
  const result = applyForecastBasis(previous, previous, [proposal({
    fields: ['low', 'likely', 'high', 'risk'], optionId: previous.options[1].id, kind: 'estimated',
    citations: [], userMessage: 0, inputs: ['baseline'], assumptions: ['Demand stays within the stated production capacity.'],
  })], [], { ...context, sources: [], userMessages: [actuals] });
  assert.deepEqual(basisIssues(result), []);
  assert.equal(result.provenance.entries.at(-1)!.kind, 'estimated');
  assert.equal(result.provenance.entries.at(-1)!.userQuote, actuals);
});

test('direct source and user observations are roots while calculated dependency cycles remain invalid', () => {
  const previous = fixture();
  const next = { ...previous, baseline: 1000000, target: 1500000, horizon: 6 };
  const result = applyForecastBasis(previous, next, [proposal({ inputs: ['baseline', 'target', 'horizon', 'question'] }),
    proposal({ fields: ['target', 'horizon'], kind: 'user', citations: [], userMessage: 0, inputs: ['baseline', 'target', 'horizon'] }),
  ], [], context);
  assert.deepEqual(basisIssues(result), []);
  const baseline = result.provenance.entries.find(entry => Object.hasOwn(entry.values, 'baseline'))!;
  assert.deepEqual(baseline.dependencies, { question: next.question });
  assert.deepEqual(result.provenance.entries.find(entry => Object.hasOwn(entry.values, 'target'))!.dependencies, {});
  assert.throws(() => applyForecastBasis(previous, previous, [proposal({ kind: 'calculated', inputs: ['monthlyTrend'] }),
    proposal({ fields: ['monthlyTrend'], kind: 'calculated', inputs: ['baseline'] }),
  ], [], context), /circular/);
});

test('self references do not create spurious cycles but cross-field calculations retain their dependencies', () => {
  const previous = fixture();
  const result = applyForecastBasis(previous, previous, [proposal({ fields: ['baseline', 'monthlyTrend'], kind: 'calculated', inputs: ['baseline'] })], [], context);
  assert.deepEqual(basisIssues(result), []);
  assert.deepEqual(result.provenance.entries.find(entry => Object.hasOwn(entry.values, 'baseline'))!.dependencies, {});
  assert.equal(result.provenance.entries.find(entry => Object.hasOwn(entry.values, 'monthlyTrend'))!.dependencies.baseline, previous.baseline);
  assert.ok(basisIssues({ ...result, baseline: previous.baseline! + 1 }).includes('monthlyTrend'));
  assert.throws(() => applyForecastBasis(previous, previous, [proposal({ kind: 'calculated', citations: [], inputs: ['baseline'] })], [], context), /missing or outdated/);
  assert.throws(() => applyForecastBasis(previous, previous, [proposal({ fields: ['baseline', 'monthlyTrend'], kind: 'calculated', inputs: ['baseline', 'monthlyTrend'] })], [], context), /circular/);
});

test('a zero-effect option does not require the user to guess a redundant risk probability', () => {
  const previous = fixture();
  previous.options[0].assumption.risk = null;
  const result = applyForecastBasis(previous, previous, [proposal({ fields: ['low', 'likely', 'high'], optionId: previous.options[0].id,
    kind: 'calculated', explanation: 'Unchanged operations define the status quo.', inputs: ['baseline'],
  })], [], context);
  assert.equal(result.options[0].assumption.risk, 0);
  assert.equal(previous.options[0].assumption.risk, null);
  const basis = result.provenance.entries.find(entry => Object.hasOwn(entry.values, 'option:' + previous.options[0].id + ':risk'))!;
  assert.equal(basis.kind, 'calculated');
  assert.match(basis.explanation, /redundant/);
  assert.deepEqual(basisIssues(result), []);
});

test('arithmetic may use earlier conversation context without requiring the result to appear literally in the latest message', () => {
  const previous = { ...fixture(), metric: 'Creator retention', unit: '%', baseline: 10, target: null };
  const result = applyForecastBasis(previous, { ...previous, target: 15 }, [proposal({
    fields: ['target'], kind: 'calculated', citations: [], userMessage: 0,
    explanation: 'A relative 50% increase from 10% is 15%.', inputs: ['baseline'],
  })], [], { ...context, userMessages: ['We want a 50% increase.', 'relative'] });
  assert.equal(result.target, 15);
  assert.deepEqual(basisIssues(result), []);
  const contextual = applyForecastBasis(previous, { ...previous, target: 15 }, [proposal({
    fields: ['target'], kind: 'calculated', citations: [], userMessage: null, inputs: [], explanation: '10% × 1.5 = 15%.',
  })], [], { ...context, userMessages: ['We want a 50% increase from 10% retention.', 'relative'] });
  assert.match(contextual.provenance.entries.at(-1)!.userQuote!, /50% increase.*\n\nrelative/);
  assert.equal(contextual.provenance.entries.at(-1)!.kind, 'calculated');
  assert.throws(() => applyForecastBasis(previous, { ...previous, target: 15 }, [proposal({
    fields: ['target'], kind: 'user', citations: [], userMessage: 24,
  })], [], context), /existing userSources/);
});

test('using a historical failure ratio as a future execution probability is labeled as a model estimate', () => {
  const previous = fixture();
  const next = structuredClone(previous);
  next.options[1].assumption.risk = 20;
  const result = applyForecastBasis(previous, next, [proposal({ fields: ['risk'], optionId: next.options[1].id,
    kind: 'calculated', explanation: 'Two of ten earlier launches failed, so this option uses 20%.',
  })], [], context);
  const record = result.provenance.entries.find(entry => Object.hasOwn(entry.values, 'option:' + next.options[1].id + ':risk'))!;
  assert.equal(record.kind, 'estimated');
  assert.ok(record.assumptions.some(assumption => assumption.includes('future option')));
});

test('editing an input or removing its selected source invalidates dependent calculations, including dependency cycles', () => {
  const start = fixture();
  const result = applyForecastBasis(start, start, [proposal(), proposal({ fields: ['monthlyTrend'], kind: 'calculated',
    explanation: 'Difference between the two observed months.', inputs: ['baseline'] })], [], context);
  assert.deepEqual(basisIssues(result), []);
  assert.ok(basisIssues({ ...result, baseline: result.baseline! + 1 }).includes('monthlyTrend'));
  assert.ok(basisIssues({ ...result, unit: 'EUR' }).includes('baseline'));
  const modelInput = modelSafeInput({ ...result, monthlyTrend: 999 }, [source.id]);
  assert.ok(!modelInput.provenance!.entries.some(entry => Object.hasOwn(entry.values, 'monthlyTrend')));
  assert.deepEqual(modelInput.provenance!.findings, []);
  assert.ok(basisIssues({ ...result, evidenceIds: [] }).includes('baseline'));
  const cycle = structuredClone(result);
  cycle.provenance.entries.find(entry => entry.values.baseline)!.dependencies.monthlyTrend = cycle.monthlyTrend!;
  assert.ok(basisIssues(cycle).includes('baseline'));
  const removed = applyForecastBasis(result, { ...result, evidenceIds: [] }, [], [], context);
  assert.deepEqual(removed.evidenceIds, []);
  assert.throws(() => validateForecastBasis(restoreChatDraft(removed), []), /missing or outdated/);
});

test('manual assumptions are explicit user inputs and source metadata does not change deterministic simulation results', () => {
  const original = manualBasis(undefined, structuredClone(sampleDecision));
  const next = manualBasis(original, { ...original, baseline: 1200000 });
  const entry = next.provenance!.entries.find(entry => entry.values.baseline === 1200000)!;
  assert.equal(entry.kind, 'user');
  assert.match(entry.explanation, /not a verified source/);
  assert.deepEqual(basisIssues(next), []);
  assert.deepEqual(simulate(next, 61728), simulate({ ...next, provenance: undefined }, 61728));
  assert.equal(manualBasis(next, { ...next }).provenance, next.provenance);
  assert.ok(!manualBasis(next, { ...next, baseline: NaN }).provenance!.entries.some(entry => Object.hasOwn(entry.values, 'baseline')));
  assert.match(riskExplanation('Stay domestic', 20), /Stay domestic.*20%.*business-as-usual/);
  assert.match(riskExplanation('Stay domestic', { low: 0, likely: 0, high: 0, risk: 0 }), /always follows.*separate execution-risk.*cannot change/);
});

test('unselected/private source quotations are removed from model payloads and all raw provenance stays out of shared reports', () => {
  const start = fixture();
  const result = applyForecastBasis(start, start, [proposal({ userMessage: 0 })], [
    { text: 'Sensitive supporting conclusion', kind: 'inference', citations: [citation], inputs: [], limit: null },
  ], context);
  const sanitized = modelSafeInput(result, []);
  assert.ok(!sanitized.provenance!.entries.some(entry => entry.citations.length));
  assert.deepEqual(sanitized.provenance!.findings, []);
  const input = restoreChatDraft(result);
  const run = { id: randomUUID(), input, result: simulate(input, 4), created_at: new Date() } as Run;
  const shared = reportView(run);
  assert.equal(shared.hasProvenance, true);
  const encoded = JSON.stringify(shared);
  assert.doesNotMatch(encoded, /Sensitive supporting conclusion|Latest observed monthly revenue|The goal is 1.5 million/);
  assert.ok(!('provenance' in shared.input));
  assert.deepEqual(shared.input.evidenceIds, []);
});

test('source-supported endpoint boundaries reject inconsistent forecasts without changing the seeded engine', () => {
  const previous = fixture();
  assert.throws(() => applyForecastBasis(previous, previous, [], [{
    text: 'The baseline path cannot exceed the reported ceiling.', kind: 'inference', citations: [citation], inputs: [],
    limit: { optionId: null, optionName: null, minimumEndpoint: 0, maximumEndpoint: 1000000 },
  }], context), /above its sourced maximum/);
  const input = applyForecastBasis(previous, previous, [], [{
    text: 'The comparison respects this source-supported ceiling.', kind: 'inference', citations: [citation], inputs: [],
    limit: { optionId: null, optionName: null, minimumEndpoint: 0, maximumEndpoint: 1020000 },
  }, {
    text: 'The expanded option has its own capacity limit.', kind: 'inference', citations: [citation], inputs: [],
    limit: { optionId: previous.options[1].id, optionName: null, minimumEndpoint: 0, maximumEndpoint: 1200000 },
  }], context);
  assert.deepEqual(forecastLimitIssues(input), []);
  const valid = restoreChatDraft(input);
  assert.deepEqual(simulate(valid, 42), simulate({ ...valid, provenance: undefined }, 42));
  const bad = manualBasis(valid, { ...valid, monthlyTrend: 50000 });
  assert.ok(basisIssues(bad).includes('monthlyTrend'));
  assert.throws(() => validateForecastBasis(bad, [source]), /above its sourced maximum/);
  assert.equal(modelSafeInput(bad, [source.id]).provenance!.findings.filter(finding => finding.limit).length, 2);
});

test('discussion can continue around an invalid draft while source boundaries persist through its correction', () => {
  const previous = fixture();
  const valid = applyForecastBasis(previous, previous, [], [{
    text: 'The operating ceiling stays relevant during discussion.', kind: 'inference', citations: [citation], inputs: [],
    limit: { optionId: null, optionName: null, minimumEndpoint: null, maximumEndpoint: 1020000 },
  }], context);
  const bad = { ...valid, monthlyTrend: 50000 };
  assert.doesNotThrow(() => applyForecastBasis(bad, bad, [], [], context));
  const corrected = applyForecastBasis(bad, { ...bad, monthlyTrend: 2800 }, [proposal({
    fields: ['monthlyTrend'], kind: 'user', citations: [], userMessage: 0,
  })], [{ text: 'The corrected path fits within the operating ceiling.', kind: 'inference', citations: [citation], inputs: [], limit: null }],
  { ...context, userMessages: ['Use monthly change 2800 USD.'] });
  assert.deepEqual(basisIssues(corrected), []);
  assert.equal(corrected.provenance.findings.filter(finding => finding.limit).length, 1);
});

test('public research saves actual page text and skips unsafe URLs and summaries without citable content', async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const stored: EvidenceInput[] = [];
  const content = 'A fictional primary report measured a 12 percent customer loss rate in its defined industry sample. '.repeat(2);
  const request = (async (url: string, options: RequestInit) => {
    calls.push({ url, body: JSON.parse(options.body as string) });
    if (url.endsWith('/search')) return { results: [
      { title: 'Primary report', url: 'https://research.example.com/report', content, date: '2026-11-01' },
      { title: 'Unsafe', url: 'https://127.0.0.1/private', content },
      { title: 'Discovery only', url: 'https://research.example.com/summary', summary: content },
    ] };
    throw new Error('The page could not be fetched.');
  }) as typeof providerFetch;
  const evidence = await searchPublicEvidence(['fictional industry customer retention report'], 'fake-test-key', { request,
    persist: async input => { stored.push(input); return { ...input, id: randomUUID(), imported_at: new Date().toISOString() }; },
  });
  assert.equal(evidence.length, 1);
  assert.equal(stored[0].excerpts[0].text, content.trim());
  assert.equal(stored[0].kind, 'market');
  assert.equal(stored[0].modelAllowed, true);
  assert.ok(calls.every(call => /^https:\/\/api\.deepseek\.com\/v1\/tools\/(search|fetch)$/.test(call.url)));
  assert.deepEqual(calls[0].body, { query: 'fictional industry customer retention report', count: 3, need_content: true });
  assert.ok(!calls.some(call => JSON.stringify(call.body).includes('127.0.0.1')));
});
