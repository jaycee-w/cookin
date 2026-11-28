import { streamLines, type ChatStreamEvent } from '@/shared/chat-stream';
import { chatMessageLimit, type ChatTurnRequest, type ChatTurnResponse } from '@/shared/simulate-chat';
import type { Evidence } from '@/shared/decision-schema';
import type { ChatQuestions } from '@/shared/chat-questions';

export function chatSubmissionMessage(message: string, questions: ChatQuestions | null, answers: Record<string, string>, analyze = false) {
  const filled = questions?.fields.filter(field => answers[field.id]?.trim()) ?? [];
  const details = filled.length ? (questions?.kind === 'clarification'
    ? filled.map(field => answers[field.id].trim()).join('\n')
    : 'Answers for this comparison:\n' + filled.map(field => field.label + ': ' + answers[field.id].trim()).join('\n')) : '';
  const combined = [message.trim(), details, analyze
    ? 'Develop the forecast from our current details and selected sources. Identify any company data still needed.' : '']
    .filter(Boolean).join('\n\n') || 'Read the selected sources with the current decision context. Extract relevant facts and identify any remaining information needed.';
  if (combined.length > chatMessageLimit) throw new Error('Your message and form answers are too long together. Shorten them before sending.');
  return combined;
}

export function chatTurnsForEvidence<T extends { citations?: { id: string }[] }>(turns: T[], evidence: Pick<Evidence, 'id' | 'modelAllowed'>[]) {
  const allowed = new Set(evidence.filter(item => item.modelAllowed).map(item => item.id));
  return turns.filter(turn => !turn.citations?.length || turn.citations.every(citation => allowed.has(citation.id)));
}

export async function requestChat(url: string, input: ChatTurnRequest, signal: AbortSignal,
  onEvent: (event: ChatStreamEvent) => void): Promise<ChatTurnResponse> {
  const response = await fetch(url, { method: 'POST', signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: JSON.stringify(input) });
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message ?? 'Cookin’ could not send this message.');
  }
  if (!response.body) throw new Error('Cookin’ returned an empty response.');
  for await (const line of streamLines(response.body)) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as ChatStreamEvent;
    if (event.type === 'error') throw new Error(event.message);
    if (event.type === 'complete') {
      signal.throwIfAborted();
      return event.turn;
    }
    onEvent(event);
  }
  throw new Error('The reply was interrupted. Your draft has not changed. Retry to continue.');
}
