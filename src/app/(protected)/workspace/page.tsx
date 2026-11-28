import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PublicNavigation } from '@/frontend/common/brand';
import { ArrowRight } from '@/frontend/common/icons';
import { identity } from '@/backend/workspaces/workspace-access';
import { rows } from '@/backend/infrastructure/postgres';
import { WorkspaceCreate } from '@/frontend/workspaces/workspace-create';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Workspaces' };

export default async function Workspaces({ searchParams }: { searchParams: Promise<{ connect?: string; create?: string }> }) {
  const user = await identity();
  if (!user) redirect('/sign-in');
  const query = await searchParams;
  const state = query.connect;
  const list = await rows<{ id: string; name: string; role: string }>(
    'SELECT w.id,w.name,m.role FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.email=$1 ORDER BY w.name',
    [user.email],
  );
  return <><PublicNavigation /><main className="site-width standalone-page">
    <div className="page-intro"><p className="eyebrow">Signed in as {user.email}</p><h1>Workspaces</h1></div>
    {query.create && <p className="error" role="alert">Could not create the workspace. Enter a name from 2 to 80 characters and try again.</p>}
    {state && <p className="warning">The integration was {state === 'cancelled' ? 'cancelled' : 'not connected'}. Open workspace settings to try again.</p>}
    <div className="content-grid">
      <section className="panel stack"><h2>Your workspaces</h2>
        {list.length ? <ul className="decision-rows">{list.map(item => <li key={item.id}>
          <Link className="decision-row" href={'/workspace/' + item.id}><span><strong>{item.name}</strong><small>{item.role === 'admin' ? 'Admin' : 'Editor'}</small></span>
            <ArrowRight className="row-arrow" /></Link></li>)}</ul>
          : <p className="empty">Create a workspace or have a teammate invite {user.email}.</p>}
      </section>
      <WorkspaceCreate />
    </div>
  </main></>;
}
