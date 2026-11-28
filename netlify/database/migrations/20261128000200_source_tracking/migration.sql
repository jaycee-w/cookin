-- Phase 4: company context and decision-linked source tracking. Additive only.

-- The team's own brief and standing instructions, given to chat as user-provided context.
CREATE TABLE workspace_context (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  company_brief text NOT NULL DEFAULT '' CHECK (char_length(company_brief) <= 2000),
  instructions text NOT NULL DEFAULT '' CHECK (char_length(instructions) <= 2000),
  updated_by text REFERENCES "user"(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Hosts a workspace admin admitted for monitoring. Public-address pinning,
-- redirect checks and size limits still apply to every fetch.
CREATE TABLE workspace_source_hosts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  host text NOT NULL CHECK (host ~ '^[a-z0-9.-]+$'),
  admitted_by text REFERENCES "user"(id) ON DELETE SET NULL,
  admitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, host)
);

-- Reusable groups of sources: a collection, or a one-off event bundle (agenda, recaps, session playlist).
CREATE TABLE source_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  kind text NOT NULL DEFAULT 'collection' CHECK (kind IN ('collection', 'event')),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 600),
  starts_on date,
  ends_on date,
  created_by text REFERENCES "user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX source_sets_by_workspace ON source_sets (workspace_id, name);

CREATE TABLE source_set_watches (
  set_id uuid NOT NULL REFERENCES source_sets(id) ON DELETE CASCADE,
  watch_id uuid NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
  PRIMARY KEY (set_id, watch_id)
);
CREATE INDEX source_set_watches_by_watch ON source_set_watches (watch_id);

CREATE TABLE source_set_decisions (
  set_id uuid NOT NULL REFERENCES source_sets(id) ON DELETE CASCADE,
  decision_id uuid NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
  PRIMARY KEY (set_id, decision_id)
);
CREATE INDEX source_set_decisions_by_decision ON source_set_decisions (decision_id);

-- Every decision a source reports to: direct follows plus follows through a set.
CREATE VIEW effective_watch_targets AS
  SELECT watch_id, decision_id FROM watch_targets
  UNION
  SELECT sw.watch_id, sd.decision_id
  FROM source_set_watches sw JOIN source_set_decisions sd ON sd.set_id = sw.set_id;

-- Source health and coverage. last_checked_at = last attempt; last_success_at =
-- last successful retrieval; latest_item_at = newest publication date seen.
-- coverage = the deepest text the last successful refresh captured.
ALTER TABLE watches
  ADD COLUMN format text NOT NULL DEFAULT 'news'
    CHECK (format IN ('news', 'podcast', 'video', 'event', 'social', 'data')),
  ADD COLUMN analysis_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN failure_count integer NOT NULL DEFAULT 0,
  ADD COLUMN last_checked_at timestamptz,
  ADD COLUMN latest_item_at timestamptz,
  ADD COLUMN item_count integer NOT NULL DEFAULT 0,
  ADD COLUMN new_item_count integer NOT NULL DEFAULT 0,
  ADD COLUMN coverage text
    CHECK (coverage IN ('full_text', 'transcript', 'show_notes', 'description', 'headline'));

UPDATE watches SET format = CASE kind
  WHEN 'youtube' THEN 'video' WHEN 'bluesky' THEN 'social'
  WHEN 'json' THEN 'data' WHEN 'postgres' THEN 'data' ELSE 'news' END;

-- Why an update matched, an optional AI note, and the saved run it led to.
ALTER TABLE decision_signals
  ADD COLUMN match_terms text[] NOT NULL DEFAULT '{}',
  ADD COLUMN triage jsonb,
  ADD COLUMN resulting_run_id uuid REFERENCES runs(id) ON DELETE SET NULL;
ALTER TABLE decision_signals DROP CONSTRAINT decision_signals_status_check;
ALTER TABLE decision_signals ADD CONSTRAINT decision_signals_status_check
  CHECK (status IN ('new', 'reviewed', 'attached', 'dismissed'));

CREATE INDEX evidence_versions_by_watch ON evidence_versions (watch_id) WHERE watch_id IS NOT NULL;
CREATE INDEX decision_signals_by_evidence ON decision_signals (evidence_id);
CREATE INDEX decision_signals_by_run ON decision_signals (resulting_run_id) WHERE resulting_run_id IS NOT NULL;
CREATE INDEX watch_targets_by_decision ON watch_targets (decision_id);
