import { connectionList } from '@/backend/integrations/provider-connections';
import { rows } from '@/backend/infrastructure/postgres';
import { getPreset } from '@/backend/decisions/decision-records';
import { pageWorkspace } from '@/backend/workspaces/page-access';
import { WorkspaceSettings } from '@/frontend/workspaces/workspace-settings';
import { simulateChatEnabled } from '@/backend/decisions/simulate-chat';

export const metadata = { title: 'Workspace settings' };

export default async function SettingsPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ connected?: string }>;
}) {
  const { workspace, user } = await pageWorkspace((await params).id);
  const [connections, members, preset] = await Promise.all([
    connectionList(workspace.id, user.id),
    rows<{ email: string; role: string }>('SELECT email,role FROM workspace_members WHERE workspace_id=$1 ORDER BY role,email', [workspace.id]),
    getPreset(workspace.id),
  ]);
  return <>
    <div className="page-intro"><p className="eyebrow">{workspace.name}</p><h1>Workspace settings</h1>
      <p>{workspace.demo ? 'Customize the charts used in this sample workspace.' : 'Manage access, connected sources, the model, and your default charts.'}</p></div>
    {(await searchParams).connected && <p className="notice">Integration connected.</p>}
    <WorkspaceSettings workspace={workspace} connections={connections} members={members} preset={preset} userId={user.id} chatEnabled={simulateChatEnabled(workspace)} />
  </>;
}
