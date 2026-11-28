import { ZodError } from 'zod';
import { createWorkspace } from '@/backend/workspaces/workspace-actions';
import { CookinError, identity, verifyOrigin } from '@/backend/workspaces/workspace-access';

export async function POST(request: Request) {
  try {
    verifyOrigin(request);
    const user = await identity(request.headers);
    if (!user) throw new CookinError('Sign in to create a workspace.', 401);
    return Response.json(await createWorkspace(user, await request.json()), { status: 201 });
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ message: error.issues[0].message }, { status: 400 });
    if (error instanceof CookinError) return Response.json({ message: error.message }, { status: error.status });
    return Response.json({ message: 'Could not create the workspace.' }, { status: 500 });
  }
}
