import Link from 'next/link';
import { PublicNavigation } from '@/frontend/common/brand';

export default function NotFound() {
  return <><PublicNavigation /><main className="site-width standalone-page">
    <div className="page-intro"><p className="eyebrow">404</p><h1>This page is unavailable</h1><p>Check the link or ask the workspace owner for access.</p></div>
    <Link className="button primary" href="/workspace">Open workspace</Link>
  </main></>;
}
