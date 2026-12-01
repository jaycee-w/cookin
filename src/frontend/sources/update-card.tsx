'use client';

import { coverageLabels, itemCoverage } from '@/shared/source-health';
import { External } from '@/frontend/common/icons';
import { formatLabels, shortDate, type Update } from './source-types';

/**
 * Where an update stands for its decision. An update attached to the draft
 * (by Review impact or Add as evidence) is "in the draft" until a saved run
 * includes it; that run is then recorded as "Revised after" it.
 */
export function updateStage(update: Pick<Update, 'resultingRunId'>, status: Update['status']) {
  if (status === 'dismissed') return 'dismissed';
  if (update.resultingRunId) return 'revised';
  return status === 'attached' ? 'pending' : status;
}

const stageLabels = {
  new: '', reviewed: 'Reviewed', pending: 'In the draft · not in a saved run yet', revised: 'Revised a saved run', dismissed: 'Dismissed',
} as const;

export type UpdateActions = {
  onReviewImpact: (update: Update) => void;
  /** An update already in the draft: reopen its review without attaching it again. */
  onContinueReview: (update: Update) => void;
  onAddEvidence: (update: Update) => void;
  onDismiss: (update: Update) => void;
  onRestore: (update: Update) => void;
  /** Shows the run this update revised (on the decision page) or opens its decision. */
  onViewRun: (update: Update) => void;
};

/** One update for one decision: what changed, why it matched, where it came from, what to do. */
export function UpdateCard({ update, status, showDecision, busy, actions }: {
  update: Update; status: Update['status']; showDecision?: boolean; busy?: boolean; actions: UpdateActions;
}) {
  const coverage = itemCoverage(update);
  const headlineOnly = coverage === 'headline';
  const first = update.excerpts[0];
  const stage = updateStage(update, status);
  return <li className="update-card" data-status={status} data-stage={stage}>
    <div className="update-card-head">
      <strong>{update.title}</strong>
      {stage !== 'new' && <span className="inline-label">{stageLabels[stage]}</span>}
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
    {stage === 'pending' && <p className="caption">Preview and save a simulation with it to record that run as revised after this update.</p>}
    <div className="actions">
      {stage === 'revised' && <button type="button" className="button outline small" disabled={busy}
        onClick={() => actions.onViewRun(update)}>View revised run</button>}
      {!headlineOnly && stage !== 'revised' && stage !== 'dismissed' && <button type="button" className="button small primary" disabled={busy}
        onClick={() => stage === 'pending' ? actions.onContinueReview(update) : actions.onReviewImpact(update)}>
        {stage === 'pending' ? 'Continue review' : 'Review impact'}</button>}
      {!headlineOnly && (stage === 'new' || stage === 'reviewed') && <button type="button" className="button outline small" disabled={busy} onClick={() => actions.onAddEvidence(update)}>Add as evidence</button>}
      {(status === 'new' || status === 'reviewed') && stage !== 'revised' && <button type="button" className="button quiet small" disabled={busy} onClick={() => actions.onDismiss(update)}>Dismiss</button>}
      {stage === 'dismissed' && <button type="button" className="button quiet small" disabled={busy} onClick={() => actions.onRestore(update)}>Restore</button>}
    </div>
  </li>;
}
