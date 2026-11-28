import { betterAuth } from 'better-auth';
import { cookies, headers } from 'next/headers';
import type { StoredModelProvider } from '../../shared/model-catalog';
import { database, databaseConfigured, first } from '../infrastructure/postgres';
import { demoActor, demoCookie, findDemoSession } from './demo-sessions';
import { CookinError } from '../infrastructure/http-error';
export { CookinError } from '../infrastructure/http-error';

export const localAuth = process.env.NODE_ENV !== 'production' && process.env.COOKIN_LOCAL_DEV === '1';
export const googleAuth = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export function appOrigin() {
  const configured = process.env.BETTER_AUTH_URL;
  if (!configured && process.env.NODE_ENV === 'production') throw new CookinError('The Cookin’ server origin is unavailable.', 503);
  return new URL(configured || 'http://127.0.0.1:3000').origin;
}

let instance: ReturnType<typeof makeAuth> | undefined;

function makeAuth() {
  return betterAuth({
    baseURL: appOrigin(),
    secret: process.env.BETTER_AUTH_SECRET,
    database: database(),
    emailAndPassword: { enabled: localAuth },
    account: { storeAccountCookie: false, updateAccountOnSignIn: false, encryptOAuthTokens: true },
    socialProviders: googleAuth ? {
      google: { clientId: process.env.GOOGLE_CLIENT_ID!, clientSecret: process.env.GOOGLE_CLIENT_SECRET! },
    } : {},
    // Sign-in rate limits are per client IP. Railway's edge sends the caller's address
    // in X-Real-IP; its X-Forwarded-For carries several hops, which Better Auth rejects,
    // so without this every visitor would share one bucket (3 sign-ins per 10 s).
    advanced: { ipAddress: { ipAddressHeaders: ['x-real-ip', 'x-forwarded-for'] } },
  });
}

export function auth() {
  if (!process.env.BETTER_AUTH_SECRET || !databaseConfigured()) throw new CookinError('Sign-in is unavailable until the workspace is configured.', 503);
  return instance ??= makeAuth();
}

export async function identity(requestHeaders?: Headers) {
  if (!process.env.BETTER_AUTH_SECRET || !databaseConfigured()) return null;
  const session = await auth().api.getSession({ headers: requestHeaders ?? await headers() });
  if (!session?.user.emailVerified) return null;
  return { id: session.user.id, email: session.user.email.toLowerCase(), name: session.user.name };
}
export type Identity = NonNullable<Awaited<ReturnType<typeof identity>>>;

export async function currentDemo(workspaceId?: string) {
  return findDemoSession((await cookies()).get(demoCookie)?.value, workspaceId);
}

export async function workspaceIdentity(workspaceId: string, requestHeaders?: Headers) {
  if (await currentDemo(workspaceId)) return demoActor;
  return identity(requestHeaders);
}

export type Workspace = {
  id: string;
  name: string;
  owner_id: string;
  role: 'admin' | 'editor';
  demo: boolean;
  model_provider: StoredModelProvider | null;
  model_name: string | null;
  private_model_approved: boolean;
  datawrapper_approved: boolean;
};

export function getWorkspace(workspaceId: string, user: Identity) {
  return first<Workspace>(
    'SELECT w.*, m.role, EXISTS (SELECT 1 FROM demo_sessions s WHERE s.workspace_id=w.id) AS demo ' +
    'FROM workspaces w JOIN workspace_members m ON w.id=m.workspace_id WHERE w.id=$1 AND m.email=$2',
    [workspaceId, user.email],
  );
}

export function requireAdmin(workspace: Workspace) {
  if (workspace.role !== 'admin') throw new CookinError('Workspace admin access is required.', 403);
}

export function verifyOrigin(request: Request) {
  if (request.headers.get('origin') !== appOrigin()) {
    throw new CookinError('This request must come from Cookin’.', 403);
  }
}
