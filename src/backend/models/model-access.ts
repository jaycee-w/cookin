/**
 * Which model account serves a workspace's AI request.
 *
 * Resolution order:
 *   1. Demo workspaces never use a model.
 *   2. A suspended workspace (`workspace_ai_access.status`) gets no AI.
 *   3. `credential_mode = 'own_key'` uses the workspace's own connection (BYOK).
 *   4. Otherwise Cookin's managed DeepSeek account, when the environment policy
 *      allows it and the server holds `COOKIN_MANAGED_DEEPSEEK_API_KEY`.
 *   5. Otherwise a legacy workspace connection, if one exists.
 * A request keeps the account it was admitted with; it never falls back to
 * another account mid-turn.
 */
import { modelCatalog, type ModelProvider } from '../../shared/model-catalog';
import { first } from '../infrastructure/postgres';
import type { Workspace } from '../workspaces/workspace-access';
import { approvedModel } from '../decisions/model-connection';
import { aiLimits, nextUtcDay, usageToday, type Billing } from './usage-ledger';

/** `open`: every signed-in team workspace; `approved`: only rows with status 'enabled'; `off`: kill switch. */
export type ManagedPolicy = 'open' | 'approved' | 'off';

const localDev = () => process.env.COOKIN_LOCAL_DEV === '1' && process.env.NODE_ENV !== 'production';

export function managedPolicy(): ManagedPolicy {
  const value = process.env.COOKIN_MANAGED_AI_POLICY;
  if (value === 'open' || value === 'approved' || value === 'off') return value;
  return localDev() ? 'open' : 'off';
}

function managedKey() {
  return process.env.COOKIN_MANAGED_DEEPSEEK_API_KEY || (localDev() ? process.env.DEEPSEEK_API_KEY : undefined);
}

export type WorkspaceAiAccess = {
  /** Operator-owned: 'default' follows the policy; 'enabled' approves; 'suspended' blocks. */
  status: 'default' | 'enabled' | 'suspended';
  credential_mode: 'managed' | 'own_key';
  daily_turn_limit: number | null;
};

export type ModelAccess = {
  billing: Billing;
  provider: ModelProvider;
  /** Catalog model used for Thinking; Instant uses the provider's fast route. */
  model: string;
  key: string;
  privateAllowed: boolean;
};

export type AccessReason = 'ready' | 'demo' | 'suspended' | 'not_enabled' | 'own_key_missing' | 'unconfigured';

type WorkspaceForAccess = Pick<Workspace, 'id' | 'demo' | 'model_provider' | 'model_name' | 'private_model_approved'>;

export async function workspaceAiAccess(workspaceId: string): Promise<WorkspaceAiAccess | null> {
  return (await first<WorkspaceAiAccess>(
    'SELECT status, credential_mode, daily_turn_limit FROM workspace_ai_access WHERE workspace_id=$1', [workspaceId],
  )) ?? null;
}

/** Data loaders, injectable for tests. */
const defaultDeps = { settings: workspaceAiAccess, ownModel: approvedModel, usage: usageToday };
export type AccessDeps = typeof defaultDeps;

export async function resolveModelAccess(workspace: WorkspaceForAccess, deps: Partial<AccessDeps> = {}): Promise<{
  access: ModelAccess | null; reason: AccessReason; settings: WorkspaceAiAccess | null;
}> {
  const { settings: loadSettings, ownModel } = { ...defaultDeps, ...deps };
  if (workspace.demo) return { access: null, reason: 'demo', settings: null };
  const settings = await loadSettings(workspace.id);
  if (settings?.status === 'suspended') return { access: null, reason: 'suspended', settings };

  if (settings?.credential_mode === 'own_key') {
    const own = await ownModel(workspace);
    return own
      ? { access: { billing: 'workspace', ...own }, reason: 'ready', settings }
      : { access: null, reason: 'own_key_missing', settings };
  }

  const policy = managedPolicy();
  const allowed = policy === 'open' || (policy === 'approved' && settings?.status === 'enabled');
  const key = managedKey();
  if (allowed && key) {
    return {
      access: { billing: 'cookin', provider: 'deepseek', model: modelCatalog.deepseek.id, key, privateAllowed: false },
      reason: 'ready', settings,
    };
  }

  const legacy = await ownModel(workspace);
  if (legacy) return { access: { billing: 'workspace', ...legacy }, reason: 'ready', settings };
  return { access: null, reason: allowed ? 'unconfigured' : 'not_enabled', settings };
}

export type AiStatus = {
  available: boolean;
  source: 'cookin' | 'workspace' | 'none';
  reason: AccessReason;
  /** Only for Cookin-provided AI: today's remaining replies for this user. */
  remaining: number | null;
  limit: number | null;
  resetsAt: string | null;
};

/** Safe, non-secret summary for the status endpoint and Settings. */
export async function aiStatus(workspace: WorkspaceForAccess, actorId: string, deps: Partial<AccessDeps> = {}): Promise<AiStatus> {
  const { access, reason, settings } = await resolveModelAccess(workspace, deps);
  if (!access) return { available: false, source: 'none', reason, remaining: null, limit: null, resetsAt: null };
  if (access.billing === 'workspace') {
    return { available: true, source: 'workspace', reason, remaining: null, limit: null, resetsAt: null };
  }
  const limits = aiLimits();
  const usage = await (deps.usage ?? usageToday)(workspace.id, actorId);
  const workspaceLimit = settings?.daily_turn_limit ?? limits.workspaceDailyTurns;
  const remaining = Math.max(0, Math.min(limits.userDailyTurns - usage.actorTurns, workspaceLimit - usage.workspaceTurns));
  const budgetLeft = usage.globalMicroUsd < limits.globalDailyMicroUsd;
  return {
    available: remaining > 0 && budgetLeft,
    source: 'cookin',
    reason,
    remaining: budgetLeft ? remaining : 0,
    limit: limits.userDailyTurns,
    resetsAt: nextUtcDay().toISOString(),
  };
}
