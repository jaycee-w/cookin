import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Instrument_Sans } from 'next/font/google';
import '@/frontend/common/styles/tokens.css';
import '@/frontend/common/styles/base.css';
import '@/frontend/common/styles/forms.css';
import '@/frontend/common/styles/app.css';
import '@/frontend/common/styles/decision.css';
import '@/frontend/common/styles/sources.css';
import '@/frontend/common/styles/marketing.css';

// Display and UI type; mono for eyebrows, numbers and locators. Self-hosted by next/font at build time.
const sans = Instrument_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-instrument', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Cookin’ | Run the decision before you make it', template: '%s | Cookin’' },
  description: 'Decision simulation for SaaS product teams. Compare options with your data and trusted sources, see each likely range, and revisit the call when the evidence changes.',
  icons: { icon: '/cookin-wordmark.png' },
};

export const viewport: Viewport = { themeColor: '#f6f5f2' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" data-scroll-behavior="smooth" className={sans.variable + ' ' + mono.variable}><body>{children}</body></html>;
}
