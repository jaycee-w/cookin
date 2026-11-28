-- Better Auth uses its default PostgreSQL field names.
CREATE TABLE "user" (
  id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false, image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE session (
  id text PRIMARY KEY, "expiresAt" timestamptz NOT NULL, token text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL,
  "ipAddress" text, "userAgent" text, "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
);
CREATE INDEX cookin_session_by_user ON session ("userId");
CREATE TABLE account (
  id text PRIMARY KEY, "accountId" text NOT NULL, "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  "accessToken" text, "refreshToken" text, "idToken" text,
  "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, scope text, password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL,
  UNIQUE ("providerId", "accountId")
);
CREATE INDEX account_user ON account ("userId");
CREATE TABLE verification (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL,
  "expiresAt" timestamptz NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_identifier ON verification (identifier);

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  owner_id text NOT NULL REFERENCES "user"(id), created_at timestamptz NOT NULL DEFAULT now(),
  model_provider text CHECK (model_provider IN ('deepseek', 'mistral')),
  model_name text, private_model_approved boolean NOT NULL DEFAULT false,
  datawrapper_approved boolean NOT NULL DEFAULT false
);
CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  email text NOT NULL, role text NOT NULL CHECK (role IN ('admin', 'editor')),
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (workspace_id, email)
);
CREATE INDEX workspace_members_email ON workspace_members (email);
CREATE TABLE connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('slack','linear','notion','deepseek','mistral','datawrapper','youtube','json','postgres')),
  owner_id text REFERENCES "user"(id), external_id text, label text NOT NULL,
  secret_ciphertext text NOT NULL, configuration jsonb NOT NULL DEFAULT '{}',
  expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX connections_identity ON connections (workspace_id, provider, coalesce(owner_id, ''), coalesce(external_id, ''));
CREATE UNIQUE INDEX connections_slack_installation ON connections (external_id) WHERE provider = 'slack';
CREATE TABLE pending_actions (
  token_hash text PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id text REFERENCES "user"(id), kind text NOT NULL, payload jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX pending_actions_expires ON pending_actions (expires_at);
CREATE TABLE decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES "user"(id), draft jsonb NOT NULL,
  based_on_id uuid REFERENCES decisions(id) ON DELETE SET NULL,
  committed_run_id uuid, committed_option_id uuid, rationale text, committed_at timestamptz,
  review_on date, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX decisions_by_workspace ON decisions (workspace_id, updated_at DESC);
CREATE TABLE watches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  connection_id uuid REFERENCES connections ON DELETE SET NULL,
  title text NOT NULL, kind text NOT NULL CHECK (kind IN ('feed','publisher','bluesky','youtube','json','postgres')),
  locator text NOT NULL, topics text[] NOT NULL DEFAULT '{}', cadence text NOT NULL CHECK (cadence IN ('daily','weekly')),
  next_refresh_at timestamptz NOT NULL DEFAULT now(), last_success_at timestamptz,
  status text NOT NULL DEFAULT 'ready', last_error text, cursor jsonb,
  lease_id uuid, lease_until timestamptz, active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX watches_due ON watches (next_refresh_at) WHERE active;
CREATE TABLE watch_targets (
  watch_id uuid NOT NULL REFERENCES watches ON DELETE CASCADE,
  decision_id uuid NOT NULL REFERENCES decisions ON DELETE CASCADE,
  PRIMARY KEY (watch_id, decision_id)
);
CREATE TABLE evidence_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  watch_id uuid REFERENCES watches ON DELETE SET NULL,
  source_key text NOT NULL, content_hash text NOT NULL, item jsonb NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz,
  UNIQUE (workspace_id, source_key, content_hash)
);
CREATE INDEX evidence_workspace_recent ON evidence_versions (workspace_id, imported_at DESC);
CREATE TABLE decision_signals (
  decision_id uuid NOT NULL REFERENCES decisions ON DELETE CASCADE,
  evidence_id uuid NOT NULL REFERENCES evidence_versions ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewed','attached')),
  created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
  PRIMARY KEY (decision_id, evidence_id)
);
CREATE TABLE runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  decision_id uuid NOT NULL REFERENCES decisions ON DELETE CASCADE, author_id text NOT NULL REFERENCES "user"(id),
  request_id uuid NOT NULL, input jsonb NOT NULL, evidence jsonb NOT NULL,
  prior_run_id uuid REFERENCES runs(id), assessment jsonb, provider text, model text, prompt_version text, usage jsonb,
  engine_version text NOT NULL, seed bigint NOT NULL, result jsonb,
  status text NOT NULL CHECK (status IN ('queued','estimating','review','complete','failed')),
  error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decision_id, request_id)
);
CREATE INDEX runs_decision_recent ON runs (decision_id, created_at DESC);
ALTER TABLE decisions ADD FOREIGN KEY (committed_run_id) REFERENCES runs(id) ON DELETE SET NULL;
CREATE TABLE outcomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid NOT NULL REFERENCES runs ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  decision_id uuid NOT NULL REFERENCES decisions ON DELETE CASCADE, option_id uuid NOT NULL,
  author_id text NOT NULL REFERENCES "user"(id), request_id uuid NOT NULL,
  observed_value double precision NOT NULL, observed_on date NOT NULL, horizon_on date NOT NULL,
  evidence_id uuid NOT NULL REFERENCES evidence_versions(id), notes text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (decision_id, request_id)
);
CREATE TABLE report_access (
  run_id uuid NOT NULL REFERENCES runs ON DELETE CASCADE, email text NOT NULL,
  granted_by text NOT NULL REFERENCES "user"(id), created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  PRIMARY KEY (run_id, email)
);
CREATE TABLE deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES runs ON DELETE CASCADE, author_id text NOT NULL REFERENCES "user"(id),
  provider text NOT NULL, destination text NOT NULL, request_id uuid NOT NULL, status text NOT NULL,
  receipt jsonb, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (workspace_id, request_id)
);
CREATE TABLE chart_presets (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces ON DELETE CASCADE,
  preset jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
