ALTER TABLE runs ADD COLUMN preview_request_hash text;
CREATE UNIQUE INDEX runs_preview_request ON runs (workspace_id, author_id, request_id)
  WHERE preview_request_hash IS NOT NULL;
