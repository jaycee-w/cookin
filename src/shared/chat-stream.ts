import type { ChatTurnResponse } from './simulate-chat';

export type ChatProgress = {
  type: 'progress';
  stage: 'sources' | 'waiting' | 'thinking' | 'searching' | 'writing' | 'validating' | 'retrying';
  message: string;
  items?: string[];
};
/** A failed turn. `code` and `retry` are set for typed AI errors (see backend/models/ai-errors.ts). */
export type ChatErrorEvent = { type: 'error'; message: string; code?: string; retry?: string; retryAt?: string };
export type ChatStreamEvent = ChatProgress | { type: 'reply'; text: string } | { type: 'reset' } |
  { type: 'complete'; turn: ChatTurnResponse } | ChatErrorEvent | { type: 'heartbeat' };

export async function* streamLines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let newline: number;
      while ((newline = pending.indexOf('\n')) !== -1) {
        yield pending.slice(0, newline).replace(/\r$/, '');
        pending = pending.slice(newline + 1);
      }
      if (done) break;
    }
    if (pending) yield pending.replace(/\r$/, '');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Only the public reply string is exposed before the complete JSON is validated.
export function partialChatReply(json: string) {
  const prefix = /^\s*\{\s*"reply"\s*:\s*"/.exec(json);
  if (!prefix) return '';
  let reply = '';
  for (let index = prefix[0].length; index < json.length; index++) {
    const char = json[index];
    if (char === '"') break;
    if (char !== '\\') { reply += char; continue; }
    const escaped = json[++index];
    if (!escaped) break;
    if (escaped === 'u') {
      const digits = json.slice(index + 1, index + 5);
      if (!/^[\da-f]{4}$/i.test(digits)) break;
      reply += String.fromCharCode(parseInt(digits, 16));
      index += 4;
    } else {
      const escapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
      if (!(escaped in escapes)) break;
      reply += escapes[escaped];
    }
  }
  return /[\uD800-\uDBFF]$/.test(reply) ? reply.slice(0, -1) : reply;
}
