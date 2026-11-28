import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { sampleDecision, sampleEvidence } from '../../src/shared/packaging-sample';
import { modelCatalog } from '../../src/shared/model-catalog';
import { assess, modelEvidence, privateModelEnabled } from '../../src/backend/decisions/model-assessment';

test('model input omits restricted or unapproved evidence', () => {
  const items = sampleEvidence.map(item => ({ ...item, id: randomUUID(), imported_at: new Date().toISOString(), modelAllowed: true }));
  const unapproved = { ...items[2], id: randomUUID(), modelAllowed: false };
  assert.deepEqual(modelEvidence([...items, unapproved], false).map(item => item.id), [items[2].id]);
  assert.equal(modelEvidence([...items, unapproved], true).length, 3);
});

test('DeepSeek retries blank JSON then validates option IDs and counts billed tokens', async t => {
  const payload = { options: sampleDecision.options.map(option => ({
    optionId: option.id, assumption: null, rationale: 'Evidence is incomplete.', citations: [],
  })), gaps: ['Missing upgrade data.'] };
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    return Response.json({ choices: [{ message: { content: attempts === 1 ? '   ' : JSON.stringify(payload) } }],
      usage: { prompt_tokens: 500, completion_tokens: 40 }, model: 'test-flash' });
  });
  const result = await assess({ provider: 'deepseek', model: 'deepseek-flash', key: 'test-only', input: sampleDecision, evidence: [] });
  assert.equal(result.usage.attempts, 2);
  assert.equal(result.usage.inputTokens, 1000);
  assert.equal(result.usage.outputTokens, 80);
  assert.deepEqual(result.result, payload);
});

test('Groq uses strict structured output and counts cached and completion tokens', async t => {
  const payload = { options: sampleDecision.options.map(option => ({
    optionId: option.id, assumption: null, rationale: 'Evidence is incomplete.', citations: [],
  })), gaps: ['Missing upgrade data.'] };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    const request = JSON.parse(String(init.body));
    assert.equal(request.model, modelCatalog.groq.id);
    assert.equal(request.reasoning_effort, 'low');
    assert.equal(request.include_reasoning, false);
    assert.equal(request.max_completion_tokens, 2400);
    assert.equal(request.response_format.type, 'json_schema');
    assert.equal(request.response_format.json_schema.strict, true);
    assert.equal(request.response_format.json_schema.schema.additionalProperties, false);
    return Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }],
      usage: { prompt_tokens: 20000, completion_tokens: 2000, prompt_tokens_details: { cached_tokens: 1000 } } });
  });
  const result = await assess({ provider: 'groq', model: modelCatalog.groq.id, key: 'test-only', input: sampleDecision, evidence: [] });
  assert.deepEqual(result.result, payload);
  assert.equal(result.usage.outputTokens, 2000);
  assert.ok(Math.abs(result.usage.estimatedUsd - 0.004125) < 1e-10);
});

test('Groq rejects invented citations even in well-formed JSON', async t => {
  const payload = { options: sampleDecision.options.map(option => ({
    optionId: option.id, assumption: option.assumption, rationale: 'An unsupported claim.', citations: [randomUUID()],
  })), gaps: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
  await assert.rejects(assess({ provider: 'groq', model: modelCatalog.groq.id, key: 'test-only', input: sampleDecision, evidence: [] }), /usable assessment/);
});

test('private model approval requires the current Groq model in the operator allowlist', () => {
  const original = process.env.COOKIN_PRIVATE_MODELS;
  try {
    process.env.COOKIN_PRIVATE_MODELS = 'mistral-small-2603';
    assert.equal(privateModelEnabled(modelCatalog.groq.id), false);
    assert.equal(privateModelEnabled('mistral-small-2603'), false);
    process.env.COOKIN_PRIVATE_MODELS = `${modelCatalog.groq.id},${modelCatalog.deepseek.id}`;
    assert.equal(privateModelEnabled(modelCatalog.groq.id), true);
    assert.equal(privateModelEnabled(modelCatalog.deepseek.id), false);
  } finally {
    if (original === undefined) delete process.env.COOKIN_PRIVATE_MODELS;
    else process.env.COOKIN_PRIVATE_MODELS = original;
  }
});
