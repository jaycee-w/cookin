import { auth, CookinError } from '@/backend/workspaces/workspace-access';

export const dynamic = 'force-dynamic';

async function handle(request: Request) {
  try { return await auth().handler(request); }
  catch (error) {
    if (error instanceof CookinError) return Response.json({ message: error.message }, { status: error.status });
    throw error;
  }
}

export { handle as GET, handle as POST };
