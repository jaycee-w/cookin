import { decisionInput, type DecisionInput } from './decision-schema';
import { basisIssues, forecastFieldLabel, forecastLimitIssues } from './forecast-provenance';
import type { ChatDraft } from './simulate-chat';

export function simulationGaps(input: DecisionInput | ChatDraft) {
  const gaps = new Map<string, { field: string; kind: 'input' | 'forecast' | 'source' | 'constraint'; message: string }>();
  const parsed = decisionInput.safeParse(input);
  if (!parsed.success) for (const issue of parsed.error.issues) {
    const [key, index, part, name] = issue.path;
    const option = key === 'options' && typeof index === 'number' ? input.options[index] : undefined;
    const field = option ? 'option:' + option.id + ':' + String(part === 'assumption' ? name ?? 'assumption' : part) : String(key ?? 'comparison');
    const label = option ? (option.name || 'Option ' + (Number(index) + 1)) + ' · ' +
      ({ low: 'Low extra effect', likely: 'Most likely extra effect', high: 'High extra effect', risk: 'Chance of no additional impact', assumption: 'Effect range', name: 'Option name', description: 'Description' }[String(part === 'assumption' ? name ?? 'assumption' : part)] ?? 'Option details')
      : ({ question: 'Decision question', metric: 'Comparison metric', unit: 'Metric unit', options: 'Two to four named options', direction: 'Better result' }[String(key)] ?? forecastFieldLabel(input, field));
    gaps.set(field, { field, kind: part === 'assumption' ? 'forecast' : 'input', message: label + ' · ' +
      (issue.code === 'invalid_type' ? 'Not supplied' : issue.message) });
  }
  for (const field of basisIssues(input)) if (!gaps.has(field)) gaps.set(field, {
    field, kind: 'source', message: forecastFieldLabel(input, field) + ' · Supporting information needs review',
  });
  for (const issue of forecastLimitIssues(input)) gaps.set(issue.field, { ...issue, kind: 'constraint' });
  return [...gaps.values()];
}

export function canDevelopForecast(input: DecisionInput | ChatDraft) {
  return simulationGaps(input).every(gap => gap.kind !== 'input');
}

export function simulationReady(input: DecisionInput) {
  return simulationGaps(input).length === 0;
}

export function simulationStage(state: { analyzing: boolean; ready: boolean; prepared: boolean; previewed: boolean; saved: boolean }) {
  if (state.analyzing) return 'analyzing';
  if (state.saved) return 'saved';
  if (!state.ready) return 'collecting';
  if (!state.prepared) return 'preparing';
  return state.previewed ? 'previewing' : 'ready';
}
