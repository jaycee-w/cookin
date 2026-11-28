/**
 * Operator tool for Cookin-provided AI. Runs against DATABASE_URL.
 *
 *   npm run ops:ai -- usage [days]                      # turns, tokens and estimated spend per day
 *   npm run ops:ai -- list                              # workspaces with AI overrides
 *   npm run ops:ai -- enable|suspend|default <workspace-id> [note]
 *   npm run ops:ai -- limit <workspace-id> <turns|none> # per-workspace daily turn cap
 *
 * The global kill switch is the COOKIN_MANAGED_AI_POLICY=off environment variable.
 */
import { database, rows } from '../../src/backend/infrastructure/postgres';

const [command, target, value, ...rest] = process.argv.slice(2);
const uuid = /^[0-9a-f-]{36}$/i;

async function main() {
  switch (command) {
    case 'usage': {
      const days = Math.min(90, Math.max(1, Number(target) || 7));
      console.table(await rows(
        `SELECT date_trunc('day', created_at AT TIME ZONE 'UTC')::date AS day, billing, purpose,
                count(*) AS turns, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
                round(sum(coalesce(cost_micro_usd, reserved_micro_usd)) / 1e6, 4) AS est_usd,
                count(*) FILTER (WHERE status = 'usage_unknown') AS unknown_usage
         FROM model_requests WHERE created_at > now() - make_interval(days => $1)
         GROUP BY 1, 2, 3 ORDER BY 1 DESC, 2, 3`, [days]));
      return;
    }
    case 'list':
      console.table(await rows(
        `SELECT a.workspace_id, w.name, a.status, a.credential_mode, a.daily_turn_limit, a.note, a.updated_at
         FROM workspace_ai_access a JOIN workspaces w ON w.id = a.workspace_id ORDER BY a.updated_at DESC`));
      return;
    case 'enable':
    case 'suspend':
    case 'default': {
      if (!uuid.test(target ?? '')) throw new Error('Pass a workspace ID.');
      const status = command === 'enable' ? 'enabled' : command === 'suspend' ? 'suspended' : 'default';
      await rows(
        `INSERT INTO workspace_ai_access (workspace_id, status, note, updated_by) VALUES ($1, $2, $3, 'operator')
         ON CONFLICT (workspace_id) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
           updated_by = 'operator', updated_at = now()`,
        [target, status, [value, ...rest].filter(Boolean).join(' ')]);
      console.log(`Workspace ${target}: AI status set to ${status}.`);
      return;
    }
    case 'limit': {
      if (!uuid.test(target ?? '')) throw new Error('Pass a workspace ID.');
      const limit = value === 'none' ? null : Number(value);
      if (limit !== null && !(Number.isInteger(limit) && limit >= 0)) throw new Error('Pass a whole number of turns or "none".');
      await rows(
        `INSERT INTO workspace_ai_access (workspace_id, daily_turn_limit, updated_by) VALUES ($1, $2, 'operator')
         ON CONFLICT (workspace_id) DO UPDATE SET daily_turn_limit = EXCLUDED.daily_turn_limit,
           updated_by = 'operator', updated_at = now()`, [target, limit]);
      console.log(`Workspace ${target}: daily turn limit ${limit ?? 'uses the default'}.`);
      return;
    }
    default:
      console.log('Commands: usage [days] | list | enable|suspend|default <workspace-id> [note] | limit <workspace-id> <turns|none>');
  }
}

try {
  await main();
} finally {
  await database().end();
}
