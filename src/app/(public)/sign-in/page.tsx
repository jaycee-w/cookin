import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PublicNavigation } from '@/frontend/common/brand';
import { googleAuth, identity, localAuth } from '@/backend/workspaces/workspace-access';
import { SignIn } from '@/frontend/workspaces/sign-in-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = (await searchParams).next;
  const destination = next?.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/workspace';
  if (await identity()) redirect(destination);
  return <><PublicNavigation /><main className="site-width standalone-page">
    <section className="panel sign-in-panel stack">
      <p className="eyebrow">Team workspaces</p>
      <h1>Sign in to Cookin’</h1>
      <p className="muted">Use the email address your team invited, or create your own workspace.</p>
      <SignIn google={googleAuth} local={localAuth} destination={destination} />
      <Link className="plain" href="/demo">Explore the public demo without signing in</Link>
    </section>
  </main></>;
}
