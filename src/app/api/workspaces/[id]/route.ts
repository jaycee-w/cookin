import { ZodError } from 'zod';
import { id } from '@/shared/decision-schema';
import { CookinError, getWorkspace, workspaceIdentity, verifyOrigin } from '@/backend/workspaces/workspace-access';
import { workspaceAction } from '@/backend/workspaces/workspace-actions';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    verifyOrigin(request);
    const workspaceId = id.parse((await context.params).id);
    const user = await workspaceIdentity(workspaceId, request.headers);
    if (!user) throw new CookinError('Sign in to continue.', 401);
    const workspace = await getWorkspace(workspaceId, user);
    if (!workspace) throw new CookinError('Workspace not found.', 404);
    const body = await request.text();
    if (Buffer.byteLength(body) > 240000) throw new CookinError('This request exceeds the size limit.', 413);
    return Response.json(await workspaceAction(workspace, user, JSON.parse(body)) ?? { ok: true }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      return Response.json({ message: [issue.path.join('.'), issue.message].filter(Boolean).join(' · ') }, { status: 400 });
    }
    if (error instanceof CookinError) return Response.json({ message: error.message }, { status: error.status });
    const message = error instanceof Error && !(error instanceof SyntaxError) && !('code' in error) ? error.message.slice(0, 230) : 'Could not complete this request.';
    return Response.json({ message }, { status: 400 });
  }
}
