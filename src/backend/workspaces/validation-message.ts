import type { core } from 'zod';
import { resultLabels } from '../../shared/result-labels';

// Field names a person recognizes, keyed by the last meaningful schema key.
const labels: Record<string, string> = {
  question: 'Decision question', topic: 'Topic', metric: 'Comparison metric', unit: 'Metric unit',
  baseline: 'Current baseline', monthlyTrend: 'Monthly change without a new decision', target: 'Target', horizon: 'Months to compare',
  direction: 'Better result', options: 'Options', name: 'Option name', description: 'Description',
  low: 'Low extra effect', likely: 'Most likely extra effect', high: 'High extra effect', risk: resultLabels.noChange,
  evidenceIds: 'Evidence', title: 'Title', origin: 'Origin', excerpts: 'Excerpts', text: 'Excerpt text', locator: 'Link',
  topics: 'Topics', cadence: 'Check frequency', email: 'Email', companyBrief: 'Company brief', instructions: 'Standing instructions',
  value: 'Observed value', date: 'Observation date', rationale: 'Rationale', url: 'Link', key: 'API key or token', label: 'Connection label',
};
// Wrapper keys that carry no meaning for a person.
const silent = new Set(['input', 'assumption', 'draft', 'item']);

/**
 * A validation error without schema paths: "Option 2 · Low extra effect · Too small …"
 * instead of "input.options.1.assumption.low · Too small …".
 */
export function validationMessage(issue: core.$ZodIssue) {
  const parts: string[] = [];
  issue.path.forEach((segment, index) => {
    if (typeof segment === 'number') {
      if (issue.path[index - 1] === 'options') parts.push('Option ' + (segment + 1));
      return;
    }
    const key = String(segment);
    if (silent.has(key)) return;
    if (key === 'options' && typeof issue.path[index + 1] === 'number') return;
    if (labels[key]) parts.push(labels[key]);
  });
  return [...parts, issue.message].join(' · ');
}
