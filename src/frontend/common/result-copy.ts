import type { Assumption } from '@/shared/decision-schema';

/**
 * Plain-language names for simulation results and the AI permission, used by
 * every page. The model-facing vocabulary in `src/shared/` stays unchanged
 * ("chance of no additional impact"), so prompts and saved records keep their
 * meaning; `plainCopy()` translates it where those messages reach a person.
 */
export const resultLabels = {
  targetHit: 'Chance of hitting target',
  range: 'Likely range (80%)',
  noChange: 'Chance it changes nothing',
  median: 'Median',
} as const;

/** The one name for the per-file and per-source AI permission. */
export const AI_PERMISSION = 'Allow AI to read';

/** "18%", or "Not applicable" when every extra effect is zero (the option always follows the status quo). */
export function noChangeValue(assumption: Assumption) {
  if (assumption.low === 0 && assumption.likely === 0 && assumption.high === 0) return 'Not applicable';
  return Number.isFinite(assumption.risk) ? assumption.risk + '%' : 'Not supplied';
}

/** Translates model-facing labels in readiness and validation messages into the product's words. */
export function plainCopy(message: string) {
  return message.replace(/[Cc]hance of no additional impact/g, match => match[0] === 'C' ? 'Chance it changes nothing' : 'chance it changes nothing');
}

/** Short figures for summary tiles: $1.02M, 18.5k accounts. Tables keep full precision. */
export function compactValue(value: number, unit: string) {
  const number = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
  if (unit === 'USD') return (value < 0 ? '−$' : '$') + number.replace('-', '');
  if (unit === '%') return number + '%';
  return number + ' ' + unit;
}
