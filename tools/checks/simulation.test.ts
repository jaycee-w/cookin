import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decisionInput } from '../../src/shared/decision-schema';
import { sampleAssessment, sampleDecision, sampleEvidence, sampleSeed, withSuggestedAssumptions } from '../../src/shared/packaging-sample';
import { DRAW_COUNT, drawEffects, horizonDate, simulate } from '../../src/shared/simulation';
import { resultLabels } from '../../src/shared/result-labels';
import { CHART_TITLE, chartCsv } from '../../src/backend/decisions/report-export';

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

test('the demo suggestion revises only the option it cites, and only with the Fieldwork update', () => {
  const update = { id: '7a1f4a3e-0c55-4c43-9a43-1f0f6a3c2b10', sourceKey: sampleEvidence[2].sourceKey };
  const suggestion = sampleAssessment(sampleDecision, [{ id: 'f3d7e1c2-5b6a-4d8e-9f01-2a3b4c5d6e7f', sourceKey: 'sample-adoption' }, update]);
  assert.deepEqual(suggestion.options.map(option => option.citations), [[], [update.id], []]);
  const revised = withSuggestedAssumptions(sampleDecision, suggestion);
  assert.deepEqual(revised.options[1].assumption, suggestion.options[1].assumption);
  assert.deepEqual([revised.options[0], revised.options[2]], [sampleDecision.options[0], sampleDecision.options[2]]);
  assert.ok(decisionInput.safeParse(revised).success);
  // Without the update there is nothing to suggest, so loading changes nothing.
  assert.deepEqual(withSuggestedAssumptions(sampleDecision, sampleAssessment(sampleDecision, [])), sampleDecision);
});

test('exports name the result like the product does and defuse spreadsheet formulas', () => {
  const result = simulate(sampleDecision, sampleSeed);
  result.options[0].name = '=HYPERLINK("x")';
  const [header, ...lines] = chartCsv({ result }).split('\n');
  assert.equal(header, 'Option,' + resultLabels.targetHit + ' (%)');
  assert.equal(CHART_TITLE, 'Cookin’ · Simulated chance of hitting target (%)');
  assert.equal(lines[0], '"\'=HYPERLINK(""x"")",0');
  assert.equal(lines[1], '"Move to Enterprise",' + Math.round(result.options[1].targetHit * 1000) / 10);
});
