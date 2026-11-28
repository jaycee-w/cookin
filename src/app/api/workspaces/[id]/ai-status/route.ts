import { id } from '@/shared/decision-schema';
import { aiStatus } from '@/backend/models/model-access';
import { CookinError, getWorkspace, workspaceIdentity } from '@/backend/workspaces/workspace-access';

/**
 * GET /api/workspaces/:id/ai-status — whether AI is available to the current
 * member, who provides it, and today's remaining allowance. Read-only; it never
 * reserves capacity and exposes no credential, balance or other member's usage.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const workspaceId = id.parse((await context.params).id);
    const user = await workspaceIdentity(workspaceId, request.headers);
    if (!user) throw new CookinError('Sign in to continue.', 401);
    const workspace = await getWorkspace(workspaceId, user);
    if (!workspace) throw new CookinError('Workspace not found.', 404);
    return Response.json(await aiStatus(workspace, user.id), { headers });
  } catch (error) {
    const status = error instanceof CookinError ? error.status : 400;
    return Response.json({ message: error instanceof CookinError ? error.message : 'Invalid request.' }, { status, headers });
  }
}
