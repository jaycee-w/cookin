import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleAssessment, sampleDecision, sampleSeed, withSuggestedAssumptions } from '../../src/shared/packaging-sample';
import { simulate } from '../../src/shared/simulation';
import { assumptionChanges, signedPoints, targetHitChanges } from '../../src/frontend/decisions/editor/run-comparison';
import { updateStage } from '../../src/frontend/sources/update-card';

test('an update is new, reviewed, in the draft, revised or dismissed', () => {
  const open = { resultingRunId: null };
  const linked = { resultingRunId: '00000000-0000-4000-8000-000000000001' };
  assert.equal(updateStage(open, 'new'), 'new');
  assert.equal(updateStage(open, 'reviewed'), 'reviewed');
  // Attached by Review impact or Add as evidence, but no saved run includes it yet.
  assert.equal(updateStage(open, 'attached'), 'pending');
  assert.equal(updateStage(linked, 'attached'), 'revised');
  assert.equal(updateStage(linked, 'reviewed'), 'revised');
  assert.equal(updateStage(open, 'dismissed'), 'dismissed');
});

test('the review comparison: same seed, only the reviewed option moves', () => {
  const update = { id: '00000000-0000-4000-8000-000000000003', sourceKey: 'sample-market' };
  const revised = withSuggestedAssumptions(sampleDecision, sampleAssessment(sampleDecision, [update]));
  const changes = assumptionChanges(sampleDecision, revised);
  assert.deepEqual(changes.map(change => change.id), [sampleDecision.options[1].id]);
  assert.match(changes[0].text, /^Low .+ → -40000 · Most likely .+ → 30000 · High .+ → 65000/);
  assert.deepEqual(assumptionChanges(sampleDecision, sampleDecision), []);

  const before = simulate(sampleDecision, sampleSeed);
  const after = simulate(revised, sampleSeed);
  const moved = targetHitChanges(before, after);
  assert.equal(moved.length, sampleDecision.options.length);
  for (const option of moved) {
    const from = Math.round(before.options.find(item => item.id === option.id)!.targetHit * 100);
    const to = Math.round(after.options.find(item => item.id === option.id)!.targetHit * 100);
    assert.deepEqual([option.from, option.to, option.delta], [from, to, to - from]);
  }
  // With the same scenarios, options whose inputs did not change keep their chance exactly.
  assert.ok(moved.filter(option => option.id !== sampleDecision.options[1].id).every(option => option.delta === 0));
  assert.deepEqual([signedPoints(4), signedPoints(0), signedPoints(-3)], ['+4 pp', '0 pp', '-3 pp']);
});
