'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { UpdateCard, updateStage, type UpdateActions } from './update-card';
import type { Update } from './source-types';

/**
 * The update inbox, for the whole workspace (Sources → Updates) or for one
 * decision. New updates come first, then updates still waiting for a saved
 * run; updates that revised a run and dismissed ones are folded below.
 * By default, Review impact opens the decision with a Thinking chat prepared.
 */
export function UpdatesList({ workspace, updates, showDecision, onReviewImpact, onContinueReview, onAttached, onViewRun, emptyText, compact }: {
  workspace: string; updates: Update[]; showDecision?: boolean;
  /** Decision page: attach locally and prepare the chat instead of navigating. */
  onReviewImpact?: (update: Update) => Promise<void>;
  /** Decision page: reopen the review of an update already in the draft. */
  onContinueReview?: (update: Update) => void;
  onAttached?: (update: Update) => void;
  /** Decision page: show the revised run instead of opening the decision. */
  onViewRun?: (update: Update) => void;
  emptyText: string;
  /** The decision page's summary card: at most `limit` new updates, nothing folded. */
  compact?: { limit: number; onShowAll: () => void };
}) {
  const router = useRouter();
  const { task, busy, error, notice, setNotice } = useTask();
  // Statuses changed here, until the server's list catches up. Any change in
  // that list (this action's refresh, an action in another list on the page)
  // drops them, so they can never mask a newer server state.
  const basis = updates.map(update => update.decisionId + ':' + update.id + ':' + update.status + ':' + (update.resultingRunId ?? '')).join('|');
  const [changed, setChanged] = useState<{ basis: string; statuses: Record<string, Update['status']> }>({ basis, statuses: {} });
  if (changed.basis !== basis) setChanged({ basis, statuses: {} });
  const statuses = changed.basis === basis ? changed.statuses : {};
  const key = (update: Update) => update.decisionId + ':' + update.id;
  const statusOf = (update: Update) => statuses[key(update)] ?? update.status;
  const stageOf = (update: Update) => updateStage(update, statusOf(update));
  const fresh = updates.filter(update => stageOf(update) === 'new');
  const open = updates.filter(update => ['pending', 'reviewed'].includes(stageOf(update)));
  const revised = updates.filter(update => stageOf(update) === 'revised');
  const dismissed = updates.filter(update => stageOf(update) === 'dismissed');
  // Recorded against the list this action started from; if the list already moved on, it is ignored.
  const mark = (update: Update, status: Update['status']) => setChanged(previous =>
    previous.basis === basis ? { basis, statuses: { ...previous.statuses, [key(update)]: status } } : previous);
  const decisionPage = (update: Update) => '/workspace/' + workspace + '/decisions/' + update.decisionId;

  const actions: UpdateActions = {
    onReviewImpact: update => void task(async () => {
      if (onReviewImpact) { await onReviewImpact(update); mark(update, 'attached'); return; }
      await workspaceRequest(workspace, { action: 'review-impact', decision: update.decisionId, evidence: update.id });
      router.push(decisionPage(update) + '?review=' + update.id);
    }),
    // Already in the draft: no second review-impact, which would also reset "Allow AI to read".
    onContinueReview: update => {
      if (onContinueReview) onContinueReview(update);
      else router.push(decisionPage(update) + '?review=' + update.id);
    },
    onAddEvidence: update => void task(async () => {
      await workspaceRequest(workspace, { action: 'review-signal', decision: update.decisionId, evidence: update.id, status: 'attached' });
      mark(update, 'attached');
      onAttached?.(update);
      setNotice('Added as evidence. Preview and save the simulation to use it.');
      router.refresh();
    }),
    onDismiss: update => void task(async () => {
      await workspaceRequest(workspace, { action: 'dismiss-update', decision: update.decisionId, evidence: update.id });
      mark(update, 'dismissed');
      setNotice('Dismissed. Nothing in the decision changed.');
      router.refresh();
    }),
    onRestore: update => void task(async () => {
      await workspaceRequest(workspace, { action: 'restore-update', decision: update.decisionId, evidence: update.id });
      mark(update, 'new');
      setNotice('Restored as a new update.');
      router.refresh();
    }),
    onViewRun: update => {
      if (onViewRun) onViewRun(update);
      else if (update.resultingRunId) router.push(decisionPage(update) + '?run=' + update.resultingRunId);
    },
  };
  const list = (items: Update[]) => <ul className="update-list">{items.map(update =>
    <UpdateCard key={key(update)} update={update} status={statusOf(update)} showDecision={showDecision} busy={busy} actions={actions} />)}</ul>;
  const shown = compact ? fresh.slice(0, compact.limit) : fresh;
  const hidden = fresh.length - shown.length;

  return <div className="stack">
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {shown.length ? list(shown) : !open.length && <p className="empty">{emptyText}</p>}
    {compact && hidden > 0 && <div><button type="button" className="text-button" onClick={compact.onShowAll}>
      {hidden} more new {hidden === 1 ? 'update' : 'updates'}</button></div>}
    {open.length > 0 && <section className="stack" aria-label="Updates not in a saved run yet">
      <h3 className="update-group">Not in a saved run yet · {open.length}</h3>{list(open)}</section>}
    {!compact && revised.length > 0 && <details className="evidence-box"><summary>Revised a saved run · {revised.length}</summary>{list(revised)}</details>}
    {!compact && dismissed.length > 0 && <details className="evidence-box"><summary>Dismissed · {dismissed.length}</summary>{list(dismissed)}</details>}
  </div>;
}
