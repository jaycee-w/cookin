'use client';

import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { coverageLabels, healthLabels, sourceHealth } from '@/shared/source-health';
import { formatIcons, Refresh } from '@/frontend/common/icons';
import { dateTime, formatLabels, shortDate, type Source } from './source-types';

/** One followed source: what it captures, whether it is healthy, and when it is checked. */
export function SourceCard({ workspace, source, onEdit }: { workspace: string; source: Source; onEdit?: () => void }) {
  const router = useRouter();
  const { task, busy, error, notice, setNotice } = useTask();
  const health = sourceHealth(source);
  const sample = source.kind === 'sample';
  const coverage = source.coverage ? coverageLabels[source.coverage] : 'Coverage shown after the first check';
  const schedule = sample ? 'Checked on demand' : source.active ? (source.cadence === 'daily' ? 'Daily' : 'Weekly') : 'Paused';

  const FormatIcon = formatIcons[source.format];
  return <li className="source-card">
    <div className="source-card-head">
      <span className="format-badge"><FormatIcon size={14} />{sample ? 'Sample' : formatLabels[source.format]}</span>
      <strong>{source.locator.startsWith('https://') ? <a href={source.locator} target="_blank" rel="noreferrer">{source.title}</a> : source.title}</strong>
      <span className={'status-pill status-' + health}>{healthLabels[health]}</span>
    </div>
    <dl className="source-facts">
      <div><dt>Coverage</dt><dd>{coverage}</dd></div>
      <div><dt>Checks</dt><dd>{schedule}</dd></div>
      <div><dt>Items</dt><dd>{source.item_count}</dd></div>
      {source.topics.length > 0 && <div><dt>Topics</dt><dd>{source.topics.join(', ')}</dd></div>}
      <div><dt>AI</dt><dd>{source.analysis_allowed ? 'May read updates' : 'Does not read updates'}</dd></div>
    </dl>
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
      })}><Refresh size={14} />{busy ? 'Checking…' : 'Check now'}</button>
      {onEdit && !sample && <button type="button" className="plain" onClick={onEdit}>Edit</button>}
    </div>
    {notice && <p className="caption" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </li>;
}
