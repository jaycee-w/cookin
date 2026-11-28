import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { chatModelOutput, chatOutputSchema, chatPatches, chatSystemPrompt } from '../../src/backend/decisions/simulate-chat-prompt';
import { applyChatTurn } from '../../src/backend/decisions/simulate-chat-draft';
import { applyForecastBasis, validateForecastBasis } from '../../src/backend/decisions/forecast-basis';
import { decisionInput, type Evidence } from '../../src/shared/decision-schema';
import { boundedChatHistory, type ChatDraft } from '../../src/shared/simulate-chat';
import { missingChatFields } from '../../src/shared/chat-questions';

// This probe uses only the fictional records retained by evidence-forecast-check.ts.
const fixture = JSON.parse(await readFile('.local/evaluation/evidence-forecast-check.json', 'utf8'));
const evidence: Evidence[] = fixture.reports.find((record: { name: string }) => record.name.startsWith('Derive')).detail.evidence;
assert.ok(Array.isArray(evidence) && evidence.length === 2 && evidence.every(source => source.origin.includes('Fictional')),
  'First run evidence-forecast-check.ts with the fictional source fixtures.');
const model = process.argv[2] ?? 'deepseek-v4-pro';
const thinking = process.argv[3] === 'thinking';
const option = (name = '') => ({ id: randomUUID(), name, description: '', assumption: { low: null, likely: null, high: null, risk: null } });
const blank = (): ChatDraft => ({ question: '', topic: '', metric: '', unit: '', direction: 'higher', baseline: null, monthlyTrend: null,
  target: null, horizon: null, options: [option(), option()], evidenceIds: [] });
const records: unknown[] = [];

async function turn(draft: ChatDraft, message: string, userMessages: string[], history: { role: 'user' | 'assistant'; text: string }[], sources: Evidence[]) {
  const start = Date.now();
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + process.env.DEEPSEEK_API_KEY, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(thinking ? 180000 : 90000), body: JSON.stringify({ model,
      ...(thinking ? { thinking: { type: 'enabled' }, reasoning_effort: 'low', max_tokens: 12000 }
        : { temperature: 0.3, thinking: { type: 'disabled' }, max_tokens: 7500 }),
      response_format: { type: 'json_object' }, messages: [
        { role: 'system', content: chatSystemPrompt + '\nJSON format: ' + JSON.stringify(chatOutputSchema) },
        { role: 'user', content: JSON.stringify({ today: new Date().toISOString().slice(0, 10), draft, latestMessage: message,
          missingInputs: missingChatFields(draft), history: boundedChatHistory(history), evidence: sources,
          userSources: userMessages.map((text, index) => ({ index, text })), sourceLimits: [], constraintViolations: [],
          researchState: { sourceRequestShown: Boolean(sources.length), alreadySearched: false, note: '' },
        }) },
      ] }),
  });
  if (!response.ok) throw new Error('Model returned HTTP ' + response.status);
  const raw = await response.json();
  const result = chatModelOutput.parse(JSON.parse(raw.choices[0].message.content));
  const output = applyChatTurn(draft, chatPatches(result));
  output.draft = applyForecastBasis(draft, output.draft,
    result.numbers.map(group => ({ ...group, fields: group.values.filter(value => value.value !== null).map(value => value.field) })).filter(group => group.fields.length),
    result.findings, { sources, userMessages, producer: model + ' probe' });
  records.push({ message, result, draft: output.draft, durationMs: Date.now() - start, usage: raw.usage });
  await writeFile('.local/evaluation/simulate-probe-' + model + (thinking ? '-thinking' : '') + '.json', JSON.stringify(records, null, 2));
  console.log(model + ' · turn ' + records.length + ' · ' + (Date.now() - start) + ' ms');
  return output;
}

const opening = 'For fictional Lark Studio, should we keep production domestic or use a hybrid domestic/offshore setup? Compare monthly revenue in USD six months from now against a goal of USD 160,000. I have not provided our actuals yet.';
const first = await turn(blank(), opening, [opening], [], []);
assert.equal(first.draft.target, 160000); assert.equal(first.draft.horizon, 6);
assert.equal(first.draft.baseline, null); assert.equal(first.draft.monthlyTrend, null);
const message = 'I attached the fictional revenue/demand ledger and production/supplier records. Use only these records and the goal above. Develop the scenario estimates so I can preview, with traced sources and capacity limits. Do not ask me to predict the effects myself.';
const second = await turn({ ...first.draft, evidenceIds: evidence.map(source => source.id) }, message, [opening, message],
  [{ role: 'user', text: opening }, { role: 'assistant', text: first.reply }], evidence);
const input = decisionInput.parse(second.draft);
validateForecastBasis(input, evidence);
assert.equal(input.baseline, 100000); assert.equal(input.target, 160000); assert.equal(input.horizon, 6);
assert.ok(Math.abs(input.monthlyTrend - 20000 / 6) < 0.01);
for (const choice of input.options) assert.ok(input.baseline + input.horizon * input.monthlyTrend + choice.assumption.high <=
  (/hybrid/i.test(choice.name) ? 140000 : 120000) + 0.01);
const relativeDraft = { ...blank(), question: 'Should fictional Meadow launch an assistant?', metric: 'Creator retention', unit: '%',
  baseline: 10, horizon: 2, options: [option('Launch assistant'), option('Keep current app')] };
const prior = 'Current creator retention is 10 percent, and I want it to increase 50 percent over two months.';
const relative = await turn(relativeDraft, 'relative', [prior, 'relative'], [
  { role: 'user', text: prior }, { role: 'assistant', text: 'Is the increase relative, from 10% to 15%, or 50 percentage points, from 10% to 60%?' },
], []);
assert.equal(relative.draft.target, 15); assert.equal(relative.draft.monthlyTrend, null);
console.log('3/3 fictional extraction and evidence-led forecast probes passed.');
