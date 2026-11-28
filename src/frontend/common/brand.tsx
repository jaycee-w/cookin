import Image from 'next/image';
import Link from 'next/link';

export function Brand() {
  return <Link href="/" aria-label="Cookin’ home" className="brand">
    <Image src="/cookin-wordmark.png" alt="Cookin’" width={420} height={91} unoptimized priority />
  </Link>;
}

export function PublicNavigation() {
  return <header className="public-header">
    <div className="site-width public-nav">
      <Brand />
      <nav aria-label="Main navigation">
        <Link href="/#workflow" className="nav-workflow">How it works</Link>
        <Link href="/workspace" className="button small outline">Team sign-in <span aria-hidden="true">↗</span></Link>
      </nav>
    </div>
  </header>;
}
