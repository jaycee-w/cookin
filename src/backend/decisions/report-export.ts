import { resultLabels } from '../../shared/result-labels';
import type { Run } from './decision-records';

/** Title of the unpublished Datawrapper chart created from a saved run. */
export const CHART_TITLE = 'Cookin’ · Simulated ' + resultLabels.targetHit.toLowerCase() + ' (%)';

/** Quotes a CSV cell and defuses spreadsheet formulas (a leading =, +, @ or -). */
function csvCell(value: string) {
  const plain = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + plain.replace(/"/g, '""') + '"';
}

/** The aggregate table uploaded to Datawrapper: one row per option, in percent with one decimal. */
export function chartCsv(run: Pick<Run, 'result'>) {
  const table = ['Option,' + resultLabels.targetHit + ' (%)'];
  for (const option of run.result?.options ?? []) table.push(csvCell(option.name) + ',' + (Math.round(option.targetHit * 1000) / 10));
  return table.join('\n');
}
