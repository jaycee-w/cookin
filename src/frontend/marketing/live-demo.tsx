'use client';

import Link from 'next/link';
import { useMemo, useState, type CSSProperties } from 'react';
import { ArrowRight, ArrowUpRight } from '@/frontend/common/icons';
import { compactValue, noChangeValue, resultLabels } from '@/frontend/common/result-copy';
import { useDemoLaunch } from '@/frontend/workspaces/use-demo-launch';
import { sampleDecision, sampleSeed } from '@/shared/packaging-sample';
import { metricValue, simulate } from '@/shared/simulation';
import { dataColors } from './data-colors';
import { RangeChart } from './range-chart';

// The slider moves "Move to Enterprise" as a whole: its low and high keep their distance from the likely value.
const base = sampleDecision.options[1].assumption;
const BELOW = base.likely - base.low;
const ABOVE = base.high - base.likely;
const LIKELY = { min: -40000, max: 120000, step: 2000 };
const RISK = { min: 0, max: 60, step: 1 };

const fill = (value: number, range: { min: number; max: number }) =>
  ({ '--fill': ((value - range.min) / (range.max - range.min)) * 100 + '%' }) as CSSProperties;

/** The landing page's live demo: the deterministic engine, recomputed in the browser as the sliders move. */
export function LiveDemo() {
  const [likely, setLikely] = useState(base.likely);
  const [risk, setRisk] = useState(base.risk);
  const demo = useDemoLaunch();
  const input = useMemo(() => ({
    ...sampleDecision,
    options: sampleDecision.options.map((option, index) => index === 1
      ? { ...option, assumption: { low: likely - BELOW, likely, high: likely + ABOVE, risk } } : option),
  }), [likely, risk]);
  const result = useMemo(() => simulate(input, sampleSeed), [input]);
  const changed = likely !== base.likely || risk !== base.risk;

  return <div className="live-demo">
    <div className="live-demo-controls">
      <div className="stack">
        <p className="eyebrow">Sample decision · Fictional data</p>
        <h3>{sampleDecision.question}</h3>
        <dl className="live-demo-facts">
          <div><dt>Today</dt><dd>{metricValue(sampleDecision.baseline, 'USD')}</dd></div>
          <div><dt>Target</dt><dd>{metricValue(sampleDecision.target, 'USD')}</dd></div>
          <div><dt>Horizon</dt><dd>{sampleDecision.horizon} months</dd></div>
        </dl>
      </div>
      <label className="slider">
        <span className="slider-head">Move to Enterprise · likely extra MRR <output>{metricValue(likely, 'USD')}</output></span>
        <input type="range" min={LIKELY.min} max={LIKELY.max} step={LIKELY.step} value={likely} style={fill(likely, LIKELY)}
          onChange={event => setLikely(event.currentTarget.valueAsNumber)} />
        <small>Range {metricValue(likely - BELOW, 'USD')} to {metricValue(likely + ABOVE, 'USD')} by month {sampleDecision.horizon}</small>
      </label>
      <label className="slider">
        <span className="slider-head">{resultLabels.noChange} <output>{risk}%</output></span>
        <input type="range" min={RISK.min} max={RISK.max} step={RISK.step} value={risk} style={fill(risk, RISK)}
          onChange={event => setRisk(event.currentTarget.valueAsNumber)} />
        <small>Scenarios where the move adds nothing and the current trend continues</small>
      </label>
      <p className="caption">Recomputed in your browser: 1,500 seeded scenarios per option, with the same engine and seed the product uses.
        {changed && <> <button type="button" className="text-button" onClick={() => { setLikely(base.likely); setRisk(base.risk); }}>Reset</button></>}</p>
      <div className="actions">
        <button type="button" className="button primary" disabled={demo.busy} onClick={() => demo.launch()}>Open the full sample workspace <ArrowUpRight /></button>
        <Link className="button quiet" href="/demo">Guided walkthrough <ArrowRight /></Link>
      </div>
      {demo.error && <p className="error" role="alert">{demo.error}</p>}
    </div>
    <div className="live-demo-output" aria-live="polite">
      <div className="stat-grid">
        {result.options.map((option, index) => {
          const end = option.series[input.horizon];
          return <div className="stat" key={option.id}>
            <span className="stat-name"><i style={{ background: dataColors[index] }} />{option.name}</span>
            <span className="stat-value">{Math.round(option.targetHit * 100)}%</span>
            <span className="stat-label">{resultLabels.targetHit}</span>
            <dl>
              <div><dt>{resultLabels.range}</dt><dd>{compactValue(end.low, 'USD')} – {compactValue(end.high, 'USD')}</dd></div>
              <div><dt>{resultLabels.noChange}</dt><dd>{noChangeValue(input.options[index].assumption)}</dd></div>
            </dl>
          </div>;
        })}
      </div>
      <RangeChart input={input} result={result} />
    </div>
  </div>;
}
