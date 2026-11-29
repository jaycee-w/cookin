'use client';

import type { Assumption } from '@/shared/decision-schema';
import { riskExplanation } from '@/shared/forecast-provenance';
import { resultLabels } from '@/frontend/common/result-copy';

export const assumptionFields = [
  { key: 'low', label: 'Low' },
  { key: 'likely', label: 'Most likely' },
  { key: 'high', label: 'High' },
  { key: 'risk', label: resultLabels.noChange + ' (%)' },
] as const;

export function AssumptionFields({ value, onChange, name, metric }: {
  value: Assumption; onChange: (value: Assumption) => void; name: string; metric?: string;
}) {
  return <div className="assumption-fields">
    {assumptionFields.map(({ key, label }) => <label key={key}>
      {label}
      <input type="number" step="any" required
        min={key === 'risk' ? 0 : undefined} max={key === 'risk' ? 100 : undefined}
        aria-label={name + ' ' + label}
        value={Number.isNaN(value[key]) ? '' : value[key]}
        onChange={event => onChange({ ...value, [key]: event.currentTarget.valueAsNumber })} />
      {key === 'risk' && <small>{riskExplanation(name, value, metric)}</small>}
    </label>)}
  </div>;
}
