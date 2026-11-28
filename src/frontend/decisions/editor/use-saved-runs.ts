'use client';

import { useEffect, useState } from 'react';
import type { Run } from '@/backend/decisions/decision-records';
import { workspaceRequest } from '@/frontend/common/workspace-client';

/**
 * Saved runs for this decision: which one is shown, which earlier run it is
 * compared with, the prior run a revision builds on, and the legacy
 * background estimate (demo "Review impact"), polled while it runs.
 */
export function useSavedRuns({ workspace, runs, reviewing, onNotice }: {
  workspace: string; runs: Run[];
  /** Opened from "Review impact": the next save revises the latest run. */
  reviewing: boolean;
  onNotice: (message: string) => void;
}) {
  const latestRun = runs.find(item => item.status === 'complete');
  const [liveRuns, setRuns] = useState(runs);
  const [runId, setRunId] = useState(latestRun?.id ?? '');
  const [prior, setPrior] = useState(reviewing ? latestRun?.id ?? '' : '');
  const [compareId, setCompareId] = useState<string>();
  const [review, setReview] = useState<Run | null>(runs.find(item => item.status === 'review') ?? null);
  const [usingReview, setUsingReview] = useState('');
  const [pending, setPending] = useState(runs.find(item => item.status === 'queued' || item.status === 'estimating')?.id ?? '');

  const run = liveRuns.find(value => value.id === runId);
  const completed = liveRuns.filter(value => value.status === 'complete');
  const comparison = liveRuns.find(value => value.id === (compareId ?? run?.prior_run_id ?? prior) && value.id !== run?.id && value.status === 'complete');
  const priorInput = liveRuns.find(value => value.id === prior)?.input;

  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    let waiting = false;
    const poll = window.setInterval(async () => {
      if (waiting) return;
      waiting = true;
      try {
        const result = await workspaceRequest<Run>(workspace, { action: 'run-status', id: pending });
        if (stopped || result.status === 'queued' || result.status === 'estimating') return;
        setPending('');
        setRuns(previous => [result, ...previous.filter(item => item.id !== result.id)]);
        if (result.status === 'review') setReview(result);
        if (result.error) onNotice(result.error);
      } catch {
        if (!stopped) { setPending(''); onNotice('Could not check the assessment. Reopen the decision to check its status.'); }
      } finally { waiting = false; }
    }, 1700);
    return () => { stopped = true; window.clearInterval(poll); };
  }, [pending, workspace, onNotice]);

  /** Puts a new or updated run at the top of the list. */
  function addRun(result: Run) {
    setRuns(previous => [result, ...previous.filter(item => item.id !== result.id)]);
  }

  return {
    latestRun, liveRuns, completed, run, runId, setRunId, prior, setPrior, compareId, setCompareId, comparison, priorInput,
    review, setReview, usingReview, setUsingReview, pending, setPending, addRun,
  };
}

export type SavedRuns = ReturnType<typeof useSavedRuns>;
