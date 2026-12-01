'use client';

import type { DecisionInput } from '@/shared/decision-schema';
import type { Simulation } from '@/shared/simulation';
import { resultLabels } from '@/frontend/common/result-copy';
import { assumptionFields } from '../assumption-fields';

type Version = { input: DecisionInput; result: Simulation };

/** Per option, the assumption fields that differ between two versions of a decision. */
export function assumptionChanges(before: DecisionInput, after: DecisionInput) {
  return after.options.flatMap(option => {
    const previous = before.options.find(item => item.id === option.id)?.assumption;
    if (!previous) return [];
    const changed = assumptionFields.filter(({ key }) => previous[key] !== option.assumption[key]);
    return changed.length ? [{ id: option.id, name: option.name, text: changed.map(({ key, label }) =>
      label + ' ' + previous[key] + ' → ' + option.assumption[key]).join(' · ') }] : [];
  });
}

/** Percentage-point change in the chance of hitting the target, per option present in both versions. */
export function targetHitChanges(before: Simulation, after: Simulation) {
  return after.options.flatMap(option => {
    const base = before.options.find(item => item.id === option.id);
    if (!base) return [];
    const from = Math.round(base.targetHit * 100);
    const to = Math.round(option.targetHit * 100);
    return [{ id: option.id, name: option.name, from, to, delta: to - from }];
  });
}

export const signedPoints = (delta: number) => (delta > 0 ? '+' : '') + delta + ' pp';

/**
 * Before → after for two versions of a decision: the chance of hitting the
 * target per option, then the assumptions that changed. With the same seed the
 * difference comes from the inputs alone.
 */
export function RunComparison({ title, before, after, sameSeed }: {
  title: string; before: Version; after: Version; sameSeed?: boolean;
}) {
  const changes = assumptionChanges(before.input, after.input);
  return <div className="evidence-box compare-list">
    <h3>{title}</h3>
    <p className="caption">{resultLabels.targetHit}{sameSeed ? ' · same scenarios, so the change comes from the inputs' : ''}</p>
    {targetHitChanges(before.result, after.result).map(option =>
      <p key={option.id}>{option.name} · {option.from}% → {option.to}% ({signedPoints(option.delta)})</p>)}
    {changes.length > 0 ? <>
      <p className="caption">Changed assumptions · effects in {after.input.unit}</p>
      {changes.map(option => <p key={option.id}><strong>{option.name}</strong> · {option.text}</p>)}
    </> : <p className="caption">No assumption changed.</p>}
  </div>;
}
