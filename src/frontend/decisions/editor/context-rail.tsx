'use client';

import type { ReactNode } from 'react';
import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import { metricValue } from '@/shared/simulation';
import { DataUse } from '@/frontend/evidence/data-use';
import { External } from '@/frontend/common/icons';
import { formatLabels, type Source, type StagedWatch } from '@/frontend/sources/source-types';
import { ForecastBasis } from '../forecast-basis';

export type RailTab = 'brief' | 'evidence' | 'updates';

const value = (amount: number, unit: string) => Number.isFinite(amount) ? metricValue(amount, unit) : '—';

/**
 * The decision's context beside the chat: Brief · Evidence · Updates. In the
 * saved view (`wide`) the same panels sit side by side under the results.
 */
export function ContextRail({ tab, onTab, wide = false, input, evidence, workspace, watches, pendingWatches, newUpdates, updates, onAttach, onFollow }: {
  tab: RailTab; onTab: (tab: RailTab) => void; wide?: boolean;
  input: DecisionInput; evidence: Evidence[]; workspace: string;
  watches: Source[]; pendingWatches: StagedWatch[]; newUpdates: number;
  /** The update inbox for a saved decision (absent before the first save). */
  updates?: ReactNode;
  onAttach: () => void; onFollow: () => void;
}) {
  const watchCount = watches.length + pendingWatches.length;
  const tabs: { id: RailTab; label: string; count?: number }[] = [
    { id: 'brief', label: 'Brief' },
    { id: 'evidence', label: 'Evidence', count: evidence.length || undefined },
    { id: 'updates', label: 'Updates', count: newUpdates || undefined },
  ];
  const show = (id: RailTab) => wide || tab === id;

  const brief = <section className="rail-section" aria-label="Decision brief">
    <p className="rail-question">{input.question.trim() || 'Your decision question will appear here.'}</p>
    {input.topic && <p className="caption">{input.topic}</p>}
    <div className="metric-card">
      <span>Success metric</span>
      <strong>{input.metric.trim() || 'Choose a metric in chat'}</strong>
      <dl>
        <div><dt>Baseline</dt><dd>{value(input.baseline, input.unit)}</dd></div>
        <div><dt>Target</dt><dd>{value(input.target, input.unit)}</dd></div>
        <div><dt>Horizon</dt><dd>{Number.isFinite(input.horizon) ? input.horizon + ' mo' : '—'}</dd></div>
      </dl>
    </div>
    {input.provenance && <ForecastBasis input={input} evidence={evidence} compact />}
  </section>;

  const evidencePanel = <section className="rail-section" aria-label="Evidence">
    <div className="rail-row"><h3>Evidence <span>{evidence.length}</span></h3>
      <button type="button" className="text-button" aria-label={evidence.length ? 'Manage evidence' : undefined} onClick={onAttach}>{evidence.length ? 'Manage' : 'Add evidence'}</button></div>
    {evidence.length ? <div className="rail-items">
      {evidence.map(item => <details key={item.id} className="rail-evidence">
        <summary><strong>{item.title}</strong><small>{item.coverage}{item.publishedAt ? ' · ' + item.publishedAt.slice(0, 10) : ''}{item.modelAllowed ? '' : ' · AI can’t read'}</small></summary>
        {item.origin.startsWith('https://') ? <a href={item.origin} target="_blank" rel="noreferrer">Open original <External size={12} /></a> : <p>{item.origin}</p>}
        <ul>{item.excerpts.map((excerpt, index) => <li key={index}>{excerpt.locator}</li>)}</ul>
      </details>)}
    </div> : <p className="caption">Attach an excerpt or file to support the forecast.</p>}
    <DataUse workspace={workspace} />
  </section>;

  const updatesPanel = <section className="rail-section" aria-label="Updates and sources" id="source-updates">
    {updates ?? <p className="caption">Updates from followed sources arrive here once the decision is saved.</p>}
    <div className="rail-row"><h3>Sources <span>{watchCount}</span></h3>
      <button type="button" className="text-button" aria-label={watchCount ? 'Manage sources' : undefined} onClick={onFollow}>{watchCount ? 'Manage' : 'Add sources'}</button></div>
    {watchCount ? <ul className="watch-list">
      {pendingWatches.map(watch => <li key={watch.key}>
        {watch.locator.startsWith('https://') ? <a href={watch.locator} target="_blank" rel="noreferrer">{watch.title}</a> : <strong>{watch.title}</strong>}
        <small>Followed on save · {watch.sourceKind === 'set' ? 'Collection' : watch.sourceKind === 'sample' ? 'Checked on demand' : watch.active ? watch.cadence : 'Paused'}</small>
        {watch.topics.length > 0 && <small>{watch.topics.join(' · ')}</small>}
      </li>)}
      {watches.map(watch => <li key={watch.id}>
        {watch.locator.startsWith('https://') ? <a href={watch.locator} target="_blank" rel="noreferrer">{watch.title}</a> : <strong>{watch.title}</strong>}
        <small>{watch.kind === 'sample' ? 'Fictional source' : formatLabels[watch.format] + ' · ' + (watch.active ? watch.cadence : 'Paused')}{watch.failure_count > 0 ? ' · Last check failed' : ''}</small>
        {watch.topics.length > 0 && <small>{watch.topics.join(' · ')}</small>}
      </li>)}
    </ul> : <p className="caption">Follow news, podcasts, YouTube or events that could change this decision.</p>}
  </section>;

  return <aside id="decision-context" className={'context-rail' + (wide ? ' is-wide' : '')} aria-label="Decision context">
    {!wide && <div className="tab-list" role="tablist" aria-label="Decision context">
      {tabs.map(item => <button key={item.id} type="button" role="tab" id={'rail-tab-' + item.id} aria-selected={tab === item.id}
        aria-controls="rail-panel" onClick={() => onTab(item.id)}>
        {item.label}{item.count ? <span className={item.id === 'updates' ? 'tab-count' : 'count-badge'}>{item.count}</span> : null}
      </button>)}
    </div>}
    <div className="rail-panel" id="rail-panel" role={wide ? undefined : 'tabpanel'} aria-labelledby={wide ? undefined : 'rail-tab-' + tab}>
      <div>
        {show('brief') && brief}
        {show('evidence') && evidencePanel}
        {show('updates') && updatesPanel}
      </div>
    </div>
  </aside>;
}
