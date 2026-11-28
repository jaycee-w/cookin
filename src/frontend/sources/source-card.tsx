'use client';

import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { coverageLabels, healthLabels, sourceHealth } from '@/shared/source-health';
import { dateTime, formatLabels, shortDate, type Source } from './source-types';

/** One followed source: what it captures, whether it is healthy, and when it is checked. */
export function SourceCard({ workspace, source, onEdit }: { workspace: string; source: Source; onEdit?: () => void }) {
  const router = useRouter();
  const { task, busy, error, notice, setNotice } = useTask();
  const health = sourceHealth(source);
  const sample = source.kind === 'sample';
  const coverage = source.coverage ? coverageLabels[source.coverage] : 'Coverage shown after the first check';
  const schedule = sample ? 'Checked on demand' : source.active ? (source.cadence === 'daily' ? 'Daily' : 'Weekly') : 'Paused';

  return <li className="source-card">
    <div className="source-card-head">
      <span className="format-badge">{sample ? 'Sample' : formatLabels[source.format]}</span>
      <strong>{source.locator.startsWith('https://') ? <a href={source.locator} target="_blank" rel="noreferrer">{source.title}</a> : source.title}</strong>
      <span className={'status-pill status-' + health}>{healthLabels[health]}</span>
    </div>
    <p className="caption">{coverage} · {schedule} · {source.item_count} {source.item_count === 1 ? 'item' : 'items'} captured
      {source.topics.length ? ' · Topics: ' + source.topics.join(', ') : ''}{source.analysis_allowed ? ' · Cookin AI may read updates' : ''}</p>
    <p className="caption">Last checked {dateTime(source.last_checked_at) || 'never'}
      {source.active && !sample ? ' · Next check ' + dateTime(source.next_refresh_at) : ''}
      {source.latest_item_at ? ' · Newest item ' + shortDate(source.latest_item_at) : ''}</p>
    {health === 'failing' && <p className="warning">{source.last_error ?? 'The last check failed.'} Retrying after {dateTime(source.next_refresh_at)}.</p>}
    {health === 'stale' && <p className="warning">No successful check since {shortDate(source.last_success_at)}. Scheduled checks are not keeping up.</p>}
    {health === 'quiet' && <p className="caption">Checks succeed, but nothing new was published recently.</p>}
    <div className="actions">
      <button type="button" className="button outline small" disabled={busy} onClick={() => void task(async () => {
        const output = await workspaceRequest<{ immediate: boolean }>(workspace, { action: 'refresh-watch', id: source.id });
        setNotice(output.immediate ? 'Check finished.' : 'Check queued. Reload in a moment to see the result.');
        router.refresh();
      })}>{busy ? 'Checking…' : 'Check now'}</button>
      {onEdit && !sample && <button type="button" className="plain" onClick={onEdit}>Edit</button>}
    </div>
    {notice && <p className="caption" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </li>;
}
