'use client';

import type { ReactNode } from 'react';
import type { Run } from '@/backend/decisions/decision-records';
import type { DecisionInput } from '@/shared/decision-schema';
import { SourceCheckSummary } from '@/frontend/sources/source-check';
import { dateTime, type DecisionCheck, type Source, type Update } from '@/frontend/sources/source-types';
import { updateStage } from '@/frontend/sources/update-card';
import { UpdatesList } from '@/frontend/sources/updates-list';
import { runDate } from './evidence-origin';
import { assumptionChanges, signedPoints, targetHitChanges } from './run-comparison';

/** How many new updates the decision page shows before "more". */
const CARD_LIMIT = 3;

/**
 * Source updates at the top of a saved decision: new updates with Review
 * impact right there, updates still waiting for a saved run, and Check now
 * for the sources this decision follows.
 */
export function SourceUpdatesCard({ workspace, updates, following, check, checking, checkError, onCheck, onAddSources, onReviewImpact, onContinueReview, onAttached, onViewRun, onShowAll }: {
  workspace: string; updates: Update[]; following: Source[];
  check?: DecisionCheck; checking: boolean; checkError: string;
  onCheck: () => void; onAddSources: () => void; onReviewImpact: (update: Update) => Promise<void>;
  onContinueReview: (update: Update) => void; onAttached: (update: Update) => void;
  onViewRun: (update: Update) => void; onShowAll: () => void;
}) {
  const fresh = updates.filter(update => update.status === 'new').length;
  const open = updates.filter(update => ['pending', 'reviewed'].includes(updateStage(update, update.status))).length;
  if (!following.length && !updates.length) return <section className="panel source-updates source-updates-empty" aria-label="Source updates">
    <div className="section-heading">
      <p className="caption">Follow news, podcasts, YouTube or events that could change this decision. New items that match it arrive here.</p>
      <button type="button" className="button outline small" onClick={onAddSources}>Add sources</button>
    </div>
  </section>;
  // Dates arrive as Date objects; compare times, not their string forms.
  const checkedTimes = following.flatMap(source => source.last_checked_at ? [new Date(source.last_checked_at).getTime()] : []);
  const lastChecked = checkedTimes.length ? new Date(Math.max(...checkedTimes)) : undefined;
  return <section className="panel stack source-updates" aria-label="Source updates">
    <div className="section-heading">
      <h2>Source updates{fresh ? <span className="tab-count">{fresh}</span> : null}</h2>
      <div className="actions">
        {following.length > 0 && <button type="button" className="button outline small" disabled={checking} onClick={onCheck}>
          {checking ? 'Checking…' : 'Check now'}</button>}
        <button type="button" className="text-button" onClick={onShowAll}>All updates and sources</button>
      </div>
    </div>
    <p className="caption">{following.length
      ? 'Following ' + following.length + (following.length === 1 ? ' source' : ' sources') + ' · ' + (lastChecked ? 'last checked ' + dateTime(lastChecked) : 'not checked yet')
      : 'Updates matched to this decision'}.{fresh ? ' Review an update to see whether an assumption should change.' : ''}</p>
    {checkError && <p className="error" role="alert">{checkError}</p>}
    {check && <SourceCheckSummary check={check} />}
    {updates.length > 0 && <UpdatesList workspace={workspace} updates={updates} onReviewImpact={onReviewImpact} onContinueReview={onContinueReview} onAttached={onAttached}
      onViewRun={onViewRun} emptyText="No new updates for this decision." compact={{ limit: CARD_LIMIT, onShowAll }} />}
  </section>;
}

type Step = { label: string; state: 'done' | 'current' | 'todo'; detail: ReactNode };

/**
 * The guided path after Review impact: the update is attached → change the
 * assumptions (prepared suggestion in the sample; Thinking chat or a manual
 * edit in a team workspace) → preview with the saved run's seed → save, which
 * records the run as "Revised after" the update.
 */
export function ImpactReviewPanel({ update, demo, baseRun, input, chatPending, replied, inDraft, suggestionsOpen, ready, gapCount, previewed, busy,
  onShowSuggestions, onChat, onEditAssumptions, onReviewMissing, onPreview, onSave, onClose }: {
  update: Update; demo: boolean; baseRun?: Run; input: DecisionInput;
  /** Cookin’ answered in chat since this review started. */
  replied: boolean;
  /** The update is still attached to the draft, so saving records the run as "Revised after" it. */
  inDraft: boolean;
  chatPending: boolean; suggestionsOpen: boolean; ready: boolean; gapCount: number; previewed: boolean; busy: boolean;
  onShowSuggestions: () => void; onChat: () => void; onEditAssumptions: () => void; onReviewMissing: () => void;
  onPreview: () => void; onSave: () => void; onClose: () => void;
}) {
  const changes = baseRun ? assumptionChanges(baseRun.input, input) : [];
  const changed = changes.length > 0;
  // Until the assumptions change (or Cookin’ has answered), previewing is the secondary path.
  const working = !previewed && !changed && !replied;
  const assumptions: Step = {
    label: 'Change the assumptions it affects', state: changed || previewed ? 'done' : 'current',
    detail: changed ? <p className="caption">{changes.map(option => option.name + ': ' + option.text).join(' · ')}</p>
      : demo ? <>
        <p className="caption">{suggestionsOpen ? 'A prepared suggestion for this fictional update is below. Check its citation, then load it into the draft.'
          : 'Load the prepared suggestion, or keep the current assumptions and preview anyway if the update changes nothing.'}</p>
        <div className="actions"><button type="button" className="button outline small" onClick={onShowSuggestions}>Show the suggestion</button></div>
      </> : <>
        <p className="caption">{chatPending ? 'Cookin’ is reading the update in Thinking mode. Its answer appears in chat.'
          : replied ? 'Cookin’ answered in chat without changing an assumption. If it asked questions, answer them there, or edit the assumptions yourself. If the update changes nothing, preview anyway: the saved run still records that you reviewed it.'
          : 'Send the prepared Thinking message in chat. If Cookin’ asks questions, answer them there, or edit the assumptions yourself. If the update changes nothing, keep the assumptions and preview anyway.'}</p>
        <div className="actions">
          <button type="button" className="button outline small" onClick={onChat}>Go to chat</button>
          <button type="button" className="button quiet small" disabled={chatPending} onClick={onEditAssumptions}>Edit assumptions</button>
        </div>
      </>,
  };
  const preview: Step = {
    label: 'Preview with the same scenarios', state: previewed ? 'done' : working ? 'todo' : 'current',
    detail: previewed ? <p className="caption">The preview below compares each option with {baseRun ? 'the run of ' + runDate(baseRun.created_at) : 'the draft'}.</p>
      : ready ? <div className="actions"><button type="button" className={'button small ' + (working ? 'outline' : 'primary')} disabled={busy || chatPending}
        onClick={onPreview}>Preview simulation</button></div>
      : <div className="actions"><p className="caption">{gapCount} {gapCount === 1 ? 'item needs' : 'items need'} attention first.</p>
        <button type="button" className="button outline small" disabled={busy} onClick={onReviewMissing}>Review what’s missing</button></div>,
  };
  const save: Step = {
    label: 'Save the revised run', state: previewed ? 'current' : 'todo',
    detail: <>
      <p className={inDraft ? 'caption' : 'warning'}>{inDraft
        ? 'Saving records the run as “Revised after” this update' + (baseRun ? ', with the earlier run kept unchanged for comparison.' : '.')
        : 'This update is no longer in the draft, so saving will not record it. Attach it again under Evidence, or close the review.'}</p>
      {previewed && <div className="actions"><button type="button" className="button primary small" disabled={busy || chatPending} onClick={onSave}>Save simulation</button></div>}
    </>,
  };
  const steps: Step[] = [
    { label: 'Update attached to the draft', state: 'done', detail: <p className="caption">{demo
      ? 'The sample keeps AI off, so a prepared suggestion stands in for chat.' : 'Cookin’ AI may now read it in this decision’s chat.'}</p> },
    assumptions, preview, save,
  ];
  return <section className="panel stack impact-review" aria-label="Review impact">
    <div className="section-heading">
      <div><p className="eyebrow">Reviewing a source update</p><h2>{update.title}</h2></div>
      <button type="button" className="button quiet small" onClick={onClose}>Close</button>
    </div>
    <p className="caption">{update.watchTitle ?? 'Source'}{update.matchTerms.length ? ' · matched ' + update.matchTerms.join(' · ') : ''}. Closing keeps the update in the draft; continue it from Source updates.</p>
    <ol className="impact-steps">{steps.map((step, index) => <li key={step.label} data-state={step.state} aria-current={step.state === 'current' ? 'step' : undefined}>
      <span className="impact-step-number" aria-hidden="true">{index + 1}</span>
      <div><strong>{step.label}</strong>{step.detail}</div>
    </li>)}</ol>
  </section>;
}

/**
 * Decision memory: which reviewed update revised which saved run, and how the
 * chance of hitting the target moved against that run's earlier version.
 */
export function ImpactHistory({ updates, runs, onViewRun }: { updates: Update[]; runs: Run[]; onViewRun: (update: Update) => void }) {
  const entries = updates.flatMap(update => {
    const run = runs.find(item => item.id === update.resultingRunId && item.result);
    return run ? [{ update, run, prior: runs.find(item => item.id === run.prior_run_id && item.result) }] : [];
  });
  if (!entries.length) return null;
  return <section className="stack impact-history" aria-label="Source impact">
    <h3>Source impact</h3>
    <ul className="workspace-list">{entries.map(({ update, run, prior }) => <li key={update.id}>
      <strong>{update.title}</strong>
      <small>{update.watchTitle ? update.watchTitle + ' · ' : ''}revised the run of {runDate(run.created_at)}</small>
      {prior && <small>{targetHitChanges(prior.result!, run.result!).map(option =>
        option.name + ' ' + option.from + '% → ' + option.to + '% (' + signedPoints(option.delta) + ')').join(' · ')}</small>}
      <div><button type="button" className="text-button" onClick={() => onViewRun(update)}>View run</button></div>
    </li>)}</ul>
  </section>;
}
