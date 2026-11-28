'use client';

import { requestJSON, useTask } from '@/frontend/common/workspace-client';

export function SignIn({ google, local, destination }: { google: boolean; local: boolean; destination: string }) {
  const { task, busy, error } = useTask();
  return <>
    {google && <button className="button primary" disabled={busy} onClick={() => void task(async () => {
      const result = await requestJSON<{ url?: string }>('/api/auth/sign-in/social', {
        provider: 'google', callbackURL: window.location.origin + destination, disableRedirect: true,
      });
      if (!result.url) throw new Error('Google could not start this sign-in.');
      window.location.assign(result.url);
    })}>Continue with Google</button>}
    {local && <button className="button primary" disabled={busy} onClick={() => void task(async () => {
      await requestJSON('/api/auth/sign-in/email', { email: 'pm@cookin.test', password: 'cookin-local-demo-2026' });
      window.location.assign(destination);
    })}>Continue as the local demo PM</button>}
    {!google && !local && <p className="notice">The public demo is available. Workspace sign-in becomes available once Google sign-in is configured.</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}
