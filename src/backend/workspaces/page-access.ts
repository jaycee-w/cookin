import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import { id } from '../../shared/decision-schema';
import { getWorkspace, workspaceIdentity } from './workspace-access';

export const pageWorkspace = cache(async (workspaceId: string) => {
  if (!id.safeParse(workspaceId).success) notFound();
  const user = await workspaceIdentity(workspaceId);
  if (!user) redirect('/sign-in?next=' + encodeURIComponent('/workspace/' + workspaceId));
  const workspace = await getWorkspace(workspaceId, user);
  if (!workspace) notFound();
  return { workspace, user };
});
