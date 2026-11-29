/**
 * Plain-language names for simulation results. Pages import them through
 * `frontend/common/result-copy.ts`; exports (the Datawrapper CSV and chart
 * title) import them here, so every surface uses the same words.
 */
export const resultLabels = {
  targetHit: 'Chance of hitting target',
  range: 'Likely range (80%)',
  noChange: 'Chance it changes nothing',
  median: 'Median',
} as const;
