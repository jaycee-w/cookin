import { z } from 'zod';
import type { DecisionInput } from './decision-schema';

const scalar = z.union([z.number().finite().min(-1e12).max(1e12), z.string().max(1200)]);
export const sourceCitation = z.object({
  evidenceId: z.uuid(), locator: z.string().trim().min(1).max(240), quote: z.string().trim().min(1).max(800),
});
export const basisKind = z.enum(['reported', 'user', 'calculated', 'estimated']);
const bound = z.number().finite().min(-1e12).max(1e12).nullable();
const forecastLimit = z.object({ optionId: z.uuid().nullable(), minimum: bound, maximum: bound });
export const forecastProvenance = z.object({
  version: z.literal(1), private: z.boolean(),
  entries: z.array(z.object({
    id: z.uuid(), kind: basisKind, values: z.record(z.string().max(100), scalar),
    metric: z.string().max(120), unit: z.string().max(120),
    explanation: z.string().min(1).max(1600), citations: z.array(sourceCitation).max(4),
    userQuote: z.string().max(6000).nullable(), assumptions: z.array(z.string().max(500)).max(6),
    dependencies: z.record(z.string().max(100), scalar), createdAt: z.string().max(80), producer: z.string().max(200),
  })).max(64),
  findings: z.array(z.object({
    id: z.uuid(), text: z.string().min(1).max(1200), kind: z.enum(['reported', 'inference']),
    citations: z.array(sourceCitation).max(4), dependencies: z.record(z.string().max(100), scalar),
    limit: forecastLimit.optional(),
  })).max(8),
});
export type ForecastProvenance = z.infer<typeof forecastProvenance>;
export type ForecastBasis = ForecastProvenance['entries'][number];
export type SourceCitation = z.infer<typeof sourceCitation>;
const sourceReference = sourceCitation.omit({ quote: true });
export const basisProposal = z.strictObject({
  fields: z.array(z.enum(['baseline', 'monthlyTrend', 'target', 'horizon', 'low', 'likely', 'high', 'risk'])).min(1).max(8),
  optionId: z.uuid().nullable(), optionName: z.string().max(120).nullable(), kind: basisKind,
  explanation: z.string().min(1).max(1600), citations: z.array(sourceReference).max(4),
  userMessage: z.number().int().min(0).max(24).nullable(), assumptions: z.array(z.string().max(500)).max(6),
  inputs: z.array(z.string().max(160)).max(12),
});
export const findingProposal = z.strictObject({
  text: z.string().min(1).max(1200), kind: z.enum(['reported', 'inference']),
  citations: z.array(sourceReference).max(4), inputs: z.array(z.string().max(160)).max(12),
  limit: z.strictObject({ optionId: z.uuid().nullable(), optionName: z.string().max(120).nullable(),
    minimumEndpoint: bound, maximumEndpoint: bound }).nullable(),
});

type ForecastInput = Pick<DecisionInput, 'question' | 'metric' | 'unit' | 'direction'> & {
  baseline: number | null; monthlyTrend: number | null; target: number | null; horizon: number | null;
  evidenceIds: string[]; provenance?: ForecastProvenance;
  options: { id: string; name: string; description: string; assumption: { low: number | null; likely: number | null; high: number | null; risk: number | null } }[];
};

export function forecastValues(input: ForecastInput): Record<string, number | string> {
  const values: Record<string, number | string> = { question: input.question, metric: input.metric, unit: input.unit, direction: input.direction };
  for (const field of ['baseline', 'monthlyTrend', 'target', 'horizon'] as const) {
    values[field] = input[field] !== null && Number.isFinite(input[field]) ? input[field]! : 'Not supplied';
  }
  for (const option of input.options) {
    values['option:' + option.id + ':name'] = option.name;
    values['option:' + option.id + ':description'] = option.description;
    for (const field of ['low', 'likely', 'high', 'risk'] as const) {
      values['option:' + option.id + ':' + field] = option.assumption[field] !== null && Number.isFinite(option.assumption[field])
        ? option.assumption[field]! : 'Not supplied';
    }
  }
  return values;
}

export function forecastFieldLabel(input: ForecastInput, field: string) {
  const labels: Record<string, string> = { baseline: 'Current baseline', monthlyTrend: 'Monthly change without a new decision', target: 'Target', horizon: 'Months to compare',
    low: 'Low extra effect', likely: 'Most likely extra effect', high: 'High extra effect', risk: 'Chance of no additional impact', name: 'Decision option', description: 'Option conditions' };
  const [prefix, id, key] = field.split(':');
  return prefix === 'option' ? (input.options.find(option => option.id === id)?.name ?? 'Option') + ' · ' + (labels[key] ?? key) : labels[field] ?? field;
}

export function basisFor(input: ForecastInput, field: string) {
  return input.provenance?.entries.find(entry => Object.hasOwn(entry.values, field));
}

export function basisIssues(input: ForecastInput): string[] {
  if (!input.provenance) return [];
  const values = forecastValues(input);
  const required = ['baseline', 'monthlyTrend', 'target', 'horizon', ...input.options.flatMap(option =>
    ['low', 'likely', 'high', 'risk'].map(field => 'option:' + option.id + ':' + field))];
  const valid = (field: string, visited: Set<string>): boolean => {
    if (visited.has(field)) return false;
    const entry = basisFor(input, field);
    if (!entry || entry.values[field] !== values[field]) return false;
    if (entry.kind === 'reported' && !entry.citations.length) return false;
    if (entry.kind === 'estimated' && (!entry.assumptions.length || (!entry.citations.length && !entry.userQuote && !Object.keys(entry.dependencies).length))) return false;
    if (entry.kind === 'calculated' && !entry.citations.length && !entry.userQuote && !Object.keys(entry.dependencies).length) return false;
    if (field !== 'horizon' && (entry.metric !== input.metric || entry.unit !== input.unit)) return false;
    if (entry.citations.some(citation => !input.evidenceIds.includes(citation.evidenceId))) return false;
    const next = new Set(visited).add(field);
    return Object.entries(entry.dependencies).every(([dependency, value]) => values[dependency] === value &&
      (typeof value === 'number' ? valid(dependency, next) : !required.includes(dependency)));
  };
  return [...new Set([...required.filter(field => typeof values[field] === 'number' && !valid(field, new Set())),
    ...forecastLimitIssues(input).map(issue => issue.field)])];
}

export function forecastLimitIssues(input: ForecastInput) {
  const issues: { field: string; message: string }[] = [];
  const values = forecastValues(input);
  for (const finding of input.provenance?.findings ?? []) {
    if (!finding.limit) continue;
    const { optionId, minimum, maximum } = finding.limit;
    const option = optionId ? input.options.find(option => option.id === optionId) : undefined;
    const field = optionId ? 'option:' + optionId + ':high' : 'monthlyTrend';
    const name = option?.name ?? 'Business-as-usual path';
    if ((optionId && !option) || (minimum === null && maximum === null) || (minimum !== null && maximum !== null && minimum > maximum) ||
      finding.citations.some(citation => !input.evidenceIds.includes(citation.evidenceId)) ||
      Object.entries(finding.dependencies).some(([key, value]) => values[key] !== value)) {
      issues.push({ field, message: 'Review the source-supported boundary for ' + name + '.' });
      continue;
    }
    if (![input.baseline, input.monthlyTrend, input.horizon].every(value => value !== null && Number.isFinite(value))) continue;
    const statusQuo = input.baseline! + input.monthlyTrend! * input.horizon!;
    const effects = option ? [option.assumption.low, option.assumption.high, ...(option.assumption.risk! > 0 ? [0] : [])] : [0];
    const endpoints = effects.filter(value => value !== null && Number.isFinite(value)).map(value => statusQuo + value!);
    const low = Math.min(...endpoints), high = Math.max(...endpoints);
    const tolerance = Math.max(1, Math.abs(minimum ?? 0), Math.abs(maximum ?? 0)) * 1e-9;
    if (maximum !== null && high > maximum + tolerance) issues.push({ field,
      message: name + ' reaches ' + high + ' ' + input.unit + ', above its sourced maximum of ' + maximum + '. Recalculate the feasible status-quo trend and incremental effects.' });
    if (minimum !== null && low < minimum - tolerance) issues.push({ field: optionId ? 'option:' + optionId + ':low' : field,
      message: name + ' reaches ' + low + ' ' + input.unit + ', below its sourced minimum of ' + minimum + '.' });
  }
  return issues;
}

export function manualBasis(previous: ForecastInput | undefined, next: DecisionInput): DecisionInput {
  if (!previous && next.provenance) return next;
  const values = forecastValues(next);
  const changed = Object.keys(values).filter(field => typeof values[field] === 'number' &&
    (!previous || forecastValues(previous)[field] !== values[field]));
  const recorded: ForecastProvenance = next.provenance ?? { version: 1, private: false, entries: [], findings: [] };
  const findings = recorded.findings.filter(finding => finding.citations.every(citation => next.evidenceIds.includes(citation.evidenceId)) &&
    Object.entries(finding.dependencies).every(([field, value]) => values[field] === value));
  const provenance = findings.length === recorded.findings.length ? recorded : { ...recorded, findings };
  const cleared = provenance.entries.some(entry => Object.keys(entry.values).some(field => typeof values[field] !== 'number'));
  if (!changed.length && !cleared) return { ...next, provenance };
  const entries = provenance.entries.map(entry => ({ ...entry,
    values: Object.fromEntries(Object.entries(entry.values).filter(([field]) => typeof values[field] === 'number' && !changed.includes(field))),
  })).filter(entry => Object.keys(entry.values).length);
  if (changed.length) entries.push({ id: crypto.randomUUID(), kind: 'user', values: Object.fromEntries(changed.map(field => [field, values[field]])),
    metric: next.metric, unit: next.unit, explanation: previous ? 'Edited directly in the decision draft. This is a user-provided assumption, not a verified source observation.'
      : 'Entered in an earlier decision draft. No supporting document was recorded for this value.', citations: [], userQuote: null,
    assumptions: [], dependencies: {}, createdAt: new Date().toISOString(), producer: 'Decision draft editor' });
  return { ...next, provenance: { ...provenance, entries } };
}

export function riskExplanation(optionName: string, value: number | DecisionInput['options'][number]['assumption'], metric = 'the metric') {
  metric = metric.trim() || 'the metric';
  if (typeof value !== 'number' && value.low === 0 && value.likely === 0 && value.high === 0) {
    return 'For “' + optionName + '”, all extra effects are zero, so this option always follows the business-as-usual ' + metric + ' path. A separate execution-risk setting cannot change that result.';
  }
  const risk = typeof value === 'number' ? value : value.risk;
  return 'For “' + optionName + '”, each simulated scenario has ' + (Number.isFinite(risk) ? 'a ' + risk + '% chance' : 'a modeled chance') + ' that the option makes no additional change to ' + metric + '. '
    + 'In those scenarios, the extra effect is zero and the business-as-usual trend continues. This does not mean ' + metric + ' becomes zero. The probability of reaching the target is calculated separately from all simulated outcomes.';
}
