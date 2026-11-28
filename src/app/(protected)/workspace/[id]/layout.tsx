import { WorkspaceNav } from '@/frontend/workspaces/workspace-nav';
import { pageWorkspace } from '@/backend/workspaces/page-access';

export const dynamic = 'force-dynamic';

export default async function Layout({ params, children }: { params: Promise<{ id: string }>; children: React.ReactNode }) {
  const { workspace } = await pageWorkspace((await params).id);
  return <div className="workspace-shell">
    <WorkspaceNav id={workspace.id} name={workspace.name} demo={workspace.demo} />
    <main className="workspace-content">{children}</main>
  </div>;
}
