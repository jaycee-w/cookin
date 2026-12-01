'use client';

import { useEffect, useState, type ReactNode } from 'react';

/** `urgent` counts (new updates) are drawn solid; other counts are quiet. */
export type SourcesTab = { id: string; label: string; count?: number; urgent?: boolean; content: ReactNode };

/**
 * Tabs for the Sources page. Every panel stays mounted; the URL hash remembers the open tab.
 * `initial` opens a tab without a hash (a Slack import link opens Files); a hash still wins.
 */
export function SourcesTabs({ tabs, initial }: { tabs: SourcesTab[]; initial?: string }) {
  const [active, setActive] = useState(() => tabs.find(tab => tab.id === initial)?.id ?? tabs[0].id);
  useEffect(() => {
    const fromHash = window.location.hash.slice(1);
    if (tabs.some(tab => tab.id === fromHash)) setActive(fromHash);
  }, [tabs]);

  return <div className="stack">
    <div className="tab-list" role="tablist" aria-label="Sources">
      {tabs.map(tab => <button key={tab.id} type="button" role="tab" id={'tab-' + tab.id} aria-selected={active === tab.id}
        aria-controls={'panel-' + tab.id} onClick={() => { setActive(tab.id); history.replaceState(null, '', '#' + tab.id); }}>
        {tab.label}{tab.count ? <span className={tab.urgent ? 'tab-count' : 'count-badge'}>{tab.count}</span> : null}
      </button>)}
    </div>
    {tabs.map(tab => <div key={tab.id} role="tabpanel" id={'panel-' + tab.id} aria-labelledby={'tab-' + tab.id} hidden={active !== tab.id}>
      {tab.content}
    </div>)}
  </div>;
}
