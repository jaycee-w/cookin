import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { QueryResultRow } from 'pg';
import { sampleDecision } from '../../src/shared/packaging-sample';
import { chatQuestionDraftKey, currentChatQuestions, missingChatFields } from '../../src/shared/chat-questions';
import { boundedChatHistory, chatTurnRequest, restoreChatDraft, type ChatDraft, type ChatTurnRequest } from '../../src/shared/simulate-chat';
import { chatSources, simulateChatEnabled } from '../../src/backend/decisions/simulate-chat';
import { applyChatTurn } from '../../src/backend/decisions/simulate-chat-draft';
import { chatModelOutput, chatPatches, type ChatPatchOutput as ChatModelOutput } from '../../src/backend/decisions/simulate-chat-prompt';

const empty: ChatDraft = {
  ...sampleDecision, question: '', topic: '', metric: '', unit: '',
  baseline: null, target: null, horizon: null, monthlyTrend: null,
  options: sampleDecision.options.slice(0, 2).map(option => ({
    ...option, name: '', description: '', assumption: { low: null, likely: null, high: null, risk: null },
  })),
};
const output: ChatModelOutput = { reply: 'Let’s think through the trade-offs.', text: [], numbers: [], options: [], removeOptions: [], questions: null, citations: [], findings: [], research: null };
const numberEdit = (field: 'baseline' | 'target' | 'monthlyTrend' | 'horizon', value: number | null) => ({
  field, value, optionId: null, optionName: null, reason: 'The user supplied or confirmed this value in the conversation.',
});

test('hosted chat can be released to signed-in workspaces while preserving the off switch and optional pilot restriction', t => {
  const keys = ['COOKIN_SIMULATE_CHAT', 'COOKIN_SIMULATE_CHAT_WORKSPACES', 'COOKIN_LOCAL_DEV'] as const;
  const previous = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (previous[index] === undefined) delete process.env[key];
    else process.env[key] = previous[index];
  }));
  keys.forEach(key => delete process.env[key]);
  const workspace = { id: randomUUID(), demo: false };
  assert.equal(simulateChatEnabled(workspace), false);
  process.env.COOKIN_SIMULATE_CHAT = '1';
  assert.equal(simulateChatEnabled(workspace), true);
  assert.equal(simulateChatEnabled({ ...workspace, demo: true }), false);
  process.env.COOKIN_SIMULATE_CHAT_WORKSPACES = ' ' + randomUUID() + ', ' + workspace.id + ' ';
  assert.equal(simulateChatEnabled(workspace), true);
  assert.equal(simulateChatEnabled({ id: randomUUID(), demo: false }), false);
  process.env.COOKIN_SIMULATE_CHAT = '0';
  assert.equal(simulateChatEnabled(workspace), false);
});

test('numeric values and their source basis use one grouped model response before atomic patch validation', () => {
  const model = chatModelOutput.parse({ ...output, numbers: [{
    optionId: null, optionName: null, values: [{ field: 'target', value: 160000 }, { field: 'horizon', value: 6 }],
    kind: 'user', explanation: 'The stated goal and comparison date.', citations: [], userMessage: 0, assumptions: [], inputs: [],
  }] });
  const turn = applyChatTurn(empty, chatPatches(model));
  assert.equal(turn.draft.target, 160000);
  assert.equal(turn.draft.horizon, 6);
  assert.equal(model.numbers[0].userMessage, 0);
  assert.equal(chatModelOutput.safeParse({ ...model, numbers: [{ ...model.numbers[0], values: [{ field: 'target', value: Infinity }] }] }).success, false);
});

test('Instant retains factual and contextual updates but requires Thinking for new forecast estimates', () => {
  const group = { optionId: null, optionName: null, kind: 'calculated' as const,
    explanation: '10 percent × 1.5 = 15 percent.', citations: [], userMessage: 0, assumptions: [], inputs: ['baseline'] };
  const parsed = chatModelOutput.parse({ ...output, numbers: [{ ...group, values: [{ field: 'target', value: 15 }] }] });
  assert.equal(chatPatches(parsed, 'instant').numbers[0].value, 15);
  const estimated = chatModelOutput.parse({ ...parsed, numbers: [{ ...group, kind: 'estimated',
    optionId: empty.options[0].id, values: [{ field: 'likely', value: 5000 }] }] });
  assert.throws(() => chatPatches(estimated, 'instant'), /require Thinking/);
  assert.equal(chatPatches(estimated, 'thinking').numbers[0].value, 5000);
  assert.throws(() => chatPatches(chatModelOutput.parse({ ...estimated, numbers: [{ ...estimated.numbers[0], kind: 'calculated', userMessage: null }] }), 'instant'), /require Thinking/);
  assert.equal(chatPatches(chatModelOutput.parse({ ...estimated, numbers: [{ ...estimated.numbers[0], kind: 'calculated', userMessage: 0 }] }), 'instant').numbers[0].value, 5000);
  assert.equal(chatPatches(chatModelOutput.parse({ ...estimated, numbers: [{ ...estimated.numbers[0], kind: 'user' }] }), 'instant').numbers[0].value, 5000);
});

test('model-composed replies are preserved and an incomplete draft does not force a question card', () => {
  const turn = applyChatTurn(empty, output);
  assert.equal(turn.reply, output.reply);
  assert.equal(turn.changed, false);
  assert.equal(turn.questions, null);
  assert.deepEqual(turn.draft, empty);
  assert.ok(missingChatFields(turn.draft).includes('metric'));
});

test('a turn applies multiple structured updates without requiring the user to repeat a format', () => {
  const turn = applyChatTurn(empty, {
    ...output,
    text: [
      { field: 'question', value: 'Should we work with Aster alone or Aster and Cobalt?' },
      { field: 'metric', value: 'Revenue' }, { field: 'unit', value: 'USD' },
    ],
    options: [
      { id: null, name: 'Aster only', description: 'Funding guarantee.' },
      { id: null, name: 'Aster and Cobalt', description: 'More flexibility, more integration work.' },
    ],
    numbers: [numberEdit('target', 2e6), numberEdit('horizon', 9)],
  });
  assert.equal(turn.draft.target, 2e6);
  assert.equal(turn.draft.horizon, 9);
  assert.equal(turn.draft.options[0].id, empty.options[0].id);
  assert.equal(turn.draft.options[1].description, 'More flexibility, more integration work.');
  assert.ok(Number.isNaN(restoreChatDraft(turn.draft).baseline));
});

test('context-derived arithmetic is accepted and the application does not substitute canned replies', () => {
  const draft = { ...sampleDecision, metric: 'Creator retention', unit: '%', baseline: 10, target: null };
  const result = applyChatTurn(draft, { ...output, reply: 'A relative 50% increase from 10% gives a 15% target.',
    numbers: [{ ...numberEdit('target', 15), reason: 'The user answered relative; 10 × 1.5 = 15.' }] });
  assert.equal(result.draft.target, 15);
  assert.equal(result.reply, 'A relative 50% increase from 10% gives a 15% target.');
  assert.equal(result.questions, null);
  const endpoint = applyChatTurn({ ...sampleDecision, baseline: 50e6, target: 80e6 }, {
    ...output, numbers: [{ ...numberEdit('monthlyTrend', (60e6 - 50e6) / 6), reason: '(60 million - 50 million) / 6 months.' }],
  });
  assert.equal(endpoint.draft.monthlyTrend, (60e6 - 50e6) / 6);
  assert.equal(endpoint.draft.target, 80e6);
});

test('the exact contextual question and choices survive the backend and frontend selection', () => {
  const draft = { ...sampleDecision, unit: '%', baseline: 10, target: null, monthlyTrend: null };
  const questions: NonNullable<ChatModelOutput['questions']> = {
    kind: 'clarification', title: 'Clarify the retention target',
    description: 'These two interpretations give different targets.',
    fields: [{ id: 'target', label: 'What does the 50% increase mean?', hint: 'Current retention is 10%.',
      placeholder: '', multiline: false, action: null, choices: [
        { label: 'Relative increase', description: '10% → 15%', value: 'I mean a relative increase.' },
        { label: 'Percentage points', description: '10% → 60%', value: 'I mean 50 percentage points.' },
      ] }],
  };
  const turn = applyChatTurn(draft, { ...output, questions });
  assert.equal(turn.questions?.fields, questions.fields);
  assert.equal(turn.questions?.fields.length, 1);
  assert.equal(currentChatQuestions(restoreChatDraft(turn.draft), turn.questions), turn.questions);
  assert.equal(currentChatQuestions({ ...turn.draft, target: 15 }, turn.questions), null);
  assert.equal(currentChatQuestions({ ...turn.draft, baseline: 20 }, turn.questions), null);
  assert.equal(turn.draft.target, null);
});

test('attaching or removing evidence keeps an open question card while metric changes still invalidate it', () => {
  const proposed = { title: 'Company actuals', description: '', kind: 'data' as const, fields: [], draftKey: chatQuestionDraftKey(empty) };
  const attached = { ...empty, evidenceIds: [randomUUID()] };
  assert.equal(currentChatQuestions(attached, proposed), proposed);
  assert.equal(currentChatQuestions({ ...attached, evidenceIds: [] }, proposed), proposed);
  assert.equal(currentChatQuestions({ ...attached, metric: 'Revenue' }, proposed), null);
  const previousKey = JSON.parse(proposed.draftKey);
  previousKey.splice(8, 0, [randomUUID()]);
  const openCard = { ...proposed, draftKey: JSON.stringify(previousKey) };
  assert.equal(currentChatQuestions(attached, openCard), openCard);
});

test('renaming the same metric preserves values and only explicit clears remove them', () => {
  const renamed = applyChatTurn(sampleDecision, { ...output, text: [{ field: 'metric', value: 'Monthly active users' }] });
  assert.equal(renamed.draft.baseline, sampleDecision.baseline);
  assert.equal(renamed.draft.target, sampleDecision.target);
  const cleared = applyChatTurn(sampleDecision, { ...output, numbers: [numberEdit('target', null)] });
  assert.equal(cleared.draft.target, null);
  assert.equal(cleared.draft.baseline, sampleDecision.baseline);
});

test('unknown IDs, duplicates, side-effect fields, invalid ranges and unordered effects are rejected atomically', () => {
  const original = structuredClone(sampleDecision);
  assert.throws(() => applyChatTurn(original, { ...output,
    options: [{ id: randomUUID(), name: 'Other', description: '' }] }), /Unknown or duplicate option/);
  assert.throws(() => applyChatTurn(original, { ...output,
    numbers: [numberEdit('target', 25), numberEdit('target', 30)] }), /once/);
  assert.equal(applyChatTurn(original, { ...output, numbers: [numberEdit('target', 25), numberEdit('target', 25)] }).draft.target, 25);
  for (const value of [0, 25, 1.5]) {
    assert.throws(() => applyChatTurn(original, { ...output, numbers: [numberEdit('horizon', value)] }), /whole months/);
  }
  assert.throws(() => applyChatTurn(original, { ...output, numbers: [
    { field: 'risk', value: 101, optionId: original.options[0].id, optionName: null, reason: 'Invalid risk.' },
  ] }), /risk/);
  assert.throws(() => applyChatTurn(original, { ...output, numbers: [
    { field: 'low', value: 1e6, optionId: original.options[0].id, optionName: null, reason: 'Invalid ordering.' },
  ] }), /low ≤ likely/);
  assert.equal(chatModelOutput.safeParse({ ...output, runSimulation: true }).success, false);
  assert.equal(chatModelOutput.safeParse({ ...output, numbers: [{ ...numberEdit('target', 1), value: Infinity }] }).success, false);
  assert.deepEqual(original, sampleDecision);
});

test('existing unfinished values do not prevent discussion or unrelated corrections', () => {
  const draft = { ...sampleDecision, horizon: 99 };
  const turn = applyChatTurn(draft, { ...output, numbers: [numberEdit('target', 30)] });
  assert.equal(turn.draft.target, 30);
  assert.equal(turn.draft.horizon, 99);
  assert.equal(turn.reply, output.reply);
});

test('new option assumptions refer to the server-assigned ID and membership remains outside model control', () => {
  const turn = applyChatTurn(empty, { ...output,
    options: [{ id: null, name: 'Pilot', description: '' }],
    numbers: [{ field: 'likely', optionId: null, optionName: 'Pilot', value: 3, reason: 'User estimate.' }],
  });
  assert.equal(turn.draft.options[0].assumption.likely, 3);
  assert.equal(turn.draft.options[0].id, empty.options[0].id);
  assert.throws(() => applyChatTurn(empty, { ...output, numbers: [
    { field: 'likely', optionId: randomUUID(), optionName: null, value: 3, reason: 'Unknown option.' },
  ] }), /Unknown assumption/);
});

test('recent conversation retains up to twelve turns while respecting the byte budget', () => {
  const short = Array.from({ length: 30 }, (_, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, text: 'Turn ' + index }));
  const retained = boundedChatHistory(short);
  assert.equal(retained.length, 24);
  assert.equal(retained[0].text, 'Turn 6');
  const long = boundedChatHistory(short.map(turn => ({ ...turn, text: '描述'.repeat(2000) })));
  assert.ok(new TextEncoder().encode(JSON.stringify(long)).length <= 24000);
  assert.ok(long.every(turn => turn.text.length <= 2000));
  assert.equal(chatTurnRequest.safeParse({ draft: empty, history: long, message: 'relative', revision: 1 }).success, true);
});

test('chat loads approved selected attachment bodies and only reviewed excerpts from selected watches', async () => {
  const pg = await PGlite.create();
  try {
    const migrations = new URL('../../netlify/database/migrations/', import.meta.url);
    for (const name of (await readdir(migrations)).sort()) await pg.exec(await readFile(new URL(name + '/migration.sql', migrations), 'utf8'));
    const workspace = randomUUID();
    const otherWorkspace = randomUUID();
    const decision = randomUUID();
    const watch = randomUUID();
    const otherWatch = randomUUID();
    await pg.query('INSERT INTO "user" (id,name,email) VALUES ($1,$2,$3)', ['tester', 'Tester', 'test@cookin.test']);
    await pg.query('INSERT INTO workspaces (id,name,owner_id) VALUES ($1,$2,$3),($4,$5,$3)', [workspace, 'Chat', 'tester', otherWorkspace, 'Other']);
    await pg.query('INSERT INTO decisions (id,workspace_id,author_id,draft) VALUES ($1,$2,$3,$4)', [decision, workspace, 'tester', sampleDecision]);
    await pg.query("INSERT INTO watches (id,workspace_id,title,kind,locator,cadence) VALUES ($1,$2,'Watch','feed','https://example.com','daily'),($3,$4,'Other watch','feed','https://example.org','daily')", [watch, workspace, otherWatch, otherWorkspace]);
    await pg.query('INSERT INTO watch_targets (watch_id,decision_id) VALUES ($1,$2)', [watch, decision]);
    async function evidence(title: string, body: string, opts: { workspace?: string; watch?: string; approved?: boolean; kind?: string } = {}) {
      const evidenceId = randomUUID();
      const item = {
        title, origin: 'https://example.com', sourceKey: title, coverage: 'excerpt',
        kind: opts.kind ?? 'market', modelAllowed: opts.approved ?? true, excerpts: [{ locator: 'Paragraph 1', text: body }],
      };
      await pg.query('INSERT INTO evidence_versions (id,workspace_id,source_key,content_hash,item,watch_id) VALUES ($1,$2,$3,$4,$5,$6)',
        [evidenceId, opts.workspace ?? workspace, title, title, item, opts.watch ?? null]);
      return evidenceId;
    }
    const body = 'A'.repeat(1300) + 'Tail of the selected attachment.';
    const attachment = await evidence('Attachment', body);
    const privateAttachment = await evidence('Private', 'private secret', { kind: 'internal' });
    const unapproved = await evidence('Unapproved', 'unapproved content', { approved: false });
    const foreign = await evidence('Foreign', 'other workspace', { workspace: otherWorkspace });
    const approvedWatchEvidence = await evidence('Reviewed watch', 'reviewed watch body', { watch });
    const unseenWatchEvidence = await evidence('Unreviewed watch', 'unreviewed watch body', { watch });
    await pg.query("INSERT INTO decision_signals (decision_id,evidence_id,status) VALUES ($1,$2,'reviewed'),($1,$3,'new')",
      [decision, approvedWatchEvidence, unseenWatchEvidence]);
    const input: ChatTurnRequest = {
      draft: { ...empty, evidenceIds: [attachment, unapproved, unseenWatchEvidence] },
      message: 'Analyze the sources', history: [], revision: 0, watchIds: [watch],
    };
    const read = async <T extends QueryResultRow>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows;
    const staged = await chatSources(workspace, input, read);
    assert.deepEqual(staged.map(item => item.id), [attachment, approvedWatchEvidence]);
    assert.equal(staged[0].excerpts[0].text, body);
    assert.equal(staged[1].excerpts[0].text, 'reviewed watch body');
    const companyInput = { ...input, draft: { ...empty, evidenceIds: [privateAttachment] }, watchIds: [] };
    assert.equal((await chatSources(workspace, companyInput, read))[0].excerpts[0].text, 'private secret');
    await pg.query("UPDATE evidence_versions SET item=jsonb_set(item,'{modelAllowed}','false'::jsonb) WHERE id=$1", [privateAttachment]);
    assert.deepEqual(await chatSources(workspace, companyInput, read), []);
    assert.deepEqual(await chatSources(workspace, { ...input, decision }, read), staged);
    const reusedDecision = randomUUID();
    await pg.query('INSERT INTO decisions (id,workspace_id,author_id,draft) VALUES ($1,$2,$3,$4)',
      [reusedDecision, workspace, 'tester', sampleDecision]);
    const reopenedInput = {
      ...input, decision: reusedDecision, watchIds: [],
      draft: { ...input.draft, evidenceIds: [approvedWatchEvidence] },
    };
    assert.deepEqual((await chatSources(workspace, reopenedInput, read)).map(item => item.id), [approvedWatchEvidence]);
    await pg.query("INSERT INTO decision_signals (decision_id,evidence_id,status) VALUES ($1,$2,'new')",
      [reusedDecision, approvedWatchEvidence]);
    assert.deepEqual(await chatSources(workspace, reopenedInput, read), []);
    // A dismissed update never reaches this decision's chat, as an attachment or through its source.
    await pg.query("UPDATE decision_signals SET status='dismissed' WHERE decision_id=$1 AND evidence_id=$2", [reusedDecision, approvedWatchEvidence]);
    assert.deepEqual(await chatSources(workspace, reopenedInput, read), []);
    await pg.query('INSERT INTO watch_targets (watch_id,decision_id) VALUES ($1,$2)', [watch, reusedDecision]);
    assert.deepEqual(await chatSources(workspace, { ...reopenedInput, draft: { ...empty, evidenceIds: [] }, watchIds: [watch] }, read), []);

    await assert.rejects(chatSources(workspace, { ...input, draft: { ...empty, evidenceIds: [foreign] } }, read), /selected evidence items/);
    await assert.rejects(chatSources(workspace, { ...input, watchIds: [otherWatch] }, read), /selected watches/);
  } finally {
    await pg.close();
  }
});

