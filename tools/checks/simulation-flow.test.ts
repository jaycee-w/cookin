import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleDecision } from '../../src/shared/packaging-sample';
import { manualBasis } from '../../src/shared/forecast-provenance';
import { canDevelopForecast, simulationGaps, simulationReady, simulationStage } from '../../src/shared/simulation-flow';
import { restoreChatDraft, type ChatDraft } from '../../src/shared/simulate-chat';

test('a simulation is ready only with valid inputs and current supporting records', () => {
  const input = manualBasis(undefined, structuredClone(sampleDecision));
  assert.equal(simulationReady(input), true);
  assert.equal(simulationReady({ ...input, baseline: NaN }), false);
  assert.equal(simulationReady({ ...input, baseline: input.baseline + 1 }), false);
});

test('the workflow separates input collection, analysis, ready preview, review and saved export', () => {
  const state = { analyzing: false, ready: false, prepared: false, previewed: false, saved: false };
  assert.equal(simulationStage(state), 'collecting');
  assert.equal(simulationStage({ ...state, analyzing: true }), 'analyzing');
  assert.equal(simulationStage({ ...state, ready: true }), 'preparing');
  assert.equal(simulationStage({ ...state, ready: true, prepared: true }), 'ready');
  assert.equal(simulationStage({ ...state, ready: true, prepared: true, previewed: true }), 'previewing');
  assert.equal(simulationStage({ ...state, saved: true }), 'saved');
});

test('changed unsupported inputs and an active analysis cannot claim that the latest preview is ready to save', () => {
  const stale = { analyzing: false, ready: false, prepared: true, previewed: true, saved: false };
  assert.equal(simulationStage(stale), 'collecting');
  assert.equal(simulationStage({ ...stale, ready: true, analyzing: true }), 'analyzing');
});

test('a captured most-likely effect does not hide missing ranges and execution assumptions', () => {
  const draft: ChatDraft = { ...structuredClone(sampleDecision), provenance: undefined,
    metric: 'Regulatory risk', unit: '1–5 scenario score', direction: 'lower', baseline: 5, target: 2, horizon: 2, monthlyTrend: -1,
    options: sampleDecision.options.slice(0, 2).map((option, index) => ({ ...option, name: index ? 'Search externally' : 'Reinstate leader',
      assumption: { low: null, likely: index ? -2 : 1, high: null, risk: null } })),
  };
  const gaps = simulationGaps(draft);
  assert.equal(gaps.length, 6);
  assert.ok(gaps.every(gap => gap.kind === 'forecast'));
  assert.ok(gaps.some(gap => gap.message === 'Reinstate leader · Chance of no additional impact · Not supplied'));
  assert.equal(canDevelopForecast(draft), true);
  assert.equal(simulationReady(restoreChatDraft(draft)), false);
  assert.equal(canDevelopForecast({ ...draft, monthlyTrend: null }), false);
  assert.ok(simulationGaps({ ...draft, monthlyTrend: null }).some(gap => gap.kind === 'input' && gap.field === 'monthlyTrend'));
});

test('an invalid range and stale support expose actionable blockers rather than a completed forecast', () => {
  const input = manualBasis(undefined, structuredClone(sampleDecision));
  input.options[0].assumption.low = input.options[0].assumption.high + 1;
  const gaps = simulationGaps(input);
  assert.ok(gaps.some(gap => gap.kind === 'forecast' && gap.message.includes('ascending order')));
  assert.ok(gaps.some(gap => gap.kind === 'source' && gap.message.includes('Supporting information needs review')));
  assert.equal(simulationReady(input), false);
});
