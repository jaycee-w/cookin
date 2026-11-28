'use client';

import type { Run } from '@/backend/decisions/decision-records';
import type { ChartPreset } from '@/shared/decision-schema';
import { riskExplanation } from '@/shared/forecast-provenance';
import type { Update } from '@/frontend/sources/source-types';
import { ResultTable, SimulationChart } from '../simulation-chart';
import { evidenceOrigin, runDate } from './evidence-origin';
import { ChartMeta, ResultsSummary } from './results-summary';

const runLabel = (run: Run) => runDate(run.created_at) + ' · ' + (run.model ||
  (run.input.provenance?.entries.some(entry => entry.kind === 'estimated') ? 'Evidence-led estimates' : 'Manual assumptions'));

/** A saved run as the full-width results card: switch runs, compare, inspect, and continue from it. */
export function SavedRunPanel({ run, runs, comparison, preset, chartMode, onChartMode, revisedAfter, onSelectRun, onCompare, onShowUpdates, onContinue, onEditFromRun }: {
  run: Run & { result: NonNullable<Run['result']> }; runs: Run[]; comparison?: Run; preset: ChartPreset;
  chartMode: ChartPreset['view']; onChartMode: (mode: ChartPreset['view']) => void;
  revisedAfter: Update[];
  onSelectRun: (id: string) => void; onCompare: (id: string) => void; onShowUpdates: () => void;
  onContinue: () => void; onEditFromRun: () => void;
}) {
  return <section className="results-card" aria-label="Simulation results">
    <div className="results-head">
      <div><p className="eyebrow">Saved · {runDate(run.created_at)}</p><h2>{preset.title || run.input.metric}</h2><ChartMeta input={run.input} /></div>
      <div className="actions">
        <button type="button" className="button outline small" onClick={onContinue}>Continue in chat</button>
        <div className="segmented" role="group" aria-label="Chart view"><button aria-pressed={chartMode === 'trend'} onClick={() => onChartMode('trend')}>Trend</button>
          <button aria-pressed={chartMode === 'comparison'} onClick={() => onChartMode('comparison')}>Target</button></div>
      </div>
    </div>
    {revisedAfter.length > 0 && <p className="revised-after">Revised after: {revisedAfter.map((update, index) => <span key={update.id}>
      {index ? ' · ' : ''}<button type="button" className="text-button" onClick={onShowUpdates}>{update.title}</button>{update.watchTitle ? ' (' + update.watchTitle + ')' : ''}</span>)}</p>}
    <ResultsSummary input={run.input} result={run.result} colors={preset.colors} />
    <SimulationChart input={run.input} result={run.result} preset={{ ...preset, view: chartMode }} />
    <ResultTable input={run.input} result={run.result} evidence={run.evidence} />
    <p className="caption">{run.result.draws.toLocaleString('en-US')} scenarios per option. Chances of hitting the target are conditional on these assumptions.</p>
    <div className="results-controls">
      <label>Saved run<select value={run.id} onChange={event => onSelectRun(event.target.value)}>
        {runs.filter(item => item.status === 'complete').map(item => <option key={item.id} value={item.id}>{runLabel(item)}</option>)}
      </select></label>
      <label>Compare with<select value={comparison?.id ?? ''} onChange={event => onCompare(event.target.value)}>
        <option value="">Select an earlier run</option>
        {runs.filter(item => item.status === 'complete' && item.id !== run.id).map(item => <option key={item.id} value={item.id}>{runDate(item.created_at)}</option>)}
      </select></label>
    </div>
    {comparison?.result && <div className="evidence-box compare-list">
      <h3>Compared with {runDate(comparison.created_at)}</h3>
      {run.result.options.map(option => {
        const base = comparison.result!.options.find(item => item.id === option.id);
        if (!base) return null;
        const delta = Math.round(option.targetHit * 100) - Math.round(base.targetHit * 100);
        return <p key={option.id}>{option.name} · {Math.round(base.targetHit * 100)}% → {Math.round(option.targetHit * 100)}% ({delta > 0 ? '+' : ''}{delta} pp)</p>;
      })}
    </div>}
    <details className="evidence-box"><summary>Assumptions and evidence for this run</summary>
      <ul className="workspace-list">{run.input.options.map(option => <li key={option.id}>
        <strong>{option.name}</strong><small className="mono">{option.assumption.low} / {option.assumption.likely} / {option.assumption.high} {run.input.unit}</small>
        <small>{riskExplanation(option.name, option.assumption, run.input.metric)}</small>
      </li>)}</ul>
      {run.evidence.map(item => <div className="evidence-snippet" key={item.id}><h3>{item.title}</h3>
        {evidenceOrigin(item)}{item.excerpts.slice(0, 3).map((chunk, index) => <p key={index}><b>{chunk.locator}</b> · {chunk.text}</p>)}</div>)}
    </details>
    <div><button type="button" className="button quiet small" onClick={onEditFromRun}>Edit from this run</button></div>
  </section>;
}
