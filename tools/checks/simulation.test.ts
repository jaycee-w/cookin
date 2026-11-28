import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decisionInput } from '../../src/shared/decision-schema';
import { sampleDecision, sampleSeed } from '../../src/shared/packaging-sample';
import { DRAW_COUNT, drawEffects, horizonDate, simulate } from '../../src/shared/simulation';

test('a saved seed reproduces the exact comparison and 1,500 draws', () => {
  const original = simulate(sampleDecision, sampleSeed);
  assert.deepEqual(original, simulate(structuredClone(sampleDecision), sampleSeed));
  assert.equal(original.draws, DRAW_COUNT);
  assert.equal(original.options[0].targetHit, 0);
});

test('changing one option retains the baseline and the other option draws', () => {
  const changed = structuredClone(sampleDecision);
  changed.options[1].assumption.likely = 16000;
  const before = simulate(sampleDecision, sampleSeed);
  const after = simulate(changed, sampleSeed);
  assert.deepEqual(before.statusQuo, after.statusQuo);
  assert.deepEqual(before.options[2], after.options[2]);
  assert.ok(after.options[1].targetHit < before.options[1].targetHit);
});

test('zero baselines, lower-is-better targets, and full execution risk', () => {
  const input = { ...sampleDecision, baseline: 0, monthlyTrend: 1, horizon: 2, target: 0, direction: 'lower' as const };
  const a = { low: -3, likely: -3, high: -3, risk: 0 };
  input.options = [{ ...sampleDecision.options[0], assumption: a }, { ...sampleDecision.options[1], assumption: { ...a, risk: 100 } }];
  const output = simulate(input, 1);
  assert.equal(output.options[0].targetHit, 1);
  assert.equal(output.options[1].targetHit, 0);
  assert.equal(output.options[0].series[0].median, 0);
});

test('invalid input cannot produce or save a forecast', () => {
  assert.equal(decisionInput.safeParse({ ...sampleDecision, baseline: Infinity }).success, false);
  assert.equal(decisionInput.safeParse({ ...sampleDecision, horizon: 0 }).success, false);
  const bad = structuredClone(sampleDecision);
  bad.options[0].assumption.low = 22;
  assert.equal(decisionInput.safeParse(bad).success, false);
});

test('forecast month arithmetic clamps month-end dates', () => {
  assert.equal(horizonDate('2024-01-31T16:00:00Z', 1), '2024-02-29');
  assert.equal(horizonDate('2026-11-19T16:00:00Z', 6), '2027-05-19');
});

test('the landing hero draws are the same scenarios the engine summarizes', () => {
  const result = simulate(sampleDecision, sampleSeed);
  for (const option of sampleDecision.options) {
    const effects = drawEffects(option, sampleSeed);
    assert.equal(effects.length, DRAW_COUNT);
    const sorted = [...effects].sort((a, b) => a - b);
    const median = result.options.find(item => item.id === option.id)!.series[sampleDecision.horizon].median;
    const statusQuo = sampleDecision.baseline + sampleDecision.monthlyTrend * sampleDecision.horizon;
    assert.equal(statusQuo + sorted[Math.floor((DRAW_COUNT - 1) * 0.5)], median);
  }
});
