import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { AiError } from '../../src/backend/models/ai-errors';
import { aiStatus, resolveModelAccess, type WorkspaceAiAccess } from '../../src/backend/models/model-access';
import { completionUsd, reservationUsd } from '../../src/backend/models/model-tariff';
import { admitRequest, requestFingerprint, settleRequest, type AdmitInput, type RunInTransaction } from '../../src/backend/models/usage-ledger';
import { readBoundedText } from '../../src/backend/infrastructure/bounded-body';

const migrations = new URL('../../netlify/database/migrations/', import.meta.url);

async function migratedDatabase() {
  const pg = await PGlite.create();
  for (const name of (await readdir(migrations)).sort()) {
    await pg.exec(await readFile(new URL(name + '/migration.sql', migrations), 'utf8'));
  }
  return pg;
}

/** Adapts PGlite to the ledger's transaction and query helpers. */
function ledgerDb(pg: PGlite) {
  const run: RunInTransaction = fn => pg.transaction(tx => fn({
    query: async (sql, params) => ({ rows: (await tx.query<Record<string, unknown>>(sql, params)).rows }),
  }));
  const query = (async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows) as never;
  return { run, query };
}

async function workspaceRow(pg: PGlite) {
  await pg.query('INSERT INTO "user" (id,name,email) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', ['owner', 'Owner', 'owner@cookin.test']);
  return (await pg.query<{ id: string }>('INSERT INTO workspaces (name,owner_id) VALUES ($1,$2) RETURNING id', ['Pilot', 'owner'])).rows[0].id;
}

function turn(workspaceId: string, overrides: Partial<AdmitInput> = {}): AdmitInput {
  return {
    workspaceId, actorId: 'user-a', clientRequestId: randomUUID(), fingerprint: 'f1', purpose: 'chat', billing: 'cookin',
    mode: 'instant', model: 'deepseek-v4-pro', promptVersion: 'test', reservedMicroUsd: 1000, leaseSeconds: 120, ...overrides,
  };
}

const settled = { status: 'completed' as const, usage: { inputTokens: 100, cachedTokens: 0, outputTokens: 50 }, providerCalls: 1, costUsd: 0.0001 };

test('every migration applies in order to an empty database', async () => {
  const pg = await migratedDatabase();
  try {
    const tables = (await pg.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")).rows.map(row => row.table_name);
    for (const name of ['workspace_ai_access', 'model_requests', 'runs', 'watches']) assert.ok(tables.includes(name), name);
  } finally { await pg.close(); }
});

test('admission rejects duplicates, concurrent turns and conflicting request IDs', async () => {
  const pg = await migratedDatabase();
  const { run, query } = ledgerDb(pg);
  try {
    const ws = await workspaceRow(pg);
    const first = turn(ws);
    const id = await admitRequest(first, run);
    await assert.rejects(admitRequest(first, run), (error: AiError) => error.code === 'AI_REQUEST_IN_PROGRESS');
    await assert.rejects(admitRequest(turn(ws), run), (error: AiError) => error.code === 'AI_REQUEST_IN_PROGRESS');
    // Another member of the same workspace also waits: one chat turn per workspace at a time.
    await assert.rejects(admitRequest(turn(ws, { actorId: 'user-b' }), run), (error: AiError) => error.code === 'AI_REQUEST_IN_PROGRESS');
    await settleRequest(id, settled, query);
    await assert.rejects(admitRequest(first, run), (error: AiError) => error.code === 'AI_REQUEST_CONFLICT' && error.retry === 'start_new_request');
    await assert.rejects(admitRequest({ ...first, fingerprint: 'changed' }, run), (error: AiError) => error.code === 'AI_REQUEST_CONFLICT');
    assert.ok(await admitRequest(turn(ws), run));
  } finally { await pg.close(); }
});

test('parallel admissions for one workspace admit exactly one turn', async () => {
  const pg = await migratedDatabase();
  const { run } = ledgerDb(pg);
  try {
    const ws = await workspaceRow(pg);
    const results = await Promise.allSettled(['a', 'b', 'c', 'd', 'e'].map(actor => admitRequest(turn(ws, { actorId: actor }), run)));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  } finally { await pg.close(); }
});

test('daily turn and global spend caps apply only to Cookin-billed turns', async () => {
  const pg = await migratedDatabase();
  const { run, query } = ledgerDb(pg);
  const previous = { turns: process.env.COOKIN_AI_USER_DAILY_TURNS, usd: process.env.COOKIN_AI_GLOBAL_DAILY_USD };
  process.env.COOKIN_AI_USER_DAILY_TURNS = '2';
  process.env.COOKIN_AI_GLOBAL_DAILY_USD = '0.01';
  try {
    const ws = await workspaceRow(pg);
    for (let index = 0; index < 2; index++) await settleRequest(await admitRequest(turn(ws), run), settled, query);
    await assert.rejects(admitRequest(turn(ws), run), (error: AiError) => error.code === 'AI_ALLOWANCE_EXHAUSTED' && Boolean(error.retryAt));
    // A workspace's own key is not limited by Cookin's allowance.
    await settleRequest(await admitRequest(turn(ws, { billing: 'workspace' }), run), settled, query);
    // A reservation larger than the remaining global budget is refused before any provider call.
    await assert.rejects(admitRequest(turn(ws, { actorId: 'user-b', reservedMicroUsd: 20_000 }), run),
      (error: AiError) => error.code === 'AI_ALLOWANCE_EXHAUSTED');
  } finally {
    process.env.COOKIN_AI_USER_DAILY_TURNS = previous.turns;
    process.env.COOKIN_AI_GLOBAL_DAILY_USD = previous.usd;
    if (previous.turns === undefined) delete process.env.COOKIN_AI_USER_DAILY_TURNS;
    if (previous.usd === undefined) delete process.env.COOKIN_AI_GLOBAL_DAILY_USD;
    await pg.close();
  }
});

test('expired leases and unknown usage keep their full reservation', async () => {
  const pg = await migratedDatabase();
  const { run, query } = ledgerDb(pg);
  try {
    const ws = await workspaceRow(pg);
    const stale = await admitRequest(turn(ws, { reservedMicroUsd: 7000 }), run);
    await pg.query("UPDATE model_requests SET lease_until = now() - interval '1 second' WHERE id=$1", [stale]);
    const next = await admitRequest(turn(ws, { actorId: 'user-b' }), run);
    const expired = (await pg.query<{ status: string; cost_micro_usd: string }>('SELECT status, cost_micro_usd FROM model_requests WHERE id=$1', [stale])).rows[0];
    assert.deepEqual([expired.status, Number(expired.cost_micro_usd)], ['usage_unknown', 7000]);
    await settleRequest(next, { ...settled, costUsd: null }, query);
    const unknown = (await pg.query<{ status: string; cost_micro_usd: string }>('SELECT status, cost_micro_usd FROM model_requests WHERE id=$1', [next])).rows[0];
    assert.deepEqual([unknown.status, Number(unknown.cost_micro_usd)], ['usage_unknown', 1000]);
  } finally { await pg.close(); }
});

test('model access resolution honours suspension, own keys, the policy and demos', async () => {
  const workspace = { id: randomUUID(), demo: false, model_provider: null, model_name: null, private_model_approved: false };
  const env = { policy: process.env.COOKIN_MANAGED_AI_POLICY, key: process.env.COOKIN_MANAGED_DEEPSEEK_API_KEY };
  const settings = (value: Partial<WorkspaceAiAccess> | null) => async () =>
    value && { status: 'default' as const, credential_mode: 'managed' as const, daily_turn_limit: null, ...value };
  const own = async () => ({ provider: 'groq' as const, model: 'openai/gpt-oss-120b' as const, key: 'own-key', privateAllowed: false });
  const none = async () => null;
  process.env.COOKIN_MANAGED_AI_POLICY = 'open';
  process.env.COOKIN_MANAGED_DEEPSEEK_API_KEY = 'sentinel-managed-key';
  try {
    assert.equal((await resolveModelAccess(workspace, { settings: settings(null), ownModel: own })).access?.billing, 'cookin');
    assert.equal((await resolveModelAccess(workspace, { settings: settings({ credential_mode: 'own_key' }), ownModel: own })).access?.key, 'own-key');
    assert.equal((await resolveModelAccess(workspace, { settings: settings({ credential_mode: 'own_key' }), ownModel: none })).reason, 'own_key_missing');
    assert.equal((await resolveModelAccess(workspace, { settings: settings({ status: 'suspended' }), ownModel: own })).access, null);
    assert.equal((await resolveModelAccess({ ...workspace, demo: true }, { settings: settings(null), ownModel: own })).reason, 'demo');
    process.env.COOKIN_MANAGED_AI_POLICY = 'approved';
    assert.equal((await resolveModelAccess(workspace, { settings: settings(null), ownModel: none })).reason, 'not_enabled');
    assert.equal((await resolveModelAccess(workspace, { settings: settings({ status: 'enabled' }), ownModel: none })).access?.billing, 'cookin');
    process.env.COOKIN_MANAGED_AI_POLICY = 'off';
    // The kill switch leaves an explicitly connected legacy workspace key working.
    assert.equal((await resolveModelAccess(workspace, { settings: settings(null), ownModel: own })).access?.billing, 'workspace');
    process.env.COOKIN_MANAGED_AI_POLICY = 'open';
    const status = await aiStatus(workspace, 'user-a', { settings: settings(null), ownModel: none,
      usage: async () => ({ actorTurns: 3, workspaceTurns: 3, globalMicroUsd: 0 }) });
    assert.equal(status.source, 'cookin');
    assert.equal(status.remaining, 37);
    assert.ok(!JSON.stringify(status).includes('sentinel-managed-key'));
  } finally {
    if (env.policy === undefined) delete process.env.COOKIN_MANAGED_AI_POLICY; else process.env.COOKIN_MANAGED_AI_POLICY = env.policy;
    if (env.key === undefined) delete process.env.COOKIN_MANAGED_DEEPSEEK_API_KEY; else process.env.COOKIN_MANAGED_DEEPSEEK_API_KEY = env.key;
  }
});

test('tariff reservations exceed realistic usage and request fingerprints hide inputs', () => {
  const peak = new Date('2026-11-30T02:00:00Z');
  const offPeak = new Date('2026-11-29T12:00:00Z');
  const usage = { inputTokens: 10_000, cachedTokens: 0, outputTokens: 1_500 };
  assert.ok(Math.abs(completionUsd('deepseek-v4-pro', usage, peak) - 0.01914) < 1e-9);
  assert.ok(Math.abs(completionUsd('deepseek-v4-pro', usage, offPeak) - 0.00957) < 1e-9);
  const reserved = reservationUsd({ model: 'deepseek-v4-pro', promptChars: 30_000, maxOutputTokens: 5500, completions: 3, toolCalls: 4 });
  assert.ok(reserved > 3 * completionUsd('deepseek-v4-pro', usage, peak));
  const digest = requestFingerprint({ message: 'Confidential pricing plan' });
  assert.ok(!digest.includes('Confidential'));
  assert.equal(digest, requestFingerprint({ message: 'Confidential pricing plan' }));
});

test('request bodies stop at the byte limit', async () => {
  const small = new Request('https://cookin.test', { method: 'POST', body: '{"ok":true}' });
  assert.equal(await readBoundedText(small, 100), '{"ok":true}');
  const declared = new Request('https://cookin.test', { method: 'POST', body: 'x', headers: { 'content-length': '5000' } });
  await assert.rejects(readBoundedText(declared, 100), /size limit/);
  const stream = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(64)); } });
  const endless = new Request('https://cookin.test', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
  await assert.rejects(readBoundedText(endless, 1000), /size limit/);
});
