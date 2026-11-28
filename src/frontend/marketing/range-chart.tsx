'use client';

import { useEffect, useRef, useState } from 'react';
import type { DecisionInput } from '@/shared/decision-schema';
import { metricValue, type Simulation } from '@/shared/simulation';
import { dataColors } from './data-colors';

const HEIGHT = 300;
const PAD = { top: 16, right: 16, bottom: 32, left: 64 };

/** Compact value labels for axes: $1.05M, $980k. */
function short(value: number, unit: string) {
  const prefix = unit === 'USD' ? '$' : '';
  const abs = Math.abs(value);
  const text = abs >= 1e6 ? (value / 1e6).toFixed(2) + 'M' : abs >= 1e3 ? Math.round(value / 1e3) + 'k' : String(Math.round(value));
  return prefix + text + (unit === 'USD' ? '' : unit === '%' ? '%' : '');
}

/**
 * A lightweight SVG of the engine's output: each option's middle-80% band and
 * median by month, the status-quo trend and the target. Drawn at the real
 * pixel width so labels stay readable on phones.
 */
export function RangeChart({ input, result }: { input: DecisionInput; result: Simulation }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.floor(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const values = [input.target, ...result.statusQuo.map(point => point.value),
    ...result.options.flatMap(option => option.series.flatMap(point => [point.low, point.high]))];
  const span = Math.max(...values) - Math.min(...values) || 1;
  const low = Math.min(...values) - span * 0.08;
  const high = Math.max(...values) + span * 0.08;
  const x = (month: number) => PAD.left + (month / input.horizon) * (width - PAD.left - PAD.right);
  const y = (value: number) => PAD.top + (1 - (value - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);
  const line = (points: [number, number][]) => points.map(([px, py], index) => (index ? 'L' : 'M') + px.toFixed(1) + ' ' + py.toFixed(1)).join(' ');

  return <div ref={frame}>
    <svg className="range-chart" width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img"
      aria-label={input.metric + ' by month: middle 80% range and median for each option'}>
      <line x1={PAD.left} x2={width - PAD.right} y1={y(input.target)} y2={y(input.target)} stroke="var(--hairline-strong)" strokeDasharray="3 5" />
      <text x={PAD.left - 10} y={y(input.target) + 4} textAnchor="end">{short(input.target, input.unit)}</text>
      <text x={PAD.left - 10} y={y(input.baseline) + 4} textAnchor="end">{short(input.baseline, input.unit)}</text>
      <text x={PAD.left + 6} y={y(input.target) - 8}>Target</text>
      {result.options.map((option, index) => {
        const band = line([...option.series.map(point => [x(point.month), y(point.high)] as [number, number]),
          ...[...option.series].reverse().map(point => [x(point.month), y(point.low)] as [number, number])]) + ' Z';
        return <path key={option.id + ':band'} className="band" d={band} fill={dataColors[index]} fillOpacity={0.07}
          stroke={dataColors[index]} strokeOpacity={0.35} strokeWidth={1} />;
      })}
      <path d={line(result.statusQuo.map(point => [x(point.month), y(point.value)]))} fill="none" stroke="var(--ink-3)" strokeDasharray="4 4" strokeWidth={1.25} />
      {result.options.map((option, index) => <g key={option.id}>
        <path className="median" d={line(option.series.map(point => [x(point.month), y(point.median)]))} stroke={dataColors[index]} />
        <circle cx={x(input.horizon)} cy={y(option.series[input.horizon].median)} r={3.5} fill={dataColors[index]} />
      </g>)}
      <text x={PAD.left} y={HEIGHT - 8}>Today</text>
      <text x={width - PAD.right} y={HEIGHT - 8} textAnchor="end">Month {input.horizon}</text>
    </svg>
    <ul className="plot-legend" aria-label="Chart legend">
      {result.options.map((option, index) => <li key={option.id}><i style={{ background: dataColors[index] }} />{option.name}</li>)}
      <li><i className="legend-dash" />Status quo trend</li>
      <li className="sr-only">Target {metricValue(input.target, input.unit)}</li>
    </ul>
  </div>;
}
