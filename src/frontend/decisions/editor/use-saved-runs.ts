'use client';

import { useState } from 'react';
import type { Run } from '@/backend/decisions/decision-records';

/**
 * Saved runs for this decision: which one is shown, which earlier run it is
 * compared with, and the prior run a revision builds on. Only complete runs
 * are shown; other statuses exist only on historical rows.
 */
export function useSavedRuns({ runs, reviewing, initialRun }: {
  runs: Run[];
  /** Opened from "Review impact": the next save revises the latest run. */
  reviewing: boolean;
  /** A run to show first (a "View revised run" link); defaults to the latest. */
  initialRun?: string;
}) {
  const latestRun = runs.find(item => item.status === 'complete');
  const [liveRuns, setRuns] = useState(runs);
  const [runId, setRunId] = useState(() => runs.some(item => item.id === initialRun && item.status === 'complete') ? initialRun! : latestRun?.id ?? '');
  const [prior, setPrior] = useState(reviewing ? latestRun?.id ?? '' : '');
  const [compareId, setCompareId] = useState<string>();

  const run = liveRuns.find(value => value.id === runId);
  const completed = liveRuns.filter(value => value.status === 'complete');
  const comparison = liveRuns.find(value => value.id === (compareId ?? run?.prior_run_id ?? prior) && value.id !== run?.id && value.status === 'complete');
  const priorInput = liveRuns.find(value => value.id === prior)?.input;

  /** Puts a new run at the top of the list. */
  function addRun(result: Run) {
    setRuns(previous => [result, ...previous.filter(item => item.id !== result.id)]);
  }

  return {
    latestRun, liveRuns, completed, run, runId, setRunId, prior, setPrior, compareId, setCompareId, comparison, priorInput, addRun,
  };
}

export type SavedRuns = ReturnType<typeof useSavedRuns>;
