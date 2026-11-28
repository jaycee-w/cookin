import { assumption, type DecisionInput } from './decision-schema';

export const emptyAssumption = { low: NaN, likely: NaN, high: NaN, risk: NaN };

/**
 * The starting draft for "Reuse in a new decision": the question is cleared and
 * evidence the new decision cannot use is dropped. Option IDs are kept. They are
 * scoped to one decision, and forecast provenance refers to them
 * (`option:<id>:<field>`), so new IDs would orphan every supported assumption.
 * Model estimates that depended on the original question still ask for review
 * under the new question, by design.
 */
export function reusedDraft(previous: DecisionInput, availableEvidence: readonly string[]): DecisionInput {
  return { ...previous, question: '', evidenceIds: previous.evidenceIds.filter(id => availableEvidence.includes(id)) };
}

const numericPrompts = {
  baseline: 'What is the current baseline? Enter one number.',
  target: 'What numeric target are you aiming for?',
  horizon: 'How many months should the forecast cover? Enter 1–24 months.',
  monthlyTrend: 'How much does the status quo change each month? Enter 0 if you expect it to stay flat.',
} as const;

type Step = { prompt: string; apply: (answer: string) => Partial<DecisionInput> | null };

function numberReply(answer: string, suffix?: RegExp) {
  const value = (suffix ? answer.replace(suffix, '') : answer).trim();
  const match = /^([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))$/.exec(value);
  if (!match) return NaN;
  return Number(match[1].replaceAll(',', ''));
}

export function nextDecisionStep(input: DecisionInput, makeId: () => string): Step | null {
  if (input.question.trim().length < 4) return {
    prompt: 'What decision are you considering? Describe it in your own words.',
    apply: answer => answer.length >= 4 && answer.length <= 240 ? { question: answer } : null,
  };
  if (input.options.some(option => !option.name.trim())) return {
    prompt: 'Which options should we compare? Enter two to four option names, one per line or separated by semicolons.',
    apply: answer => {
      const names = answer.split(/[\n;]/).map(name => name.trim()).filter(Boolean);
      if (names.length < 2 || names.length > 4 || names.some(name => name.length > 120)) return null;
      return { options: names.map((name, index) => {
        const previous = input.options[index];
        return previous?.name === name ? previous : {
          id: previous?.id ?? makeId(), name, description: '', assumption: { ...emptyAssumption },
        };
      }) };
    },
  };
  if (!input.metric.trim()) return {
    prompt: 'What should we measure to compare the options?',
    apply: answer => answer.length <= 120 ? { metric: answer } : null,
  };
  if (!input.unit.trim()) return {
    prompt: 'What unit does that metric use? For example, %, USD, or accounts.',
    apply: answer => answer.length <= 120 ? { unit: answer } : null,
  };
  const unitSuffix = /^(?:%|percent|percentage points)$/i.test(input.unit.trim()) ? /%$/ : undefined;
  if (!Number.isFinite(input.baseline)) return numericStep('baseline', unitSuffix);
  if (!Number.isFinite(input.target)) return numericStep('target', unitSuffix);
  if (!Number.isFinite(input.horizon)) return numericStep('horizon', /\s+months?$/i);
  if (!Number.isFinite(input.monthlyTrend)) return numericStep('monthlyTrend', unitSuffix);
  for (const option of input.options) {
    if (assumption.safeParse(option.assumption).success) continue;
    return {
      prompt: 'For “' + option.name + '”, enter low, most likely and high impact in ' + input.unit +
        ', then execution risk as a percentage. Separate the four numbers with semicolons. Example 0; 2; 5; 20.',
      apply: answer => {
        const values = answer.split(';');
        if (values.length !== 4) return null;
        const [low, likely, high, risk] = values.map((value, index) => numberReply(value.trim(), index === 3 ? /%$/ : unitSuffix));
        const parsed = assumption.safeParse({ low, likely, high, risk });
        if (!parsed.success) return null;
        return { options: input.options.map(item => item.id === option.id ? { ...item, assumption: parsed.data } : item) };
      },
    };
  }
  return null;
}

function numericStep(key: keyof typeof numericPrompts, suffix?: RegExp): Step {
  return {
    prompt: numericPrompts[key],
    apply: answer => {
      const number = numberReply(answer, suffix);
      const bound = key === 'horizon' ? Number.isInteger(number) && number >= 1 && number <= 24 : Math.abs(number) <= 1e12;
      return bound ? { [key]: number } : null;
    },
  };
}
