import type { Assessment, DecisionInput, Evidence, EvidenceInput } from './decision-schema';
import { simulate } from './simulation';

export const sampleSeed = 61728;
export const sampleDecision: DecisionInput = {
  question: 'Should we move Advanced Reports to Enterprise?',
  topic: 'Packaging',
  metric: 'Monthly recurring revenue',
  unit: 'USD',
  baseline: 1000000,
  monthlyTrend: 2800,
  target: 1050000,
  direction: 'higher',
  horizon: 6,
  evidenceIds: [],
  options: [
    {
      id: '23863318-a84f-44aa-a4f7-b34d95bb92a0',
      name: 'Keep in Pro',
      description: 'Keep advanced reports available on current plans.',
      assumption: { low: 0, likely: 0, high: 0, risk: 0 },
    },
    {
      id: '5d25dbbd-bd7e-45af-a278-73d80007f2b2',
      name: 'Move to Enterprise',
      description: 'Use advanced reports as a reason to upgrade.',
      assumption: { low: -26000, likely: 56000, high: 94000, risk: 18 },
    },
    {
      id: '48c3cd1f-cd3a-485f-838c-fc12e06654e5',
      name: 'Gate exports only',
      description: 'Keep reports in Pro and reserve advanced exports for Enterprise.',
      assumption: { low: 9000, likely: 46500, high: 74000, risk: 8 },
    },
  ],
};
export const sampleResult = simulate(sampleDecision, sampleSeed);

export const sampleEvidence = [
  {
    title: 'Reporting adoption by plan', origin: 'Fictional billing and usage export',
    sourceKey: 'sample-adoption', kind: 'internal', coverage: 'rows', modelAllowed: false,
    excerpts: [{ locator: 'Pro adoption, October', text: '38% of Pro accounts used Advanced Reports in the last 30 days.' }],
  },
  {
    title: 'Notes from expansion calls', origin: 'Fictional customer success memo',
    sourceKey: 'sample-notes', kind: 'internal', coverage: 'excerpt', modelAllowed: false,
    excerpts: [{ locator: 'October expansion calls', text: 'Four of six interviewed accounts asked for scheduled exports.' }],
  },
  {
    title: 'Fieldwork adds reporting to its mid-tier plan', origin: 'Fictional competitor release note',
    sourceKey: 'sample-market', kind: 'market', coverage: 'excerpt', modelAllowed: false,
    excerpts: [{ locator: 'Packaging announcement', text: 'Fieldwork added advanced reports to its mid-tier plan. Scheduled exports still require enterprise access.' }],
  },
] satisfies EvidenceInput[];

export const sampleObservedValue = 1058700;
export const sampleOutcomeEvidence = {
  title: 'Month-six billing close', origin: 'Fictional billing export', sourceKey: 'sample-outcome',
  kind: 'internal', coverage: 'rows', modelAllowed: false,
  excerpts: [{ locator: 'MRR, month six', text: 'Observed monthly recurring revenue was $1,058,700 at the end of the six-month review period.' }],
} satisfies EvidenceInput;

/**
 * The prepared suggestion the demo shows after "Review impact" on the
 * fictional Fieldwork update (the demo has no model). It only revises
 * "Move to Enterprise" and cites the update.
 */
export function sampleAssessment(input: DecisionInput, evidence: Pick<Evidence, 'id' | 'sourceKey'>[]): Assessment {
  const signal = evidence.find(item => item.sourceKey === sampleEvidence[2].sourceKey);
  return {
    options: input.options.map(option => {
      if (signal && option.id === sampleDecision.options[1].id) return {
        optionId: option.id, assumption: { low: -40000, likely: 30000, high: 65000, risk: 28 },
        rationale: 'Fieldwork now includes advanced reporting in its mid-tier plan. Moving it to Enterprise could make upgrades harder to justify for existing Pro customers.',
        citations: [signal.id],
      };
      return { optionId: option.id, assumption: null, rationale: 'Keep the existing team estimate unless you have additional evidence for this option.', citations: [] };
    }),
    gaps: ['The example ranges are illustrative. The announcement does not quantify upgrade or churn impact.'],
  };
}

/** The draft with each suggested assumption applied; options without a suggestion keep theirs. */
export function withSuggestedAssumptions(input: DecisionInput, assessment: Assessment): DecisionInput {
  return { ...input, options: input.options.map(option => ({
    ...option, assumption: assessment.options.find(item => item.optionId === option.id)?.assumption ?? option.assumption,
  })) };
}
