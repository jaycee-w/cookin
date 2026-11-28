import type { Metadata } from 'next';
import '@/frontend/common/styles.css';

export const metadata: Metadata = {
  title: { default: 'Cookin’ | Product decision workspace', template: '%s | Cookin’' },
  description: 'Compare product options with company data and market signals. Revisit decisions when the evidence changes.',
  icons: { icon: '/cookin-wordmark.png' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" data-scroll-behavior="smooth"><body>{children}</body></html>;
}
