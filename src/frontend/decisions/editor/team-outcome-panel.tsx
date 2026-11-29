'use client';

import { useState } from 'react';
import type { Choice, Decision, Outcome, Run } from '@/backend/decisions/decision-records';
import type { Evidence } from '@/shared/decision-schema';
import { metricValue } from '@/shared/simulation';
import { resultLabels } from '@/frontend/common/result-copy';
import { evidenceOrigin, runDate } from './evidence-origin';

/** Optional: record the team's choice for a saved run, then compare what happened with its range. */
export function TeamOutcomePanel({ decision, run, runs, choices, outcomes, evidence, outcomeEvidence, choice, onChoice, sample, busy, onRecordChoice, onRecordOutcome }: {
  decision: Decision; run: Run & { result: NonNullable<Run['result']> }; runs: Run[]; choices: Choice[]; outcomes: Outcome[];
  evidence: Evidence[]; outcomeEvidence: Evidence[];
  choice: string; onChoice: (id: string) => void;
  /** The demo's billing close, pre-filled for the outcome form. */
  sample?: { observed: number; evidenceId: string };
  busy: boolean;
  onRecordChoice: (option: string, rationale: string) => void;
  onRecordOutcome: (form: FormData) => void;
}) {
  const [rationale, setRationale] = useState(decision.rationale ?? '');
  const today = new Date().toISOString().slice(0, 10);
  return <details className="disclosure">
    <summary>Team decision and outcome review <small>Optional</small></summary>
    <div className="outcome-grid">
      <form className="panel stack" onSubmit={event => {
        event.preventDefault();
        onRecordChoice(choice || run.input.options[0].id, rationale);
      }}>
        <h2>Record the team decision</h2>
        {decision.committed_run_id && <p className="notice">A team decision is on record. Outcome review date: {String(decision.review_on).slice(0, 10)}.</p>}
        <label>Chosen option<select value={choice && run.input.options.some(option => option.id === choice) ? choice : run.input.options[0].id} onChange={event => onChoice(event.target.value)}>
          {run.input.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
        <label>Rationale<textarea required minLength={3} maxLength={2000} value={rationale} onChange={event => setRationale(event.target.value)} /></label>
        <div><button className="button primary" disabled={busy}>Record decision</button></div>
        {choices.length > 0 && <details className="evidence-box"><summary>Decision history</summary>
          <ul className="workspace-list">{choices.map(entry => <li key={entry.id}>
            <strong>{runs.find(item => item.id === entry.run_id)?.input.options.find(option => option.id === entry.option_id)?.name ?? 'Recorded option'}</strong>
            <small>{runDate(entry.recorded_at)}{entry.author ? ' · ' + entry.author : ''}</small><p>{entry.rationale}</p>
          </li>)}</ul>
        </details>}
      </form>
      <section className="panel stack"><h2>Outcome review</h2>
        {decision.committed_run_id ? <form className="stack" onSubmit={event => {
          event.preventDefault();
          onRecordOutcome(new FormData(event.currentTarget));
        }}>
          <label>Observed value<input type="number" step="any" name="value" required defaultValue={sample?.observed} /></label>
          <label>Observation date<input type="date" name="date" required max={today} defaultValue={today} /></label>
          <label>Supporting evidence<select name="evidence" required defaultValue={sample?.evidenceId ?? ''}><option value="">Select evidence</option>
            {outcomeEvidence.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
          <label>Notes<textarea name="notes" maxLength={1500} /></label>
          <div><button className="button primary" disabled={busy}>Record outcome</button></div>
        </form> : <p className="muted">Record the team decision to open an outcome review.</p>}
        {outcomes.map(outcome => {
          const settled = runs.find(item => item.id === outcome.run_id);
          const option = settled?.result?.options.find(item => item.id === outcome.option_id);
          const range = option?.series.at(-1);
          const interim = outcome.observed_on < outcome.horizon_on;
          const matchesHorizon = outcome.observed_on.slice(0, 7) === outcome.horizon_on.slice(0, 7);
          const support = evidence.find(item => item.id === outcome.evidence_id);
          return <div className="evidence-box" key={outcome.id}>
            <p><strong>{settled ? metricValue(outcome.observed_value, settled.input.unit) : outcome.observed_value}</strong> · {outcome.observed_on}</p>
            <p className="caption">{interim ? 'Interim observation. Forecast horizon: ' + outcome.horizon_on
              : !matchesHorizon ? 'Follow-up observation after the forecast month.' : range ? (outcome.observed_value >= range.low && outcome.observed_value <= range.high ? 'Within' : 'Outside') + ' the saved ' + resultLabels.range.toLowerCase() + ' for ' + option?.name
              : 'Observed outcome'}</p>
            {outcome.notes && <p>{outcome.notes}</p>}
            {support && <details><summary>Supporting evidence</summary><p>{support.title}</p>{evidenceOrigin(support)}</details>}
          </div>;
        })}
      </section>
    </div>
  </details>;
}
