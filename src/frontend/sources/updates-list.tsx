'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { UpdateCard } from './update-card';
import type { Update } from './source-types';

/**
 * The update inbox, for the whole workspace (Sources → Updates) or for one
 * decision. New updates come first; reviewed ones stay available below.
 * By default, Review impact opens the decision with a Thinking chat prepared.
 */
export function UpdatesList({ workspace, updates, showDecision, onReviewImpact, onAttached, emptyText }: {
  workspace: string; updates: Update[]; showDecision?: boolean;
  /** Decision page: attach locally and prepare the chat instead of navigating. */
  onReviewImpact?: (update: Update) => Promise<void>;
  onAttached?: (update: Update) => void;
  emptyText: string;
}) {
  const router = useRouter();
  const { task, busy, error, notice, setNotice } = useTask();
  const [statuses, setStatuses] = useState<Record<string, Update['status']>>({});
  const key = (update: Update) => update.decisionId + ':' + update.id;
  const statusOf = (update: Update) => statuses[key(update)] ?? update.status;
  const fresh = updates.filter(update => statusOf(update) === 'new');
  const earlier = updates.filter(update => statusOf(update) !== 'new' && statusOf(update) !== 'dismissed');
  const dismissed = updates.length - fresh.length - earlier.length;
  const mark = (update: Update, status: Update['status']) => setStatuses(previous => ({ ...previous, [key(update)]: status }));

  const actions = {
    onReviewImpact: (update: Update) => void task(async () => {
      if (onReviewImpact) { await onReviewImpact(update); mark(update, 'attached'); return; }
      await workspaceRequest(workspace, { action: 'review-impact', decision: update.decisionId, evidence: update.id });
      router.push('/workspace/' + workspace + '/decisions/' + update.decisionId + '?review=' + update.id);
    }),
    onAddEvidence: (update: Update) => void task(async () => {
      await workspaceRequest(workspace, { action: 'review-signal', decision: update.decisionId, evidence: update.id, status: 'attached' });
      mark(update, 'attached');
      onAttached?.(update);
      setNotice('Added as evidence. Preview the simulation again to use it.');
      router.refresh();
    }),
    onDismiss: (update: Update) => void task(async () => {
      await workspaceRequest(workspace, { action: 'dismiss-update', decision: update.decisionId, evidence: update.id });
      mark(update, 'dismissed');
      setNotice('Dismissed. Nothing in the decision changed.');
      router.refresh();
    }),
  };
  const list = (items: Update[]) => <ul className="update-list">{items.map(update =>
    <UpdateCard key={key(update)} update={update} status={statusOf(update)} showDecision={showDecision} busy={busy} actions={actions} />)}</ul>;

  return <div className="stack">
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {fresh.length ? list(fresh) : <p className="empty">{emptyText}</p>}
    {earlier.length > 0 && <details className="evidence-box"><summary>Reviewed updates · {earlier.length}</summary>{list(earlier)}</details>}
    {dismissed > 0 && <p className="caption">{dismissed} dismissed {dismissed === 1 ? 'update is' : 'updates are'} hidden.</p>}
  </div>;
}
