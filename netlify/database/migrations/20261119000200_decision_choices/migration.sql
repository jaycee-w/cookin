CREATE TABLE decision_choices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL REFERENCES decisions ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES runs ON DELETE CASCADE,
  option_id uuid NOT NULL,
  author_id text REFERENCES "user"(id) ON DELETE SET NULL,
  rationale text NOT NULL,
  review_on date NOT NULL,
  request_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decision_id, request_id)
);
CREATE INDEX decision_choices_history ON decision_choices (decision_id, recorded_at DESC);

INSERT INTO decision_choices (decision_id, run_id, option_id, rationale, review_on, request_id, recorded_at)
SELECT id, committed_run_id, committed_option_id, rationale, review_on, gen_random_uuid(), committed_at
FROM decisions
WHERE committed_run_id IS NOT NULL AND committed_option_id IS NOT NULL AND rationale IS NOT NULL
  AND review_on IS NOT NULL AND committed_at IS NOT NULL;
