'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** A sticky header that shows its bottom hairline once the page has scrolled. */
export function ScrollEdge({ className, children }: { className: string; children: ReactNode }) {
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const update = () => header.current?.setAttribute('data-scrolled', String(window.scrollY > 4));
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  return <header ref={header} className={className}>{children}</header>;
}
