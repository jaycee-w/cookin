'use client';

import type { Ref } from 'react';
import type { Run } from '@/backend/decisions/decision-records';
import type { ChartPreset, DecisionInput, Evidence } from '@/shared/decision-schema';
import type { Update } from '@/frontend/sources/source-types';
import { ResultTable, SimulationChart } from '../simulation-chart';
import { evidenceOrigin, runDate } from './evidence-origin';
import { ChartMeta, ResultsSummary } from './results-summary';
import { RunComparison } from './run-comparison';
import type { ForecastPreview } from './use-simulation-preview';

/**
 * The unsaved preview as a full-width results card, with Save as its primary
 * action. When it revises a saved run, it shows the before → after comparison
 * and which updates the save will record.
 */
export function PreviewPanel({ panel, forecast, draft, preset, evidence, stagedCount, busy, canSave, compareWith, revising, onSave, onChat, onEdit, onManageSources }: {
  panel: Ref<HTMLElement>; forecast: ForecastPreview; draft: DecisionInput; preset: ChartPreset; evidence: Evidence[];
  stagedCount: number; busy: boolean; canSave: boolean;
  /** The saved run this preview revises. */
  compareWith?: Run;
  /** Reviewed updates in this preview that saving will record as "Revised after". */
  revising: Update[];
  onSave: () => void; onChat: () => void; onEdit: () => void; onManageSources: () => void;
}) {
  return <section className="results-card" ref={panel} tabIndex={-1} aria-label="Unsaved preview">
    <div className="results-head">
      <div><p className="eyebrow">Preview · Not saved</p><h2>{forecast.input.metric}</h2><ChartMeta input={forecast.input} /></div>
      <div className="actions">
        <button type="button" className="button primary" disabled={busy || !canSave} onClick={onSave}>Save simulation</button>
        <button type="button" className="button outline" disabled={busy} onClick={onChat}>Keep chatting</button>
      </div>
    </div>
    {revising.length > 0 && <p className="revised-after">Saving records this run as revised after: {revising.map(update => '“' + update.title + '”').join(' · ')}</p>}
    {compareWith?.result && <RunComparison title={'Compared with the saved run of ' + runDate(compareWith.created_at)}
      before={{ input: compareWith.input, result: compareWith.result }} after={forecast} sameSeed={Number(compareWith.seed) === forecast.seed} />}
    <ResultsSummary input={forecast.input} result={forecast.result} colors={preset.colors} />
    <SimulationChart input={forecast.input} result={forecast.result} preset={preset} />
    <ResultTable input={forecast.input} result={forecast.result} evidence={evidence} />
    {forecast.input.evidenceIds.length > 0 && <details className="evidence-box"><summary>Evidence for this preview</summary>
      {forecast.input.evidenceIds.map(id => {
        const item = evidence.find(source => source.id === id);
        return item ? <p key={id}>{item.title} · {evidenceOrigin(item)}</p> : <p key={id}>An evidence item is unavailable.</p>;
      })}
    </details>}
    {stagedCount > 0 && <p className="caption">{stagedCount} staged {stagedCount === 1 ? 'source' : 'sources'} will be followed on save.</p>}
    {forecast.draft !== draft && <p className="notice">The draft has changed. Review it again to update the preview.</p>}
    <div className="actions">
      <button type="button" className="button quiet small" disabled={busy} onClick={onEdit}>Edit draft</button>
      {stagedCount > 0 && <button type="button" className="button quiet small" disabled={busy} onClick={onManageSources}>Manage sources</button>}
    </div>
  </section>;
}
