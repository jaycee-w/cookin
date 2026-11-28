import type { ChatQuestions } from './chat-questions';
import { z } from 'zod';
import { decisionInput, id, type DecisionInput } from './decision-schema';

export const chatMessageLimit = 6000;
export const chatHistoryLimit = 24;
export const chatHistoryBytes = 24000;
export type ChatMode = 'instant' | 'thinking';
export const chatAmount = z.number().finite().min(-1e12).max(1e12);
const nullableAmount = chatAmount.nullable();
const chatOption = z.strictObject({
  id,
  name: z.string().max(120),
  description: z.string().max(1200),
  assumption: z.strictObject({
    low: nullableAmount, likely: nullableAmount, high: nullableAmount,
    risk: nullableAmount,
  }),
});

export const chatDraft = z.strictObject({
  question: z.string().max(240),
  topic: z.string().max(120),
  metric: z.string().max(120),
  unit: z.string().max(120),
  baseline: nullableAmount,
  monthlyTrend: nullableAmount,
  target: nullableAmount,
  direction: decisionInput.shape.direction,
  horizon: nullableAmount,
  options: z.array(chatOption).min(2).max(4).refine(options => new Set(options.map(option => option.id)).size === options.length),
  evidenceIds: decisionInput.shape.evidenceIds,
  provenance: decisionInput.shape.provenance,
});
export type ChatDraft = z.infer<typeof chatDraft>;

export const chatTurnRequest = z.strictObject({
  draft: chatDraft,
  message: z.string().trim().min(1).max(chatMessageLimit),
  history: z.array(z.strictObject({
    role: z.enum(['user', 'assistant']),
    text: z.string().max(2000),
  })).max(chatHistoryLimit)
    .refine(history => new TextEncoder().encode(JSON.stringify(history)).length <= chatHistoryBytes, 'The conversation history is too long.'),
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  decision: id.optional(),
  watchIds: z.array(id).max(20).optional(),
  sourceRequestShown: z.boolean().optional(),
  mode: z.enum(['instant', 'thinking']).optional(),
  /** Generated once per intentional send; lets the server reject duplicate submissions before billing. */
  clientRequestId: id.optional(),
});
export type ChatTurnRequest = z.infer<typeof chatTurnRequest>;
export function boundedChatHistory(history: ChatTurnRequest['history']) {
  const bounded = history.slice(-chatHistoryLimit).map(turn => ({ ...turn, text: turn.text.slice(0, 2000) }));
  while (new TextEncoder().encode(JSON.stringify(bounded)).length > chatHistoryBytes) bounded.splice(0, 2);
  return bounded;
}
export type ChatTurnResponse = {
  mode?: ChatMode;
  draft: ChatDraft;
  revision: number;
  changed: boolean;
  questions: ChatQuestions | null;
  reply: string;
  citations: { id: string; title: string }[];
  evidence?: import('./decision-schema').Evidence[];
};

export function restoreChatDraft(draft: ChatDraft): DecisionInput {
  return {
    ...draft,
    baseline: draft.baseline ?? NaN, monthlyTrend: draft.monthlyTrend ?? NaN,
    target: draft.target ?? NaN, horizon: draft.horizon ?? NaN,
    options: draft.options.map(option => ({
      ...option, assumption: {
        low: option.assumption.low ?? NaN, likely: option.assumption.likely ?? NaN,
        high: option.assumption.high ?? NaN, risk: option.assumption.risk ?? NaN,
      },
    })),
  };
}
