import type { Assumption, DecisionInput } from './decision-schema';

export const ENGINE_VERSION = '1';
export const DRAW_COUNT = 1500;

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function optionSeed(seed: number, optionId: string) {
  return Array.from(optionId).reduce((hash, character) => {
    return Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }, seed);
}

function sampleEffect(value: Assumption, draw: number) {
  const { low, likely, high } = value;
  if (low === high) return low;
  const width = high - low;
  return draw < (likely - low) / width
    ? low + Math.sqrt(draw * width * (likely - low))
    : high - Math.sqrt((1 - draw) * width * (high - likely));
}

/**
 * The month-horizon extra effect of every simulated scenario for one option,
 * in draw order. `simulate()` sorts these; the landing page animates them.
 */
export function drawEffects(option: DecisionInput['options'][number], seed: number) {
  const draw = random(optionSeed(seed, option.id));
  return Array.from({ length: DRAW_COUNT }, () => {
    // Draw both variables for every trial so editing risk preserves the random stream.
    const execution = draw();
    const effect = sampleEffect(option.assumption, draw());
    return execution < option.assumption.risk / 100 ? 0 : effect;
  });
}

export function simulate(input: DecisionInput, seed: number) {
  const statusQuo = Array.from({ length: input.horizon + 1 }, (_, month) => ({
    month,
    value: input.baseline + input.monthlyTrend * month,
  }));
  const reachesTarget = (value: number) => input.direction === 'higher'
    ? value >= input.target
    : value <= input.target;

  const options = input.options.map(option => {
    const effects = drawEffects(option, seed).sort((a, b) => a - b);
    const valueAt = (month: number, effect: number) =>
      statusQuo[month].value + effect * month / input.horizon;
    const series = statusQuo.map(({ month }) => ({
      month,
      low: valueAt(month, effects[Math.floor((DRAW_COUNT - 1) * 0.1)]),
      median: valueAt(month, effects[Math.floor((DRAW_COUNT - 1) * 0.5)]),
      high: valueAt(month, effects[Math.floor((DRAW_COUNT - 1) * 0.9)]),
    }));
    return {
      id: option.id,
      name: option.name,
      targetHit: effects.filter(effect => reachesTarget(valueAt(input.horizon, effect))).length / DRAW_COUNT,
      series,
    };
  });
  return { statusQuo, options, draws: DRAW_COUNT };
}

export type Simulation = ReturnType<typeof simulate>;

export function metricValue(value: number, unit: string) {
  if (unit === 'USD') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency: 'USD', maximumFractionDigits: 0,
    }).format(value);
  }
  if (unit === '%') return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value) + '%';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value) + ' ' + unit;
}

export function horizonDate(date: Date | string, months: number) {
  const due = new Date(date);
  const day = due.getUTCDate();
  due.setUTCDate(1);
  due.setUTCMonth(due.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate();
  due.setUTCDate(Math.min(day, lastDay));
  return due.toISOString().slice(0, 10);
}
