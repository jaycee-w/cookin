import { appOrigin, identity } from '@/backend/workspaces/workspace-access';
import { integrationCallback, oauthProviders } from '@/backend/integrations/team-connectors';

export async function GET(req: Request, context: { params: Promise<{ provider: string }> }) {
  const provider = oauthProviders.safeParse((await context.params).provider);
  const url = new URL(req.url);
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  const user = await identity(req.headers);
  if (!user) return Response.redirect(new URL('/sign-in', appOrigin()));
  if (!provider.success || !state || !code) return Response.redirect(new URL('/workspace?connect=cancelled', appOrigin()));
  try {
    const workspace = await integrationCallback(provider.data, state, code, user);
    return Response.redirect(new URL('/workspace/' + workspace + '/settings?connected=' + provider.data, appOrigin()));
  } catch {
    return Response.redirect(new URL('/workspace?connect=failed', appOrigin()));
  }
}
