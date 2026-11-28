import { PublicNavigation, SiteFooter } from '@/frontend/common/brand';
import { Demo } from '@/frontend/workspaces/demo-walkthrough';

export const metadata = { title: 'Interactive demo' };

export default function DemoPage() {
  return <><PublicNavigation /><Demo /><SiteFooter /></>;
}
