/**
 * Durable AI admission and usage ledger (table `model_requests`).
 *
 * Every logical AI turn is admitted here before any provider call:
 *   1. one global advisory lock serializes admission, so concurrent requests on
 *      any web instance cannot spend the same allowance twice;
 *   2. expired "running" leases become `usage_unknown` (their reservation is kept);
 *   3. duplicate request IDs, concurrency, burst and daily caps are checked;
 *   4. a `running` row with a conservative cost reservation is inserted.
 * After the turn, `settleRequest` replaces the reservation with actual usage, or
 * keeps the reservation when usage could not be read.
 */
import { createHash, createHmac } from 'node:crypto';
import { rows, transaction } from '../infrastructure/postgres';
import { AiError } from './ai-errors';
import { microUsd, type TokenUsage } from './model-tariff';

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
export type RunInTransaction = <T>(fn: (db: Db) => Promise<T>) => Promise<T>;
const inTransaction: RunInTransaction = fn => transaction(client => fn(client as unknown as Db));

const ADMISSION_LOCK = 177002; // demo-sessions.ts uses 177001.

export type Billing = 'cookin' | 'workspace';
export type Purpose = 'chat' | 'source-triage';

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

/** Operator ceilings. They protect Cookin's account; they are not customer pricing. */
export function aiLimits() {
  return {
    userDailyTurns: positiveInt(process.env.COOKIN_AI_USER_DAILY_TURNS, 40),
    workspaceDailyTurns: positiveInt(process.env.COOKIN_AI_WORKSPACE_DAILY_TURNS, 150),
    globalDailyMicroUsd: microUsd(Number(process.env.COOKIN_AI_GLOBAL_DAILY_USD) || 5),
    triageDailyCalls: positiveInt(process.env.COOKIN_SOURCE_TRIAGE_DAILY, 60),
    userPerMinute: 5,
    workspacePerMinute: 15,
  };
}

/** Start of the current UTC day; daily allowances reset at this boundary. */
export function utcDayStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
export const nextUtcDay = (now = new Date()) => new Date(utcDayStart(now).getTime() + 86_400_000);

/** Keyed digest of the request inputs. The ledger never stores the inputs themselves. */
export function requestFingerprint(value: unknown) {
  const secret = process.env.COOKIN_ENCRYPTION_KEY || process.env.BETTER_AUTH_SECRET || 'cookin-local-fingerprint';
  const key = createHash('sha256').update('cookin-request-fingerprint\n' + secret).digest();
  return createHmac('sha256', key).update(JSON.stringify(value)).digest('base64url');
}

export type AdmitInput = {
  workspaceId: string;
  actorId: string;
  clientRequestId: string;
  fingerprint: string;
  purpose: Purpose;
  billing: Billing;
  mode: string | null;
  model: string;
  promptVersion: string;
  reservedMicroUsd: number;
  leaseSeconds: number;
  workspaceDailyLimit?: number | null;
};

const count = (value: unknown) => Number(value ?? 0);

export async function admitRequest(input: AdmitInput, run: RunInTransaction = inTransaction): Promise<string> {
  return run(async db => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [ADMISSION_LOCK]);
    await db.query(
      "UPDATE model_requests SET status='usage_unknown', cost_micro_usd=reserved_micro_usd, finished_at=now() " +
      "WHERE status='running' AND lease_until < now()",
    );

    const existing = (await db.query(
      'SELECT status, fingerprint FROM model_requests WHERE workspace_id=$1 AND actor_id=$2 AND client_request_id=$3',
      [input.workspaceId, input.actorId, input.clientRequestId],
    )).rows[0];
    if (existing) {
      if (existing.fingerprint === input.fingerprint && existing.status === 'running') {
        throw new AiError('AI_REQUEST_IN_PROGRESS', 'This response is already running. Wait for it to finish or stop it first.', 'wait');
      }
      throw new AiError('AI_REQUEST_CONFLICT', 'This message was already sent. Send it again to start a new response.', 'start_new_request');
    }

    const limits = aiLimits();
    const dayStart = utcDayStart();
    const usage = (await db.query(
      `SELECT
         count(*) FILTER (WHERE actor_id=$2 AND status='running') AS actor_running,
         count(*) FILTER (WHERE workspace_id=$1 AND status='running' AND purpose='chat') AS workspace_running,
         count(*) FILTER (WHERE actor_id=$2 AND created_at > now() - interval '1 minute') AS actor_minute,
         count(*) FILTER (WHERE workspace_id=$1 AND purpose='chat' AND created_at > now() - interval '1 minute') AS workspace_minute,
         count(*) FILTER (WHERE actor_id=$2 AND billing='cookin' AND purpose=$4 AND created_at >= $3) AS actor_today,
         count(*) FILTER (WHERE workspace_id=$1 AND billing='cookin' AND purpose=$4 AND created_at >= $3) AS workspace_today,
         count(*) FILTER (WHERE billing='cookin' AND purpose=$4 AND created_at >= $3) AS purpose_today,
         coalesce(sum(coalesce(cost_micro_usd, reserved_micro_usd)) FILTER (WHERE billing='cookin' AND created_at >= $3), 0) AS global_spend
       FROM model_requests
       WHERE created_at >= least($3::timestamptz, now() - interval '1 minute') OR status='running'`,
      [input.workspaceId, input.actorId, dayStart, input.purpose],
    )).rows[0];

    const tomorrow = nextUtcDay().toISOString();
    const inAMinute = new Date(Date.now() + 60_000).toISOString();
    if (count(usage.actor_running) > 0 || (input.purpose === 'chat' && count(usage.workspace_running) > 0)) {
      throw new AiError('AI_REQUEST_IN_PROGRESS', 'A response is already running. Wait for it to finish or stop it first.', 'wait');
    }
    if (count(usage.actor_minute) >= limits.userPerMinute || count(usage.workspace_minute) >= limits.workspacePerMinute) {
      throw new AiError('AI_RATE_LIMITED', 'Too many requests in a short time. Try again in a minute.', 'retry_after', inAMinute);
    }
    if (input.billing === 'cookin') {
      const workspaceLimit = input.workspaceDailyLimit ?? limits.workspaceDailyTurns;
      const exhausted = input.purpose === 'chat'
        ? count(usage.actor_today) >= limits.userDailyTurns || count(usage.workspace_today) >= workspaceLimit
        : count(usage.purpose_today) >= limits.triageDailyCalls;
      if (exhausted || count(usage.global_spend) + input.reservedMicroUsd > limits.globalDailyMicroUsd) {
        throw new AiError('AI_ALLOWANCE_EXHAUSTED',
          'You’ve reached today’s AI allowance. Your draft is kept in this tab.', 'retry_after', tomorrow);
      }
    }

    const inserted = (await db.query(
      `INSERT INTO model_requests (workspace_id, actor_id, client_request_id, fingerprint, purpose, billing,
         mode, model, prompt_version, reserved_micro_usd, lease_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + make_interval(secs => $11))
       RETURNING id`,
      [input.workspaceId, input.actorId, input.clientRequestId, input.fingerprint, input.purpose, input.billing,
        input.mode, input.model, input.promptVersion, input.reservedMicroUsd, input.leaseSeconds],
    )).rows[0];
    return String(inserted.id);
  });
}

export type Settlement = {
  status: 'completed' | 'failed' | 'cancelled' | 'usage_unknown';
  usage: TokenUsage;
  providerCalls: number;
  /** Known cost in USD, or null when at least one provider call's usage is unknown. */
  costUsd: number | null;
  model?: string;
  errorCode?: string;
};

export async function settleRequest(id: string, settlement: Settlement, query: typeof rows = rows) {
  await query(
    `UPDATE model_requests SET
       status=$2,
       cost_micro_usd=CASE WHEN $3::bigint IS NULL THEN reserved_micro_usd ELSE $3::bigint END,
       input_tokens=$4, cached_tokens=$5, output_tokens=$6, provider_calls=$7,
       model=coalesce($8, model), error_code=$9, finished_at=now()
     WHERE id=$1 AND status IN ('running', 'usage_unknown')`,
    [id, settlement.costUsd === null ? 'usage_unknown' : settlement.status,
      settlement.costUsd === null ? null : microUsd(settlement.costUsd),
      settlement.usage.inputTokens, settlement.usage.cachedTokens, settlement.usage.outputTokens,
      settlement.providerCalls, settlement.model ?? null, settlement.errorCode ?? null],
  );
}

/** Today's usage for the AI status endpoint and Settings. */
export async function usageToday(workspaceId: string, actorId: string, query: typeof rows = rows) {
  const [row] = await query<{ actor_turns: string; workspace_turns: string; global_spend: string }>(
    `SELECT
       count(*) FILTER (WHERE actor_id=$2 AND purpose='chat') AS actor_turns,
       count(*) FILTER (WHERE workspace_id=$1 AND purpose='chat') AS workspace_turns,
       coalesce(sum(coalesce(cost_micro_usd, reserved_micro_usd)), 0) AS global_spend
     FROM model_requests WHERE billing='cookin' AND created_at >= $3`,
    [workspaceId, actorId, utcDayStart()],
  );
  return { actorTurns: count(row?.actor_turns), workspaceTurns: count(row?.workspace_turns), globalMicroUsd: count(row?.global_spend) };
}
