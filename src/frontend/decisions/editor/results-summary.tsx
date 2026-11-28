import type { ChartPreset, DecisionInput } from '@/shared/decision-schema';
import { metricValue, type Simulation } from '@/shared/simulation';
import { compactValue, noChangeValue, resultLabels } from '@/frontend/common/result-copy';

/** One tile per option: chance of hitting the target, the likely range and the chance it changes nothing. */
export function ResultsSummary({ input, result, colors }: { input: DecisionInput; result: Simulation; colors: ChartPreset['colors'] }) {
  return <div className="stat-grid">
    {result.options.map((option, index) => {
      const end = option.series[input.horizon];
      const assumption = input.options.find(item => item.id === option.id)?.assumption;
      return <div className="stat" key={option.id}>
        <span className="stat-name"><i style={{ background: colors[index] }} />{option.name}</span>
        <span className="stat-value">{Math.round(option.targetHit * 100)}%</span>
        <span className="stat-label">{resultLabels.targetHit}</span>
        <dl>
          <div><dt>{resultLabels.range}</dt><dd title={metricValue(end.low, input.unit) + ' – ' + metricValue(end.high, input.unit)}>
            {compactValue(end.low, input.unit)} – {compactValue(end.high, input.unit)}</dd></div>
          {assumption && <div><dt>{resultLabels.noChange}</dt><dd>{noChangeValue(assumption)}</dd></div>}
        </dl>
      </div>;
    })}
  </div>;
}

/** Baseline · target · horizon, in one quiet line. */
export function ChartMeta({ input }: { input: DecisionInput }) {
  return <p className="chart-meta">Baseline <strong>{metricValue(input.baseline, input.unit)}</strong><span />
    Target <strong>{metricValue(input.target, input.unit)}</strong><span />{input.horizon}-month horizon</p>;
}
