'use client';

import { useEffect, useRef } from 'react';
import { sampleDecision, sampleResult, sampleSeed } from '@/shared/packaging-sample';
import { drawEffects, metricValue } from '@/shared/simulation';
import { dataColors } from './data-colors';

/*
 * The hero: real seeded scenarios from the sample decision. Each line is one
 * simulated outcome, a straight path from today's value to its month-6 value
 * (the engine ramps every effect linearly over the horizon). Lines fan out
 * from "today", settle while each option's median draws in, then the fan
 * drifts slowly through the remaining draws. Reduced motion gets the settled
 * frame only.
 */

const VISIBLE = 72; // lines per option on screen at once
const FAN_MS = 1700;
const SETTLE_MS = 1100;
const DRIFT_EVERY_MS = 110;
const DRIFT_FADE_MS = 900;

/** One scenario on screen. `died` starts its fade-out once a newer draw replaces it. */
type Line = { option: number; value: number; born: number; died?: number };

const input = sampleDecision;
const horizonValue = input.baseline + input.monthlyTrend * input.horizon;
const optionDraws = input.options.map(option => drawEffects(option, sampleSeed).map(effect => horizonValue + effect));
const medians = sampleResult.options.map(option => option.series[input.horizon].median);
const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);

/** Value domain from the central 98% of all draws, so a few tails do not flatten the fan. */
function domain() {
  const all = optionDraws.flat().sort((a, b) => a - b);
  const low = Math.min(all[Math.floor(all.length * 0.01)], input.baseline, input.target);
  const high = Math.max(all[Math.floor(all.length * 0.99)], input.target);
  const pad = (high - low) * 0.12;
  return [low - pad, high + pad] as const;
}

export function HeroCanvas() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const styles = getComputedStyle(document.documentElement);
    const mono = styles.getPropertyValue('--font-plex-mono').trim() || 'ui-monospace, monospace';
    const ink = styles.getPropertyValue('--ink').trim() || '#0d0d0d';
    const ink2 = styles.getPropertyValue('--ink-2').trim() || '#4b4a46';
    const hairline = styles.getPropertyValue('--hairline-strong').trim() || '#d3d0c8';
    const [low, high] = domain();
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = false;
    let started = 0;
    let lastDrift = 0;
    const cursor = input.options.map(() => VISIBLE); // next unseen draw per option
    let lines: Line[] = input.options.flatMap((_, option) =>
      optionDraws[option].slice(0, VISIBLE).map((value, index) => ({ option, value, born: index * (FAN_MS / VISIBLE) * 0.7 + option * 90 })));

    // Room on the right for the widest median label (value above, option name below).
    context.font = '400 11px ' + mono;
    const labelWidth = Math.max(...input.options.map(option => context.measureText(option.name).width), 90);
    const layout = () => {
      const wide = width >= 640;
      return { left: wide ? 88 : 16, right: wide ? labelWidth + 40 : 20, top: 32, bottom: 36, wide };
    };
    const y = (value: number, box: ReturnType<typeof layout>) => box.top + (1 - (value - low) / (high - low)) * (height - box.top - box.bottom);

    function resize() {
      const rect = element!.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      element!.width = Math.round(width * ratio);
      element!.height = Math.round(height * ratio);
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    function draw(now: number) {
      const box = layout();
      const x0 = box.left;
      const x1 = width - box.right;
      const elapsed = reduced ? Infinity : now - started;
      const settle = easeOut((elapsed - FAN_MS) / SETTLE_MS);
      context!.clearRect(0, 0, width, height);

      // Target line and axis labels
      const targetY = y(input.target, box);
      context!.save();
      context!.strokeStyle = hairline;
      context!.setLineDash([3, 5]);
      context!.beginPath(); context!.moveTo(x0, targetY); context!.lineTo(x1, targetY); context!.stroke();
      context!.restore();
      context!.font = '500 11px ' + mono;
      context!.fillStyle = ink2;
      context!.textBaseline = 'middle';
      if (box.wide) {
        context!.textAlign = 'right';
        context!.fillText('TARGET', x0 - 14, targetY - 7);
        context!.fillText(metricValue(input.target, input.unit), x0 - 14, targetY + 8);
        context!.fillText('TODAY', x0 - 14, y(input.baseline, box) - 7);
        context!.fillText(metricValue(input.baseline, input.unit), x0 - 14, y(input.baseline, box) + 8);
      }
      context!.textAlign = 'left';
      context!.fillText('Today', x0, height - 14);
      context!.textAlign = 'right';
      context!.fillText('Month ' + input.horizon, x1, height - 14);

      // Scenario lines
      const startY = y(input.baseline, box);
      context!.lineWidth = 1;
      for (const line of lines) {
        const age = elapsed - line.born;
        if (age <= 0) continue;
        const grow = easeOut(age / 900);
        // Fan lines dim as the medians settle; drift lines fade in, and fade out once replaced.
        const fadeIn = line.born > FAN_MS ? Math.min(age / DRIFT_FADE_MS, 1) : 1;
        const fadeOut = line.died === undefined ? 1 : Math.max(0, 1 - (elapsed - line.died) / DRIFT_FADE_MS);
        const alpha = (0.2 - 0.12 * settle) * fadeIn * fadeOut;
        if (alpha <= 0.005) continue;
        const endX = x0 + (x1 - x0) * grow;
        const endY = startY + (y(line.value, box) - startY) * grow;
        context!.strokeStyle = dataColors[line.option];
        context!.globalAlpha = alpha;
        context!.beginPath(); context!.moveTo(x0, startY); context!.lineTo(endX, endY); context!.stroke();
      }
      context!.globalAlpha = 1;

      // Medians and their labels
      if (settle > 0) {
        const ends = medians.map((value, option) => ({ option, y: y(value, box) }));
        // Two-line labels: keep them at least 32 px apart.
        const placed = [...ends].sort((a, b) => a.y - b.y);
        for (let index = 1; index < placed.length; index++) placed[index].y = Math.max(placed[index].y, placed[index - 1].y + 32);
        for (const { option } of ends) {
          const endY = y(medians[option], box);
          const reach = x0 + (x1 - x0) * settle;
          context!.strokeStyle = dataColors[option];
          context!.lineWidth = 2;
          context!.beginPath(); context!.moveTo(x0, startY); context!.lineTo(reach, startY + (endY - startY) * settle); context!.stroke();
          context!.globalAlpha = settle;
          context!.fillStyle = dataColors[option];
          context!.beginPath(); context!.arc(x1, endY, 3.5, 0, Math.PI * 2); context!.fill();
          if (box.wide) {
            const labelY = placed.find(item => item.option === option)!.y;
            context!.fillStyle = ink;
            context!.textAlign = 'left';
            context!.font = '500 12px ' + mono;
            context!.fillText(metricValue(medians[option], input.unit), x1 + 14, labelY - 7);
            context!.fillStyle = ink2;
            context!.font = '400 11px ' + mono;
            context!.fillText(input.options[option].name, x1 + 14, labelY + 8);
          }
          context!.globalAlpha = 1;
        }
      }
      context!.fillStyle = ink;
      context!.beginPath(); context!.arc(x0, startY, 3.5, 0, Math.PI * 2); context!.fill();
    }

    function tick(now: number) {
      if (!running) return;
      const elapsed = now - started;
      // Drift: once settled, swap in the next real draw for one option at a time.
      if (elapsed > FAN_MS + SETTLE_MS && now - lastDrift > DRIFT_EVERY_MS) {
        lastDrift = now;
        const option = Math.floor((now / DRIFT_EVERY_MS) % input.options.length);
        const value = optionDraws[option][cursor[option] % optionDraws[option].length];
        cursor[option]++;
        lines.push({ option, value, born: elapsed });
        const living = lines.filter(line => line.option === option && line.died === undefined);
        if (living.length > VISIBLE) living[0].died = elapsed;
        lines = lines.filter(line => line.died === undefined || elapsed - line.died < DRIFT_FADE_MS);
      }
      draw(now);
      frame = requestAnimationFrame(tick);
    }

    function start() {
      if (running || reduced) return;
      running = true;
      if (!started) started = performance.now();
      frame = requestAnimationFrame(tick);
    }
    function stop() { running = false; cancelAnimationFrame(frame); }

    resize();
    draw(performance.now());
    const resizer = new ResizeObserver(() => { resize(); draw(performance.now()); });
    resizer.observe(element);
    const visibility = new IntersectionObserver(([entry]) => entry.isIntersecting && !document.hidden ? start() : stop(), { threshold: 0.05 });
    visibility.observe(element);
    const onVisibility = () => document.hidden ? stop() : start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); resizer.disconnect(); visibility.disconnect(); document.removeEventListener('visibilitychange', onVisibility); };
  }, []);

  return <canvas ref={canvas} className="hero-canvas" role="img"
    aria-label={'Simulated monthly recurring revenue paths for three options over ' + input.horizon + ' months. Medians: ' +
      input.options.map((option, index) => option.name + ' ' + metricValue(medians[index], input.unit)).join(', ') + '.'} />;
}
