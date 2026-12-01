'use client';

import { UPDATE_WINDOW_DAYS } from '@/shared/source-health';
import type { DecisionCheck } from './source-types';

/** Why nothing matched, in the terms the refresh pipeline actually uses (`source-match.ts`). */
const NO_MATCH = 'No recent item matches this decision yet. An item matches when it mentions one of the source’s topics or, ' +
  'for a source without topics, a word from this decision’s question, metric or option names. Items published more than ' +
  UPDATE_WINDOW_DAYS + ' days ago are skipped. New items are checked on the source’s schedule.';

const plural = (count: number, one: string, many = one + 's') => count + ' ' + (count === 1 ? one : many);

/** The result of checking a decision's sources: what each one read and what matched this decision. */
export function SourceCheckSummary({ check }: { check: DecisionCheck }) {
  const live = check.updates.filter(update => update.status !== 'dismissed');
  const ready = check.checked.some(source => source.result.status === 'ready');
  if (!check.checked.length) return <p className="caption" role="status">This decision does not follow a source yet.</p>;
  return <div className="source-check" role="status">
    <ul>{check.checked.map(({ id, title, result }) => {
      const matches = live.filter(update => update.watchId === id).length;
      return <li key={id}><strong>{title}</strong> · {result.status === 'ready'
        ? plural(result.items, 'item') + ' read' + (result.newItems ? ' (' + result.newItems + ' new)' : '') + ' · ' +
          plural(matches, 'update') + ' for this decision'
        : result.status === 'failed' ? 'Check failed: ' + result.error
        : 'Another check of this source is running. Try again in a few minutes.'}</li>;
    })}</ul>
    {ready && !live.length && <p className="caption">{NO_MATCH}</p>}
    {check.remaining > 0 && <p className="caption">{plural(check.remaining, 'more source')} not checked this time. Choose Check now again for the rest; active sources are also checked on their schedule.</p>}
  </div>;
}
