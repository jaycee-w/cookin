-- Phase 5: managed model access.
--
-- workspace_ai_access: per-workspace AI settings.
--   status is operator-owned: 'default' follows COOKIN_MANAGED_AI_POLICY,
--   'enabled' approves the workspace under the 'approved' policy, 'suspended'
--   blocks AI. credential_mode is chosen by a workspace admin (managed or BYOK).
--   No row behaves like status 'default' with managed credentials.
-- model_requests: one row per logical AI turn. Stores identifiers, status and
--   usage receipts only; prompts, replies and source text are never stored.

CREATE TABLE workspace_ai_access (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'default' CHECK (status IN ('default', 'enabled', 'suspended')),
  credential_mode text NOT NULL DEFAULT 'managed' CHECK (credential_mode IN ('managed', 'own_key')),
  daily_turn_limit integer CHECK (daily_turn_limit IS NULL OR daily_turn_limit >= 0),
  note text NOT NULL DEFAULT '',
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE model_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id text NOT NULL,
  client_request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('chat', 'source-triage')),
  billing text NOT NULL CHECK (billing IN ('cookin', 'workspace')),
  mode text,
  model text NOT NULL,
  prompt_version text NOT NULL,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed', 'cancelled', 'usage_unknown')),
  reserved_micro_usd bigint NOT NULL CHECK (reserved_micro_usd >= 0),
  cost_micro_usd bigint CHECK (cost_micro_usd IS NULL OR cost_micro_usd >= 0),
  input_tokens integer NOT NULL DEFAULT 0,
  cached_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  provider_calls integer NOT NULL DEFAULT 0,
  error_code text,
  lease_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (workspace_id, actor_id, client_request_id)
);

CREATE INDEX model_requests_by_day ON model_requests (created_at);
CREATE INDEX model_requests_by_workspace ON model_requests (workspace_id, created_at DESC);
CREATE INDEX model_requests_by_actor ON model_requests (actor_id, created_at DESC);
CREATE INDEX model_requests_running ON model_requests (lease_until) WHERE status = 'running';
