import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from './icons';
import { ScrollEdge } from './scroll-edge';

export function Brand() {
  return <Link href="/" aria-label="Cookin’ home" className="brand">
    <Image src="/cookin-wordmark.png" alt="Cookin’" width={420} height={91} unoptimized priority />
  </Link>;
}

/** Public header. On the landing page the section links jump within the page. */
export function PublicNavigation({ sections = false }: { sections?: boolean }) {
  const anchor = (id: string) => (sections ? '' : '/') + '#' + id;
  return <ScrollEdge className="site-nav">
    <div className="site-width site-nav-inner">
      <Brand />
      <nav aria-label="Main navigation" className="site-nav-links">
        <Link href={anchor('demo')}>Live demo</Link>
        <Link href={anchor('how-it-works')}>How it works</Link>
        <Link href={anchor('sources')}>Sources</Link>
        <Link href={anchor('trust')}>Trust</Link>
        <Link href={anchor('pricing')}>Pricing</Link>
      </nav>
      <div className="site-nav-actions">
        <Link href="/workspace" className="button outline small">Sign in</Link>
        <Link href="/demo" className="button primary small">Try the demo <ArrowRight /></Link>
      </div>
    </div>
  </ScrollEdge>;
}

export function SiteFooter() {
  return <footer className="site-footer">
    <div className="site-width site-footer-inner">
      <Brand />
      <span>A Stanford CS 177 project · Fictional data in every public example</span>
      <nav aria-label="Footer">
        <Link href="/demo">Demo</Link>
        <Link href="/#pricing">Pricing</Link>
        <Link href="/workspace">Sign in</Link>
      </nav>
    </div>
  </footer>;
}
