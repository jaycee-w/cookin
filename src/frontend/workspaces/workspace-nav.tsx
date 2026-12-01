'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Brand } from '../common/brand';
import { Decisions, Settings, SignOut, Sources, Switch } from '../common/icons';
import { requestJSON, useTask } from '../common/workspace-client';

const sections = [
  { suffix: '', label: 'Decisions', icon: Decisions },
  { suffix: '/sources', label: 'Sources', icon: Sources },
  { suffix: '/settings', label: 'Settings', icon: Settings },
] as const;

/** Slim top navigation for a workspace. Labels collapse to icons on narrow screens. */
export function WorkspaceNav({ id, name, demo }: { id: string; name: string; demo: boolean }) {
  const pathname = usePathname();
  const root = '/workspace/' + id;
  const { task, busy, error } = useTask();
  const active = pathname.startsWith(root + '/sources') ? '/sources' : pathname.startsWith(root + '/settings') ? '/settings' : '';
  return <header className="app-nav">
    <div className="app-nav-inner">
      <Brand />
      <span className="app-nav-workspace" title={name}>{name}</span>
      <nav aria-label="Workspace navigation">
        {sections.map(({ suffix, label, icon: Icon }) => <Link key={label} href={root + suffix} aria-current={active === suffix ? 'page' : undefined}
          aria-label={label}><Icon /><span>{label}</span></Link>)}
      </nav>
      <div className="app-nav-end">
        {demo ? <>
          <span className="caption">Sample workspace · 24 hours</span>
          <button type="button" className="button quiet small" disabled={busy} title="Discards this sample’s changes and opens a clean copy"
            onClick={() => {
              if (!window.confirm('Start a fresh sample? Your changes in this sample workspace will be deleted.')) return;
              void task(async () => {
                const { destination } = await requestJSON<{ destination: string }>('/api/demo/session', { fresh: true });
                window.location.assign(destination);
              });
            }}>Start a fresh sample</button>
          <Link className="button outline small" href="/demo">Walkthrough</Link>
        </> : <>
          <Link className="icon-button" href="/workspace" aria-label="Switch workspace" title="Switch workspace"><Switch /></Link>
          <button type="button" className="icon-button" aria-label="Sign out" title="Sign out" disabled={busy} onClick={() => void task(async () => {
            await requestJSON('/api/auth/sign-out', {});
            window.location.assign('/');
          })}><SignOut /></button>
        </>}
      </div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </header>;
}
