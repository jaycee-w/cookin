'use client';

import { coverageLabels, itemCoverage } from '@/shared/source-health';
import { External } from '@/frontend/common/icons';
import { formatLabels, shortDate, type Update } from './source-types';

const statusLabels = { new: 'New', reviewed: 'Reviewed', attached: 'Added as evidence', dismissed: 'Dismissed' } as const;

export type UpdateActions = {
  onReviewImpact: (update: Update) => void;
  onAddEvidence: (update: Update) => void;
  onDismiss: (update: Update) => void;
};

/** One update for one decision: what changed, why it matched, where it came from, what to do. */
export function UpdateCard({ update, status, showDecision, busy, actions }: {
  update: Update; status: Update['status']; showDecision?: boolean; busy?: boolean; actions: UpdateActions;
}) {
  const coverage = itemCoverage(update);
  const headlineOnly = coverage === 'headline';
  const first = update.excerpts[0];
  return <li className="update-card" data-status={status}>
    <div className="update-card-head">
      <strong>{update.title}</strong>
      {status !== 'new' && <span className="inline-label">{statusLabels[status]}</span>}
    </div>
    {first && <p className="update-snippet">{first.text.slice(0, 280)}{first.text.length > 280 ? '…' : ''}</p>}
    {update.triage
      ? <p className="update-why"><span className="inline-label">AI note</span> {update.triage.note}</p>
      : <p className="update-why"><span className="inline-label">Matched</span> {update.matchTerms.length ? update.matchTerms.join(' · ') : 'this source’s settings'}</p>}
    <p className="caption update-meta">
      {update.watchTitle ?? 'Source'}{update.watchFormat ? ' · ' + formatLabels[update.watchFormat] : ''}
      {update.publishedAt ? ' · ' + shortDate(update.publishedAt) : ''}{first ? ' · ' + first.locator : ''} · {coverageLabels[coverage]}
      {update.origin.startsWith('https://') && <> · <a href={update.origin} target="_blank" rel="noreferrer">Open original <External size={12} /></a></>}
    </p>
    {showDecision && <p className="caption">For: {update.decisionQuestion}</p>}
    {headlineOnly && <p className="caption">Headline only. Open the original and add supporting text before using it as evidence.</p>}
    <div className="actions">
      {!headlineOnly && <button type="button" className={'button small ' + (status === 'new' ? 'primary' : 'outline')} disabled={busy}
        onClick={() => actions.onReviewImpact(update)}>Review impact</button>}
      {!headlineOnly && status !== 'attached' && <button type="button" className="button outline small" disabled={busy} onClick={() => actions.onAddEvidence(update)}>Add as evidence</button>}
      {(status === 'new' || status === 'reviewed') && <button type="button" className="button quiet small" disabled={busy} onClick={() => actions.onDismiss(update)}>Dismiss</button>}
    </div>
  </li>;
}
