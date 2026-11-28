import { modelCatalog } from '../../shared/model-catalog';
import { first } from '../infrastructure/postgres';
import { connectionSecret, type Connection } from '../integrations/provider-connections';
import type { Workspace } from '../workspaces/workspace-access';
import { modelEnvironmentKey, privateModelEnabled } from './model-assessment';

export async function approvedModel(workspace: Pick<Workspace, 'id' | 'model_provider' | 'model_name' | 'private_model_approved'>) {
  const provider = workspace.model_provider;
  if (!provider || provider === 'mistral' || workspace.model_name !== modelCatalog[provider].id) return null;
  const connection = await first<Connection>('SELECT * FROM connections WHERE workspace_id=$1 AND provider=$2 AND owner_id IS NULL', [workspace.id, provider]);
  const key = connection ? connectionSecret(connection).token
    : process.env.COOKIN_LOCAL_DEV === '1' ? modelEnvironmentKey(provider) : undefined;
  return key ? { provider, model: workspace.model_name, key, privateAllowed: workspace.private_model_approved && provider === 'groq' && privateModelEnabled(workspace.model_name) } : null;
}
