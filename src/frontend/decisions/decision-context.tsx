import { metricValue } from '@/shared/simulation';
import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import { formatLabels, type Source, type StagedWatch } from '@/frontend/sources/source-types';
import { ForecastBasis } from './forecast-basis';
import { DataUse } from '@/frontend/evidence/data-use';

function value(amount: number, unit: string) {
  return Number.isFinite(amount) ? metricValue(amount, unit) : '—';
}

export function DecisionContext({ input, evidence, workspace, watches, pendingWatches = [], newUpdates, onAttach, onFollow }: {
  input: DecisionInput; evidence: Evidence[]; watches: Source[]; pendingWatches?: StagedWatch[]; newUpdates: number;
  workspace?: string;
  onAttach: () => void; onFollow: () => void;
}) {
  const watchCount = watches.length + pendingWatches.length;
  return <aside id="decision-context" className="simulate-context" aria-label="Decision context">
    <header className="simulate-context-header"><h2>Decision context</h2></header>
    <section className="simulate-context-section">
      <h3>Decision brief</h3>
      <p className="simulate-context-question">{input.question.trim() || 'Your decision question will appear here.'}</p>
      {input.topic && <p className="caption">{input.topic}</p>}
      <div className="simulate-metric">
        <span>Success metric</span>
        <strong>{input.metric.trim() || 'Choose a metric in chat'}</strong>
        <dl>
          <div><dt>Baseline</dt><dd>{value(input.baseline, input.unit)}</dd></div>
          <div><dt>Target</dt><dd>{value(input.target, input.unit)}</dd></div>
          <div><dt>Horizon</dt><dd>{Number.isFinite(input.horizon) ? input.horizon + ' mo.' : '—'}</dd></div>
        </dl>
      </div>
    </section>
    {input.provenance && <section className="simulate-context-section"><ForecastBasis input={input} evidence={evidence} compact /></section>}
    <section className="simulate-context-section">
      <div className="simulate-context-row"><h3>Evidence <span>{evidence.length}</span></h3>
        <button type="button" className="simulate-text-button" aria-label={evidence.length ? 'Manage evidence' : undefined} onClick={onAttach}>{evidence.length ? 'Manage' : 'Add evidence'}</button></div>
      {evidence.length ? <div className="simulate-context-items">
        {evidence.map(item => <details key={item.id} className="simulate-evidence">
          <summary><strong>{item.title}</strong><small>{item.coverage}{item.publishedAt ? ' · ' + item.publishedAt.slice(0, 10) : ''}</small></summary>
          {item.origin.startsWith('https://') ? <a href={item.origin} target="_blank" rel="noreferrer">Open original ↗</a> : <p>{item.origin}</p>}
          <ul>{item.excerpts.map((excerpt, index) => <li key={index}>{excerpt.locator}</li>)}</ul>
        </details>)}
      </div> : <p className="caption">Attach an excerpt or file to support the forecast.</p>}
      <DataUse workspace={workspace} />
    </section>
    <section className="simulate-context-section">
      <div className="simulate-context-row"><h3>Sources <span>{watchCount}</span></h3>
        <button type="button" className="simulate-text-button" aria-label={watchCount ? 'Manage sources' : undefined} onClick={onFollow}>{watchCount ? 'Manage' : 'Add sources'}</button></div>
      {watchCount ? <ul className="simulate-watch-list">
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
      {newUpdates > 0 && <a className="simulate-signal-link" href="#source-updates">{newUpdates} {newUpdates === 1 ? 'update' : 'updates'} to review →</a>}
    </section>
  </aside>;
}
