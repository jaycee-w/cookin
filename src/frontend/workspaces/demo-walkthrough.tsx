'use client';

import { useMemo, useState } from 'react';
import { defaultChart, decisionInput, type DecisionInput } from '@/shared/decision-schema';
import { sampleDecision, sampleEvidence, sampleObservedValue, sampleResult, sampleSeed } from '@/shared/packaging-sample';
import { metricValue, simulate } from '@/shared/simulation';
import { AssumptionFields } from '@/frontend/decisions/assumption-fields';
import { ArrowRight, ArrowUpRight } from '@/frontend/common/icons';
import { resultLabels } from '@/frontend/common/result-copy';
import { useDemoLaunch } from './use-demo-launch';
import { ResultTable, SimulationChart } from '@/frontend/decisions/simulation-chart';

const steps = ['Compare options', 'Review a market update', 'Record an outcome'];

export function Demo() {
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState(sampleDecision.options[1].assumption);
  const [comparison, setComparison] = useState<DecisionInput | null>(null);
  const [view, setView] = useState<'trend' | 'comparison'>('trend');
  const [error, setError] = useState('');
  const [observed, setObserved] = useState(String(sampleObservedValue));
  const [actual, setActual] = useState<number | null>(null);
  const [chosen, setChosen] = useState(sampleDecision.options[2].id);
  const input = comparison ?? sampleDecision;
  const result = useMemo(() => comparison ? simulate(comparison, sampleSeed) : sampleResult, [comparison]);
  const preset = useMemo(() => ({ ...defaultChart, view }), [view]);
  const observedOption = result.options.find(option => option.id === chosen)!;
  const month = observedOption.series[input.horizon];
  const original = sampleResult.options[1].targetHit;
  const delta = Math.round(result.options[1].targetHit * 100) - Math.round(original * 100);
  const workspace = useDemoLaunch();
  const openWorkspace = workspace.launch;

  return <main className="demo-page site-width">
    <div className="demo-intro">
      <div>
        <p className="eyebrow"><span className="status-dot" /> Guided demo · Fictional data</p>
        <h1>{sampleDecision.question}</h1>
        <p className="lede">A six-month packaging decision for a fictional SaaS team. Compare the options, review a market update, then record what happened.</p>
      </div>
      <div className="demo-launch">
        <button className="button primary" disabled={workspace.busy} onClick={() => openWorkspace(true)}>Try Simulate <ArrowUpRight /></button>
        <button className="button outline small" disabled={workspace.busy} onClick={() => openWorkspace()}>Open the sample workspace</button>
        <p className="caption">No sign-in. Changes are kept for 24 hours.</p>
      </div>
    </div>
    {workspace.error && <p className="error" role="alert">{workspace.error}</p>}
    <nav aria-label="Quick walkthrough steps" className="step-tabs">
      {steps.map((label, index) => <button key={label} type="button" className={step === index ? 'active' : ''}
        aria-current={step === index ? 'step' : undefined} onClick={() => { setStep(index); setError(''); }}>
        <span>{String(index + 1).padStart(2, '0')}</span>{label}
      </button>)}
    </nav>
    <div className="demo-grid">
      <section className="panel demo-chart" aria-labelledby="demo-results">
        <div className="panel-eyebrow">Six-month outlook</div>
        <div className="section-heading"><h2 id="demo-results">{input.metric}</h2>
          <div className="segmented"><button aria-pressed={view === 'trend'} onClick={() => setView('trend')}>Trend</button>
            <button aria-pressed={view === 'comparison'} onClick={() => setView('comparison')}>Target</button></div>
        </div>
        <div className="chart-meta">Baseline <strong>{metricValue(input.baseline, input.unit)}</strong><span />Target <strong>{metricValue(input.target, input.unit)}</strong></div>
        <SimulationChart input={input} result={result} preset={preset} />
        <ResultTable input={input} result={result} />
        <p className="caption">1,500 scenarios per option. Chances of hitting the target depend on the assumptions shown.</p>
      </section>
      <aside className="panel demo-scenario">
        {step === 0 && <>
          <p className="panel-eyebrow">Evidence used</p>
          <h2>What we know today</h2>
          {sampleEvidence.slice(0, 2).map(item => <div key={item.title} className="evidence-snippet"><h3>{item.title}</h3>
            <p>{item.excerpts[0].text}</p><span>{item.origin}</span></div>)}
          <button className="button primary full" onClick={() => setStep(1)}>Review a market update <ArrowRight /></button>
        </>}
        {step === 1 && <>
          <p className="panel-eyebrow">Market update</p>
          <h2>{sampleEvidence[2].title}</h2>
          <p>{sampleEvidence[2].excerpts[0].text}</p>
          <p className="caption">This update may weaken the case for moving all reporting behind Enterprise.</p>
          <form onSubmit={event => {
            event.preventDefault();
            const candidate = { ...sampleDecision, options: sampleDecision.options.map((o, i) => i === 1 ? { ...o, assumption: draft } : o) };
            const parsed = decisionInput.safeParse(candidate);
            if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
            setComparison(parsed.data);
            setError('');
          }}>
            <label className="field-label">Move to Enterprise · impact at month 6 (USD)</label>
            <AssumptionFields value={draft} name="Move to Enterprise" onChange={setDraft} />
            {error && <p className="error" role="alert">{error}</p>}
            <div className="stack-actions"><button className="button primary full">Compare with original run</button>
              {comparison && <p className="notice" role="status">{resultLabels.targetHit} moved from {Math.round(original * 100)}% to {Math.round(result.options[1].targetHit * 100)}% ({delta > 0 ? '+' : ''}{delta} percentage points).</p>}
              {comparison && <button type="button" className="button outline full" onClick={() => setStep(2)}>Record an outcome <ArrowRight /></button>}
            </div>
          </form>
          <div className="evidence-box stack-actions">
            <p className="caption">This walkthrough compares numbers in your browser only. To save a revised run and see it marked “Revised after” this update, open the sample workspace: the update is waiting on its decision page.</p>
            <button type="button" className="button outline full" disabled={workspace.busy} onClick={() => openWorkspace()}>Open the sample workspace <ArrowUpRight /></button>
          </div>
        </>}
        {step === 2 && <>
          <p className="panel-eyebrow">Outcome review</p><h2>What happened?</h2>
          <p>Compare observed month-six revenue with the option the team chose.</p>
          <form className="stack" onSubmit={event => { event.preventDefault(); setActual(Number(observed)); }}>
            <label>Chosen option<select value={chosen} onChange={event => { setChosen(event.target.value); setActual(null); }}>
              {input.options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select></label>
            <label>Observed monthly revenue (USD)<input type="number" step="any" required value={observed}
              onChange={event => { setObserved(event.target.value); setActual(null); }} /></label>
            <button className="button primary full">Record outcome</button>
            {actual !== null && <p className="notice" role="status">{metricValue(actual, input.unit)} was {actual >= month.low && actual <= month.high ? 'within' : 'outside'} the {resultLabels.range.toLowerCase()} for {observedOption.name}.</p>}
          </form>
        </>}
      </aside>
    </div>
  </main>;
}
