import { redirect } from 'next/navigation';
import { identity } from '@/backend/workspaces/workspace-access';
import { createWorkspace } from '@/backend/workspaces/workspace-actions';

export function WorkspaceCreate() {
  async function submit(form: FormData) {
    'use server';
    const user = await identity();
    if (!user) redirect('/sign-in');
    const created = await createWorkspace(user, { name: form.get('name'), sample: form.get('sample') === 'on' }).catch(() => null);
    if (!created) redirect('/workspace?create=failed');
    redirect('/workspace/' + created.id);
  }
  return <form className="panel stack" action={submit}>
    <h2>Create a workspace</h2>
    <label>Workspace name<input required name="name" minLength={2} maxLength={80} placeholder="Product strategy" /></label>
    <label className="checkbox"><input type="checkbox" name="sample" /> Start with fictional sample evidence</label>
    <div><button className="button primary">Create workspace</button></div>
  </form>;
}
