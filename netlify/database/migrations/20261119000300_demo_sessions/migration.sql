INSERT INTO "user" (id, name, email, "emailVerified")
VALUES ('cookin-demo', 'Demo PM', 'demo@cookin.invalid', false);

CREATE TABLE demo_sessions (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  writes_remaining integer NOT NULL DEFAULT 100 CHECK (writes_remaining >= 0)
);
CREATE INDEX demo_sessions_expiry ON demo_sessions (expires_at);

ALTER TABLE watches DROP CONSTRAINT watches_kind_check;
ALTER TABLE watches ADD CONSTRAINT watches_kind_check
  CHECK (kind IN ('feed','publisher','bluesky','youtube','json','postgres','sample'));
