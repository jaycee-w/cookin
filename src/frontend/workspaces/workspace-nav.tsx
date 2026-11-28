'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Brand } from '../common/brand';
import { requestJSON, useTask } from '../common/workspace-client';

export function WorkspaceNav({ id, name, demo }: { id: string; name: string; demo: boolean }) {
  const pathname = usePathname();
  const root = '/workspace/' + id;
  const { task, busy, error } = useTask();
  const active = pathname.startsWith(root + '/sources') ? '/sources' : pathname.startsWith(root + '/settings') ? '/settings' : '';
  return <aside className="workspace-sidebar">
    <Brand />
    <nav aria-label="Workspace navigation"><p>{name}</p>
      {([['', 'Decisions'], ['/sources', 'Sources'], ['/settings', 'Settings']] as const).map(([suffix, label]) =>
        <Link key={label} href={root + suffix} aria-current={active === suffix ? 'page' : undefined}>{label}</Link>)}
      {demo ? <Link href="/demo">Quick walkthrough</Link> : <Link href="/workspace">Switch workspace</Link>}
    </nav>
    {demo ? <p className="caption">Sample workspace · 24-hour session</p> : <button className="button outline small" disabled={busy} onClick={() => void task(async () => {
      await requestJSON('/api/auth/sign-out', {});
      window.location.assign('/');
    })}>Sign out</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </aside>;
}
