-- Keep existing provider records readable while enabling Groq for new assessments.
ALTER TABLE workspaces DROP CONSTRAINT workspaces_model_provider_check;
ALTER TABLE workspaces ADD CONSTRAINT workspaces_model_provider_check
  CHECK (model_provider IN ('deepseek', 'mistral', 'groq'));

ALTER TABLE connections DROP CONSTRAINT connections_provider_check;
ALTER TABLE connections ADD CONSTRAINT connections_provider_check
  CHECK (provider IN ('slack','linear','notion','deepseek','mistral','groq','datawrapper','youtube','json','postgres'));
