import assert from 'node:assert/strict';
import test from 'node:test';
import { partialChatReply, streamLines, type ChatStreamEvent } from '../../src/shared/chat-stream';
import { chatTurnRequest, type ChatTurnRequest } from '../../src/shared/simulate-chat';
import { sampleDecision } from '../../src/shared/packaging-sample';
import { chatCompletionStream } from '../../src/backend/infrastructure/chat-completion-stream';
import { ProviderResponseError } from '../../src/backend/infrastructure/source-network';
import { chatHistoryFromTurns, chatSubmissionMessage, chatTurnsForEvidence, requestChat } from '../../src/frontend/decisions/simulate-chat-client';
import { withoutAnsweredQuestions, type ChatQuestions } from '../../src/shared/chat-questions';
import { chatSystemPrompt } from '../../src/backend/decisions/simulate-chat-prompt';

function bytes(text: string, width = 3) {
  const content = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({ start(controller) {
    for (let offset = 0; offset < content.length; offset += width) controller.enqueue(content.slice(offset, offset + width));
    controller.close();
  } });
}
const input: ChatTurnRequest = { draft: sampleDecision, message: 'Explain the options.', history: [], revision: 0 };
const turn = { draft: sampleDecision, reply: 'A complete, validated reply.', changed: false, questions: null, citations: [], revision: 0 };
const questions: ChatQuestions = { kind: 'details', title: 'Company facts', description: '', fields: [
  { id: 'metric', label: 'Primary metric', hint: '', placeholder: '', multiline: false, choices: [] },
  { id: 'goal', label: 'Goal and date', hint: '', placeholder: '', multiline: true, choices: [] },
  { id: 'cost', label: 'Current unit cost', hint: '', placeholder: '', multiline: false, choices: [] },
] };

test('one submission combines partial form answers, the note and source-analysis intent without inventing empty answers', () => {
  const message = chatSubmissionMessage('Read the selected fictional cost note.', questions,
    { metric: 'Cost per handbag in USD', goal: 'Reduce cost 15% in twelve months', cost: '   ', obsolete: 'Old answer' }, true);
  assert.match(message, /Read the selected fictional cost note/);
  assert.match(message, /Primary metric: Cost per handbag in USD/);
  assert.match(message, /Goal and date: Reduce cost 15% in twelve months/);
  assert.match(message, /Develop the forecast from our current details and selected sources/);
  assert.doesNotMatch(message, /Current unit cost:|Old answer/);
  assert.equal(message.match(/Reduce cost 15%/g)?.length, 1);
});

test('a short clarification, source-only send and plain chat retain their distinct content', () => {
  assert.equal(chatSubmissionMessage('', { ...questions, kind: 'clarification' }, { metric: 'relative' }), 'relative');
  assert.equal(chatSubmissionMessage('Keep discussing the trade-off.', null, { goal: 'Old answer' }), 'Keep discussing the trade-off.');
  assert.match(chatSubmissionMessage('', null, {}), /selected sources/);
  assert.match(chatSubmissionMessage('', null, {}, true), /^Develop the forecast/);
});

test('combined input limits reject oversized messages without truncating or changing pending answers', () => {
  const answers = { metric: 'Cost per unit', goal: 'a'.repeat(900) };
  const snapshot = structuredClone(answers);
  assert.throws(() => chatSubmissionMessage('b'.repeat(5900), questions, answers), /too long together/);
  assert.deepEqual(answers, snapshot);
});

test('form answers and source references travel in the same single chat request', async t => {
  const message = chatSubmissionMessage('Use this note with the form.', questions, { metric: 'Cost per handbag' });
  const draft = { ...sampleDecision, evidenceIds: ['ec7e8e5b-2b55-4a5b-95de-016bb38e5734'] };
  const requests: ChatTurnRequest[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return new Response(bytes(JSON.stringify({ type: 'complete', turn }) + '\n'));
  });
  await requestChat('/chat', { ...input, message, draft }, new AbortController().signal, () => {});
  assert.equal(requests.length, 1);
  assert.equal(requests[0].message, message);
  assert.deepEqual(requests[0].draft.evidenceIds, draft.evidenceIds);
});

test('response mode accepts both choices and retains compatibility with existing chat requests', () => {
  assert.equal(chatTurnRequest.parse(input).mode, undefined);
  for (const mode of ['instant', 'thinking']) assert.equal(chatTurnRequest.parse({ ...input, mode }).mode, mode);
  assert.equal(chatTurnRequest.safeParse({ ...input, mode: 'turbo' }).success, false);
});

test('removing a file or turning off analysis also excludes turns that quoted that source from later model history', () => {
  const turns = [{ user: 'General discussion' }, { user: 'Allowed file', citations: [{ id: 'allowed' }] },
    { user: 'Permission revoked', citations: [{ id: 'revoked' }] }, { user: 'File removed', citations: [{ id: 'removed' }] },
    { user: 'Mixed sources', citations: [{ id: 'allowed' }, { id: 'revoked' }] }];
  const evidence = [{ id: 'allowed', modelAllowed: true }, { id: 'revoked', modelAllowed: false }];
  assert.deepEqual(chatTurnsForEvidence(turns, evidence).map(turn => turn.user), ['General discussion', 'Allowed file']);
  assert.deepEqual(chatTurnsForEvidence(turns, []).map(turn => turn.user), ['General discussion']);
});

test('several clarification answers keep their questions, so bare numbers are not ambiguous', () => {
  const card: ChatQuestions = { kind: 'clarification', title: 'Hong Kong expansion details', description: '', fields: [
    { id: 'start', label: 'What was the starting MAU in Hong Kong?', hint: '', placeholder: '', multiline: false, choices: [] },
    { id: 'budget', label: 'Hong Kong budget', hint: '', placeholder: '', multiline: false, choices: [] },
  ] };
  assert.equal(chatSubmissionMessage('', card, { start: '500', budget: '4000000' }),
    'What was the starting MAU in Hong Kong? 500\nHong Kong budget: 4000000');
  assert.equal(chatSubmissionMessage('', card, { start: '500', budget: ' ' }), '500');
});

test('a new card never repeats a question the user just answered, including "not sure"', () => {
  const field = (id: string, label: string) => ({ id, label, hint: '', placeholder: '', multiline: false, choices: [] });
  const card: ChatQuestions = { kind: 'data', title: 'Brazil market data', description: '', draftKey: '[]', fields: [
    field('size', 'Brazil food delivery market size'), field('cac', 'Expected acquisition cost per user')] };
  assert.deepEqual(withoutAnsweredQuestions(card, ['Brazil food-delivery market size?'])?.fields.map(item => item.id), ['cac']);
  assert.equal(withoutAnsweredQuestions(card, ['Brazil food delivery market size', 'Expected acquisition cost per user']), null);
  assert.equal(withoutAnsweredQuestions(card, ['Target MAU after 6 months']), card);
  assert.equal(withoutAnsweredQuestions(null, ['Anything']), null);
});

test('the prompt keeps a "not sure" answer settled: no assumed default and no repeat request for the same data', () => {
  // Phase 7 (simulate-chat-33): before/after runs are in README → Deployment and verification.
  assert.match(chatSystemPrompt, /leave that field unset \(never substitute an assumed default such as a flat monthly trend of 0\)/);
  assert.match(chatSystemPrompt, /or as a request for the same figure or the same data it asked about/);
  assert.match(chatSystemPrompt, /"No", "not sure" or "unknown" in answer to a question about whether that data exists counts as declining/);
});

test('model history keeps the questions a card showed even after a long reply', () => {
  const history = chatHistoryFromTurns([{ user: 'Should we expand to Brazil?', assistant: 'Context. '.repeat(400), questions: {
    kind: 'clarification', title: 'Hong Kong', description: '', fields: [
      { id: 'start', label: 'Starting MAU in Hong Kong', hint: '', placeholder: '', multiline: false, choices: [] },
      { id: 'budget', label: 'Hong Kong budget', hint: '', placeholder: '', multiline: false, choices: [] }] } },
  { user: 'Pending turn without a reply' }]);
  assert.equal(history.length, 2);
  assert.ok(history[1].text.length <= 2000);
  assert.match(history[1].text, /Questions shown: Starting MAU in Hong Kong \| Hong Kong budget$/);
});

test('stream framing preserves multibyte text, split CRLF and a final line without a newline', async () => {
  const text = 'data: {"reply":"你好 🥘"}\r\n\r\ndata: [DONE]';
  const lines: string[] = [];
  for await (const line of streamLines(bytes(text, 1))) lines.push(line);
  assert.deepEqual(lines, ['data: {"reply":"你好 🥘"}', '', 'data: [DONE]']);
});

test('partial reply decoding handles escaped quotes, slashes, newlines and Unicode without leaking other JSON fields', () => {
  const reply = 'Use "two" sources.\nPath C:\\notes · 你好 🥘';
  const json = JSON.stringify({ reply, numbers: [{ private: 'Do not stream this field.' }] });
  for (let length = 0; length <= json.length; length++) assert.ok(reply.startsWith(partialChatReply(json.slice(0, length))));
  assert.equal(partialChatReply(json), reply);
  assert.equal(partialChatReply('{"reply":"\\u4f60\\u597d\\ud83e\\udd58"}'), '你好🥘');
  assert.equal(partialChatReply('{"reply":"safe\\u4f'), 'safe');
  assert.equal(partialChatReply('{"text":[{"reply":"nested"}]}'), '');
});

test('provider streaming exposes the public reply and real activity while discarding raw reasoning', async t => {
  const content = JSON.stringify({ reply: 'Read the "ledger". 你好', numbers: [] });
  const chunks = [{ choices: [{ delta: { reasoning_content: 'Private internal reasoning that must not reach the UI.' } }] },
    ...[...content].map(char => ({ choices: [{ delta: { content: char } }] })),
    { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 20 } }];
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes(chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\r\n\r\n').join('') + 'data: [DONE]\r\n\r\n')));
  const events: ChatStreamEvent[] = [];
  const result = await chatCompletionStream('https://api.deepseek.com/chat/completions', {}, event => events.push(event));
  assert.equal(result.choices[0].message.content, content);
  assert.equal(result.choices[0].finish_reason, 'stop');
  assert.deepEqual(result.usage, { prompt_tokens: 30, completion_tokens: 20 });
  assert.ok(events.some(event => event.type === 'progress' && event.stage === 'thinking'));
  assert.ok(events.some(event => event.type === 'reply' && event.text === 'Read the "ledger". 你好'));
  assert.doesNotMatch(JSON.stringify(events) + JSON.stringify(result), /Private internal reasoning/);
});

test('an interrupted provider stream cannot masquerade as a complete response', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes('data: {"choices":[{"delta":{"content":"{\\"reply\\":\\"unfinished"}}]}\n\n')));
  await assert.rejects(chatCompletionStream('https://api.deepseek.com/chat/completions', {}, () => {}), /before completion/);
});

test('blank JSON space streams fail early instead of consuming the entire response budget', async t => {
  const frame = 'data: ' + JSON.stringify({ choices: [{ delta: { content: ' '.repeat(300) } }] }) + '\n\n';
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes(frame)));
  await assert.rejects(chatCompletionStream('https://api.deepseek.com/chat/completions', {}, () => {}), /blank JSON output/);
});

test('provider rate limits preserve their status and retry-after value', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429, headers: { 'Retry-After': '2' } }));
  await assert.rejects(chatCompletionStream('https://api.deepseek.com/chat/completions', {}, () => {}),
    error => error instanceof ProviderResponseError && error.status === 429 && error.retryAfter === '2');
});

test('the client waits for the validated completion event and retains source errors', async t => {
  const events: ChatStreamEvent[] = [{ type: 'progress', stage: 'sources', message: '2 approved sources selected' },
    { type: 'reply', text: 'Provisional reply' }, { type: 'reset' }, { type: 'heartbeat' }, { type: 'complete', turn }];
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes(events.map(event => JSON.stringify(event)).join('\n') + '\n', 1)));
  const seen: ChatStreamEvent[] = [];
  assert.deepEqual(await requestChat('/chat', input, new AbortController().signal, event => seen.push(event)), turn);
  assert.deepEqual(seen, events.slice(0, -1));
});

test('a partial or failed response never returns a draft to apply', async t => {
  const partial = JSON.stringify({ type: 'reply', text: 'Not validated yet.' }) + '\n';
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes(partial)));
  await assert.rejects(requestChat('/chat', input, new AbortController().signal, () => {}), /interrupted.*draft has not changed/);
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes(partial + JSON.stringify({ type: 'error', message: 'Source approval required.' }) + '\n')));
  await assert.rejects(requestChat('/chat', input, new AbortController().signal, () => {}), /Source approval required/);
});

test('stopping a request wins a race with a final completion event', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes(JSON.stringify({ type: 'complete', turn }) + '\n')));
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(requestChat('/chat', input, abort.signal, () => {}), { name: 'AbortError' });
});
