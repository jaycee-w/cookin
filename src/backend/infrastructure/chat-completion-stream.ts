import { partialChatReply, streamLines, type ChatStreamEvent } from '../../shared/chat-stream';
import { ProviderResponseError } from './source-network';

export async function chatCompletionStream(url: string, init: RequestInit, emit: (event: ChatStreamEvent) => void) {
  const response = await fetch(url, { ...init, cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new ProviderResponseError(response.status, response.headers.get('retry-after'));
  if (!response.body) throw new Error('The model returned an empty stream.');
  let content = '';
  let finishReason: string | null = null;
  let usage: unknown;
  let thinking = false;
  let writing = false;
  let completed = false;
  let lastReply = '';
  let lastEmission = 0;
  let data: string[] = [];
  for await (const line of streamLines(response.body)) {
    if (line.startsWith('data:')) { data.push(line.slice(5).trimStart()); continue; }
    if (line || !data.length) continue;
    const payload = data.join('\n');
    data = [];
    if (payload === '[DONE]') { completed = true; break; }
    const chunk = JSON.parse(payload);
    if (chunk.error) throw new Error('The model interrupted its response.');
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const delta = choice?.delta;
    if (delta?.reasoning_content && !thinking) {
      thinking = true;
      emit({ type: 'progress', stage: 'thinking', message: 'Analyzing the decision and supporting evidence' });
    }
    if (typeof delta?.content !== 'string') continue;
    if (!writing && delta.content.trim()) {
      writing = true;
      emit({ type: 'progress', stage: 'writing', message: 'Writing the response and preparing draft updates' });
    }
    content += delta.content;
    if (content.length > 256 && !content.trim()) throw new Error('The model returned blank JSON output.');
    const reply = partialChatReply(content);
    if (reply !== lastReply && Date.now() - lastEmission >= 50) {
      lastReply = reply;
      lastEmission = Date.now();
      emit({ type: 'reply', text: reply });
    }
  }
  if (!completed) throw new Error('The model stream ended before completion.');
  const reply = partialChatReply(content);
  if (reply !== lastReply) emit({ type: 'reply', text: reply });
  return { choices: [{ message: { content }, finish_reason: finishReason }], usage };
}
