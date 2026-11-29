import { assumption, type DecisionInput } from './decision-schema';
import type { ChatDraft } from './simulate-chat';

export type ChatQuestion = {
  id: string; label: string; hint: string; placeholder: string; multiline: boolean;
  action?: 'attach_evidence' | 'follow_source' | null;
  choices: { label: string; description: string; value: string }[];
};
export type ChatQuestions = {
  title: string; description: string; kind: 'clarification' | 'details' | 'data';
  fields: ChatQuestion[]; draftKey?: string;
};

export function chatQuestionDraftKey(draft: ChatDraft | DecisionInput) {
  return JSON.stringify([draft.question, draft.metric, draft.unit, draft.baseline, draft.target, draft.horizon,
    draft.monthlyTrend, draft.direction, draft.options.map(option => [option.id, option.name, option.description,
      option.assumption.low, option.assumption.likely, option.assumption.high, option.assumption.risk])]);
}

export function currentChatQuestions(draft: ChatDraft | DecisionInput, proposed: ChatQuestions | null | undefined) {
  if (!proposed?.draftKey) return null;
  const context: unknown[] = JSON.parse(proposed.draftKey);
  // Keep an already-open card usable after removing attachments from its context key.
  if (context.length === 10) context.splice(8, 1);
  return JSON.stringify(context) === chatQuestionDraftKey(draft) ? proposed : null;
}

const questionText = (label: string) => label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Drops card fields that repeat, word for word, a question the user answered in
 * the message that produced this card ("not sure" counts as an answer). The
 * prompt already forbids asking again; this keeps a lapse from showing it twice.
 */
export function withoutAnsweredQuestions(card: ChatQuestions | null, answered: string[]): ChatQuestions | null {
  if (!card || !answered.length) return card;
  const settled = new Set(answered.map(questionText));
  const fields = card.fields.filter(field => !settled.has(questionText(field.label)));
  if (fields.length === card.fields.length) return card;
  return fields.length ? { ...card, fields } : null;
}

export function missingChatFields(draft: ChatDraft) {
  const missing: string[] = [];
  if (draft.question.trim().length < 4) missing.push('question');
  if (!draft.metric.trim()) missing.push('metric');
  if (!draft.unit.trim()) missing.push('unit');
  for (const field of ['baseline', 'target', 'horizon', 'monthlyTrend'] as const) {
    if (draft[field] === null) missing.push(field);
  }
  if (draft.options.filter(option => option.name.trim()).length < 2) missing.push('options');
  for (const option of draft.options.filter(option => option.name.trim())) {
    if (!assumption.safeParse(option.assumption).success) missing.push('assumption:' + option.id);
  }
  return missing;
}
