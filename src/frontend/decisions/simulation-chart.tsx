'use client';

import { useEffect, useRef, useState } from 'react';
import type { TopLevelSpec } from 'vega-lite';
import { defaultChart, type ChartPreset, type DecisionInput, type Evidence } from '@/shared/decision-schema';
import { ENGINE_VERSION, metricValue, type Simulation } from '@/shared/simulation';
import { ForecastBasis } from './forecast-basis';
import { riskExplanation } from '@/shared/forecast-provenance';

export function SimulationChart({ input, result, preset = defaultChart, preview = false }: {
  input: DecisionInput; result: Simulation; preset?: ChartPreset; preview?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const endValues = result.options.flatMap(option => option.series.flatMap(p => [p.low, p.high]));
    const lower = Math.min(input.target, ...endValues, ...result.statusQuo.map(p => p.value));
    const upper = Math.max(input.target, ...endValues, ...result.statusQuo.map(p => p.value));
    const padding = (upper - lower || Math.max(1, Math.abs(upper) * 0.1)) * 0.13;
    const color = {
      field: 'option', type: 'nominal' as const,
      scale: { domain: result.options.map(o => o.name), range: preset.colors },
      legend: null,
    };
    const x = { field: 'month', type: 'quantitative', axis: { title: null, tickMinStep: 1, labelExpr: "datum.value === 0 ? 'Now' : 'M' + datum.value", grid: false } };
    const scale = { domain: [lower - padding, upper + padding], nice: false, zero: false };
    const unitFormat = input.unit === 'USD' ? '$.3s' : '~s';
    const y = { type: 'quantitative', scale, axis: { title: null, format: unitFormat, tickCount: 5 } };
    const rows = result.options.flatMap(o => o.series.map(p => ({ ...p, option: o.name })));
    const points = result.options.flatMap(o => {
      const point = o.series.at(-1);
      return point ? [{ ...point, option: o.name }] : [];
    });
    const config = {
      background: 'transparent',
      view: { stroke: 'transparent' },
      axis: { labelColor: '#5b6862', labelFont: 'system-ui', labelFontSize: 11, labelPadding: 9, gridColor: '#e1e8e4', domain: false, tickColor: 'transparent' },
    };
    const base = { width: 'container', height: preview ? 200 : 245, autosize: { type: 'fit', contains: 'padding' }, config };
    const spec = (preset.view === 'comparison'
      ? {
        ...base,
        data: { values: result.options.map(o => ({ option: o.name, chance: o.targetHit })) },
        mark: { type: 'bar', cornerRadiusEnd: 5, size: 21, tooltip: { content: 'data' } },
        encoding: {
          x: { field: 'chance', type: 'quantitative', scale: { domain: [0, 1] }, axis: { format: '.0%', title: 'Simulated target hit rate' } },
          y: { field: 'option', type: 'nominal', sort: null, axis: { title: null, labelLimit: 145 } },
          color,
        },
      }
      : {
        ...base,
        layer: [
          { data: { values: rows }, mark: { type: 'area', opacity: 0.11 }, encoding: { x, y: { ...y, field: 'low' }, y2: { field: 'high' }, color } },
          { data: { values: [{ target: input.target }] }, mark: { type: 'rule', color: '#87938b', strokeDash: [2, 4] }, encoding: { y: { ...y, field: 'target' } } },
          { data: { values: result.statusQuo }, mark: { type: 'line', color: '#727e76', strokeDash: [5, 4] }, encoding: { x, y: { ...y, field: 'value' } } },
          { data: { values: rows }, mark: { type: 'line', strokeWidth: 2.75 }, encoding: { x, y: { ...y, field: 'median' }, color } },
          { data: { values: points }, mark: { type: 'point', size: 53, filled: true, opacity: 1 }, encoding: {
            x, y: { ...y, field: 'median' }, color,
            shape: { field: 'option', type: 'nominal', scale: { domain: result.options.map(o => o.name), range: preset.markers }, legend: null },
          } },
        ],
      }) as unknown as TopLevelSpec;

    Promise.all([import('vega'), import('vega-lite')]).then(([vega, { compile }]) => {
      if (cancelled) return;
      const view = new vega.View(vega.parse(compile(spec).spec), { renderer: 'canvas' }).initialize(element);
      dispose = () => { view.finalize(); };
      // Observe the chart container because workspace panels can resize without a window event.
      let previousWidth = 0;
      const observer = new ResizeObserver(([entry]) => {
        const width = Math.floor(entry.contentRect.width);
        if (width > 0 && previousWidth !== width) {
          previousWidth = width;
          void view.width(width).resize().runAsync().catch(() => {});
        }
      });
      observer.observe(element);
      const stop = dispose;
      dispose = () => { observer.disconnect(); stop(); };
      return view.runAsync();
    }).catch(() => { if (!cancelled) setFailed(true); });

    return () => { cancelled = true; dispose?.(); };
  }, [input, preset, preview, result]);

  return <div className="plot-frame">
    {failed && <p className="muted">The chart is unavailable. Values are shown in the comparison table.</p>}
    <div className="plot-canvas" ref={container} role="img" aria-label={input.metric + ' by option'} />
    <ul className="plot-legend" aria-label="Chart legend">
      {result.options.map((option, index) => <li key={option.id}>
        <i style={{ backgroundColor: preset.colors[index] }} />{option.name}
      </li>)}
      {preset.view === 'trend' && <li><i className="legend-dash" />Status quo trend</li>}
    </ul>
  </div>;
}

export function ResultTable({ input, result, evidence = [], restrictedSources = false }: {
  input: DecisionInput; result: Simulation; evidence?: Evidence[]; restrictedSources?: boolean;
}) {
  const [explained, setExplained] = useState<string>();
  const option = input.options.find(option => option.id === explained);
  const explain = (optionId: string, value: string, label: string) => <button type="button" className="result-source-value"
    aria-label={'Explain ' + label + ' ' + value + ' for ' + (input.options.find(option => option.id === optionId)?.name ?? 'option')}
    onClick={() => setExplained(optionId)}>{value}</button>;
  return <div className="stack"><div className="table-scroll"><table className="result-table">
    <caption>Month {input.horizon} estimates</caption>
    <thead><tr><th scope="col">Option</th><th scope="col">Median</th><th scope="col">80% simulated range</th><th scope="col">Target hit rate</th></tr></thead>
    <tbody>{result.options.map(option => {
      const end = option.series[input.horizon];
      return <tr key={option.id}>
        <th scope="row">{option.name}</th>
        <td>{explain(option.id, metricValue(end.median, input.unit), 'median')}</td>
        <td>{explain(option.id, metricValue(end.low, input.unit) + ' – ' + metricValue(end.high, input.unit), 'modeled range')}</td>
        <td>{explain(option.id, Math.round(option.targetHit * 100) + '%', 'target hit rate')}</td>
      </tr>;
    })}</tbody>
  </table></div>
    <p className="caption">Select any result value to inspect its source inputs, assumptions and calculation. Chart points use the same inputs.</p>
    {option && <section className="forecast-explanation stack" aria-label="How this result was calculated">
      <div className="simulate-context-row"><h3>{option.name} · calculation and sources</h3>
        <button type="button" className="plain" onClick={() => setExplained(undefined)}>Close details</button></div>
      <p>Without an additional effect, the month-{input.horizon} value is {metricValue(input.baseline, input.unit)} + {input.horizon} × {metricValue(input.monthlyTrend, input.unit)} ≈ {metricValue(input.baseline + input.horizon * input.monthlyTrend, input.unit)}. Displayed values are rounded; the calculation uses unrounded inputs.</p>
      <p>{riskExplanation(option.name, option.assumption, input.metric)}</p>
      <p>Otherwise, the extra effect is sampled from the low ({metricValue(option.assumption.low, input.unit)}), most likely ({metricValue(option.assumption.likely, input.unit)}) and high ({metricValue(option.assumption.high, input.unit)}) estimates. The effect builds gradually over the {input.horizon} months.</p>
      <p>The median is the middle simulated outcome. The displayed range contains the middle 80% of outcomes. The target hit rate is the share reaching {metricValue(input.target, input.unit)} or {input.direction === 'higher' ? 'higher' : 'lower'}. These are modeled outcomes, not measured company results.</p>
      <p className="caption">Cookin’ simulation method {ENGINE_VERSION} · {result.draws.toLocaleString('en-US')} scenarios per option.</p>
      <ForecastBasis input={input} evidence={evidence} optionId={option.id} restricted={restrictedSources} />
    </section>}
    {!option && <ForecastBasis input={input} evidence={evidence} compact restricted={restrictedSources} />}
  </div>;
}
