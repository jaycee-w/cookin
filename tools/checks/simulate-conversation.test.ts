import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { decisionInput, type DecisionInput } from '../../src/shared/decision-schema';
import { sampleDecision } from '../../src/shared/packaging-sample';
import { basisIssues, manualBasis } from '../../src/shared/forecast-provenance';
import { emptyAssumption, nextDecisionStep, reusedDraft } from '../../src/shared/simulate-conversation';
import { simulate } from '../../src/shared/simulation';

test('guided replies build the same complete input and forecast as direct editing', () => {
  const direct = {
    ...sampleDecision, question: 'Should we move scheduled reports?', topic: '', metric: 'Paid adoption', unit: '%',
    baseline: 20, target: 26, horizon: 6, monthlyTrend: 0, evidenceIds: [],
    options: [
      { id: randomUUID(), name: 'Keep in Pro', description: '', assumption: { low: 0, likely: 0, high: 0, risk: 0 } },
      { id: randomUUID(), name: 'Move to Enterprise', description: '', assumption: { low: -2, likely: 4, high: 7, risk: 25 } },
    ],
  } satisfies DecisionInput;
  let input: DecisionInput = {
    ...direct, question: '', metric: '', unit: '', baseline: NaN, target: NaN, horizon: NaN, monthlyTrend: NaN,
    options: direct.options.map(option => ({ ...option, name: '', assumption: { ...emptyAssumption } })),
  };

  for (const answer of [direct.question, 'Keep in Pro\nMove to Enterprise', 'Paid adoption', '%',
    '20%', '26', '6 months', '0', '0; 0; 0; 0', '-2; 4; 7; 25%']) {
    const step = nextDecisionStep(input, randomUUID);
    assert.ok(step);
    const patch = step.apply(answer);
    assert.ok(patch, answer);
    input = { ...input, ...patch };
  }

  assert.equal(nextDecisionStep(input, randomUUID), null);
  assert.deepEqual(decisionInput.parse(input), decisionInput.parse(direct));
  assert.deepEqual(simulate(input, 216), simulate(direct, 216));
});

test('missing or unsupported values remain open for another reply or manual correction', () => {
  const input = { ...sampleDecision, baseline: NaN, horizon: NaN };
  const baseline = nextDecisionStep(input, randomUUID)!;
  assert.equal(baseline.apply('Maybe 10 or 20'), null);
  assert.equal(baseline.apply('20%'), null);
  assert.deepEqual(baseline.apply('1,200'), { baseline: 1200 });
  assert.equal(decisionInput.safeParse(input).success, false);
  const horizon = nextDecisionStep({ ...input, baseline: 0 }, randomUUID)!;
  assert.equal(horizon.apply('0'), null);
  assert.equal(horizon.apply('25 months'), null);
  assert.deepEqual(horizon.apply('1 month'), { horizon: 1 });
  const options = input.options.map(option => ({ ...option, assumption: { ...emptyAssumption } }));
  const effects = nextDecisionStep({ ...input, baseline: 0, horizon: 1, options }, randomUUID)!;
  assert.equal(effects.apply('3; 2; 1; 10'), null);
  assert.equal(effects.apply('1; 2; 3; 101'), null);
  assert.equal(effects.apply('1; 2; 3'), null);
});

test('reusing a decision keeps its supported assumptions and drops unavailable evidence', () => {
  const kept = randomUUID();
  const original = manualBasis(undefined, { ...sampleDecision, evidenceIds: [kept, randomUUID()] });
  assert.deepEqual(basisIssues(original), []);
  const reused = reusedDraft(original, [kept]);
  assert.equal(reused.question, '');
  assert.deepEqual(reused.evidenceIds, [kept]);
  assert.deepEqual(reused.options.map(option => option.id), original.options.map(option => option.id));
  assert.deepEqual(basisIssues(reused), []);
  // The former behavior: fresh option IDs left every option assumption without its basis.
  const renumbered = { ...reused, options: reused.options.map(option => ({ ...option, id: randomUUID() })) };
  assert.ok(basisIssues(renumbered).length > 0);
});
