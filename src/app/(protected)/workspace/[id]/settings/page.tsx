import { connectionList } from '@/backend/integrations/provider-connections';
import { rows } from '@/backend/infrastructure/postgres';
import { getPreset } from '@/backend/decisions/decision-records';
import { aiStatus, workspaceAiAccess } from '@/backend/models/model-access';
import { pageWorkspace } from '@/backend/workspaces/page-access';
import { WorkspaceSettings } from '@/frontend/workspaces/workspace-settings';

export const metadata = { title: 'Workspace settings' };

export default async function SettingsPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ connected?: string }>;
}) {
  const { workspace, user } = await pageWorkspace((await params).id);
  const [connections, members, preset, status, access] = await Promise.all([
    connectionList(workspace.id, user.id),
    rows<{ email: string; role: string }>('SELECT email,role FROM workspace_members WHERE workspace_id=$1 ORDER BY role,email', [workspace.id]),
    getPreset(workspace.id),
    workspace.demo ? null : aiStatus(workspace, user.id),
    workspace.demo ? null : workspaceAiAccess(workspace.id),
  ]);
  return <>
    <div className="page-intro"><p className="eyebrow">{workspace.name}</p><h1>Workspace settings</h1>
      <p>{workspace.demo ? 'Customize the charts used in this sample workspace.' : 'Manage AI, access, connected services and your default charts.'}</p></div>
    {(await searchParams).connected && <p className="notice">Integration connected.</p>}
    <WorkspaceSettings workspace={workspace} connections={connections} members={members} preset={preset} userId={user.id}
      aiStatus={status} credentialMode={access?.credential_mode ?? 'managed'} />
  </>;
}
