'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Choice, Decision, Outcome, Run } from '@/backend/decisions/decision-records';
import type { Connection } from '@/backend/integrations/provider-connections';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { aiStatusLine, useAiStatus } from '@/frontend/common/use-ai-status';
import type { DecisionCheck, Source, SourceSet, Update } from '@/frontend/sources/source-types';
import { UpdatesList } from '@/frontend/sources/updates-list';
import type { Assessment, ChartPreset, DecisionInput, Evidence } from '@/shared/decision-schema';
import { sampleAssessment, sampleDecision, sampleObservedValue, sampleOutcomeEvidence, withSuggestedAssumptions } from '@/shared/packaging-sample';
import { restoreChatDraft } from '@/shared/simulate-chat';
import { simulationGaps, simulationStage } from '@/shared/simulation-flow';
import { Sharing } from './report-sharing';
import { requestChat } from './simulate-chat-client';
import { SimulateConversation, type ChatMessage, type ChatPrefill, type ChatRequestContext } from './simulate-conversation';
import { ContextRail, type RailTab } from './editor/context-rail';
import { DraftDialog, EvidenceDialog, ReviewDialog, SourcesDialog } from './editor/editor-dialogs';
import { PreviewPanel } from './editor/preview-panel';
import { ReviewSuggestions } from './editor/review-suggestions';
import { SavedRunPanel } from './editor/saved-run-panel';
import { ImpactHistory, ImpactReviewPanel, SourceUpdatesCard } from './editor/source-impact';
import { TeamOutcomePanel } from './editor/team-outcome-panel';
import { useDecisionDraft } from './editor/use-decision-draft';
import { useSavedRuns } from './editor/use-saved-runs';
import { useSimulationPreview } from './editor/use-simulation-preview';
import { WorkflowBar, type WorkflowAction } from './editor/workflow-bar';

/** The Thinking message prepared by "Review impact". The user reads it and sends it. */
const reviewPrefill = (update: Update, key = update.id + ':' + Date.now()): ChatPrefill => ({
  key, mode: 'thinking',
  text: 'Review the impact of the source update "' + update.title + '"' + (update.watchTitle ? ' from ' + update.watchTitle : '') +
    (update.publishedAt ? ' (' + update.publishedAt.slice(0, 10) + ')' : '') +
    ' on this decision. Which assumptions should change, by how much, and on what basis? If it does not justify a change, say so.',
});

type Surface = 'draft' | 'review' | 'evidence' | 'watch';

/**
 * The decision workspace. State lives in three hooks (draft, preview, saved
 * runs); this component wires the cross-cutting actions (chat, preview, save,
 * Review impact) and lays out the panels: workflow bar, chat with the context
 * rail, the results card, export and the optional team outcome.
 */
export function DecisionEditor({ header, workspace, decision, basedOn, draft: initialDraft, runs, updates: serverUpdates, outcomes, choices, evidence, preset, connections, demo, sources, sets, reviewUpdate, initialRun, hosts, admin, chatEnabled, datawrapperApproved }: {
  /** Title and back link, rendered beside the decision tools. */
  header: ReactNode;
  workspace: string; decision: Decision | null; basedOn?: string; draft: DecisionInput;
  runs: Run[]; updates: Update[]; outcomes: Outcome[]; choices: Choice[]; evidence: Evidence[]; preset: ChartPreset;
  connections: Pick<Connection, 'id' | 'label' | 'provider'>[];
  demo: boolean; sources: Source[]; sets: SourceSet[];
  /** Evidence ID of an update opened from "Review impact" on the Sources page. */
  reviewUpdate?: string;
  /** A saved run to show first ("View revised run" on the Sources page). */
  initialRun?: string;
  hosts: string[]; admin: boolean; chatEnabled: boolean; datawrapperApproved: boolean;
}) {
  const root = '/workspace/' + workspace + '/decisions/';
  const router = useRouter();
  const savedId = decision?.id;
  const { task, busy, error, notice, setNotice } = useTask();
  const { status: aiStatus, refresh: refreshAiStatus } = useAiStatus(workspace, chatEnabled);
  const openedUpdate = reviewUpdate ? serverUpdates.find(update => update.id === reviewUpdate) : undefined;
  // "Revised after" links confirmed by a save in this tab, until `router.refresh()` brings the server's.
  const [savedLinks, setSavedLinks] = useState<Record<string, string>>({});
  const updates = serverUpdates.map(update => update.resultingRunId || !savedLinks[update.id] ? update : { ...update, resultingRunId: savedLinks[update.id] });

  const draft = useDecisionDraft({ draft: initialDraft, chatEnabled, evidence, updates });
  const { input, editDraft, toggleEvidence, validated, stagedWatches } = draft;
  const saved = useSavedRuns({ runs, reviewing: Boolean(openedUpdate), initialRun });
  const { run, prior, setPrior } = saved;

  const [chatPending, setChatPending] = useState(false);
  const [chatPrefill, setChatPrefill] = useState<ChatPrefill | undefined>(() => openedUpdate && reviewPrefill(openedUpdate, openedUpdate.id));
  const [surface, setSurface] = useState<Surface>();
  // The draft the assumption review was opened for; a later edit closes the review.
  const [confirmedDraft, setConfirmedDraft] = useState<DecisionInput>();
  // The demo's prepared suggestion after "Review impact" (here or on the Sources page), until it is loaded or dismissed.
  const [suggestions, setSuggestions] = useState<Assessment | null>(() =>
    demo && openedUpdate ? sampleAssessment(initialDraft, [openedUpdate, ...evidence]) : null);
  // The update whose Review impact is in progress: the guided path until the revised run is saved or the panel closed.
  const [reviewing, setReviewing] = useState<Update | undefined>(openedUpdate?.resultingRunId ? undefined : openedUpdate);
  const [reviewReplied, setReviewReplied] = useState(false);
  const [sourceCheck, setSourceCheck] = useState<DecisionCheck>();
  const checkTask = useTask();
  const [sharingOpen, setSharingOpen] = useState(false);
  const [showForm, setShowForm] = useState(!saved.runId || Boolean(openedUpdate));
  const [chartMode, setChartMode] = useState(preset.view);
  const [choice, setChoice] = useState(decision?.committed_option_id ?? '');
  const [railTab, setRailTab] = useState<RailTab>(openedUpdate ? 'updates' : 'brief');
  const previewPanel = useRef<HTMLElement>(null);
  const sharingPanel = useRef<HTMLElement>(null);
  const simulateWorkspace = useRef<HTMLDivElement>(null);
  const suggestionsPanel = useRef<HTMLElement>(null);
  const focusForecast = useRef(false);
  const focusSimulate = useRef(false);
  const focusRun = useRef(false);

  const gaps = simulationGaps(input);
  const ready = gaps.length === 0;
  // A review starts from the latest saved run with the same seed, so the new preview is comparable.
  const preview = useSimulationPreview({
    input, initialSeed: openedUpdate && saved.latestRun ? Number(saved.latestRun.seed) : null,
    autoPrepare: showForm && !chatPending && ready,
  });
  const { forecast, forecastCurrent, previewed, previewSeed } = preview;

  const following = sources.filter(source => savedId && source.target_ids.includes(savedId));
  const chatWatchIds = [...new Set([
    ...following.map(item => item.id),
    ...stagedWatches.flatMap(({ plan }) => plan.kind === 'existing' ? [plan.watchId]
      : plan.kind === 'set' ? sets.find(set => set.id === plan.setId)?.watch_ids ?? [] : []),
  ])].slice(0, 20).sort();
  const chatContext = JSON.stringify([[...input.evidenceIds].sort(), chatWatchIds]);
  const newUpdates = updates.filter(update => update.status === 'new').length;
  const revisedAfter = updates.filter(update => run && update.resultingRunId === run.id);
  // The saved run a new preview revises, and the reviewed updates that saving it will record (as `linkResultingRun` does).
  const compareWith = saved.liveRuns.find(item => item.id === prior && item.status === 'complete' && item.result);
  const revising = savedId && forecast ? updates.filter(update => !update.resultingRunId && forecast.input.evidenceIds.includes(update.id) &&
    (update.status === 'attached' || update.status === 'reviewed' || update.id === reviewing?.id)) : [];
  const samplePackaging = demo && initialDraft.options.some(option => option.id === sampleDecision.options[1].id);
  const billingClose = samplePackaging ? evidence.find(item => item.sourceKey === sampleOutcomeEvidence.sourceKey) : undefined;
  const isReviewed = confirmedDraft === input;
  const stage = simulationStage({ analyzing: chatPending, ready, prepared: forecastCurrent,
    previewed, saved: Boolean(run?.result && !showForm) });

  useEffect(() => {
    if (!surface && forecast?.result && previewed && focusForecast.current) {
      focusForecast.current = false;
      previewPanel.current?.focus();
      previewPanel.current?.scrollIntoView({ block: 'start' });
    }
  }, [forecast?.result, surface, previewed]);

  useEffect(() => {
    if (sharingOpen) { sharingPanel.current?.focus(); sharingPanel.current?.scrollIntoView({ block: 'start' }); }
  }, [sharingOpen]);

  useEffect(() => {
    if (suggestions) { suggestionsPanel.current?.focus(); suggestionsPanel.current?.scrollIntoView({ block: 'start' }); }
  }, [suggestions]);

  useEffect(() => {
    if (!showForm && focusRun.current) {
      focusRun.current = false;
      document.getElementById('saved-run')?.scrollIntoView({ block: 'start' });
    }
  }, [showForm, saved.runId]);

  useEffect(() => {
    if (showForm && focusSimulate.current) {
      focusSimulate.current = false;
      simulateWorkspace.current?.focus();
    }
  }, [showForm]);

  function openSimulate() {
    if (!showForm && run && previewSeed.current === null) previewSeed.current = Number(run.seed);
    if (showForm) {
      simulateWorkspace.current?.focus();
      simulateWorkspace.current?.scrollIntoView({ block: 'start' });
      simulateWorkspace.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus();
    } else {
      focusSimulate.current = true;
      setShowForm(true);
    }
  }

  const closeSurface = () => setSurface(undefined);

  function openReview() {
    setConfirmedDraft(input);
    setSurface('review');
  }

  /** Shows the Updates tab, wherever the rail currently is. */
  function showUpdates() {
    setRailTab('updates');
    document.getElementById('decision-context')?.scrollIntoView({ block: 'start' });
  }

  /** Shows the saved run an update revised, compared with the run it replaced. */
  function viewRevisedRun(update: Update) {
    if (!update.resultingRunId || !saved.liveRuns.some(item => item.id === update.resultingRunId)) return;
    if (!showForm && saved.runId === update.resultingRunId) {
      document.getElementById('saved-run')?.scrollIntoView({ block: 'start' });
      return;
    }
    saved.setRunId(update.resultingRunId); saved.setCompareId(undefined);
    setChoice(''); setSharingOpen(false);
    focusRun.current = true;
    setShowForm(false);
  }

  /** Checks this decision's sources now (all, or the ones just followed) and shows what matched. */
  async function checkSources(watchIds?: string[]) {
    if (!savedId) throw new Error('Save the decision before checking its sources.');
    const result = await workspaceRequest<DecisionCheck>(workspace, { action: 'check-sources', decision: savedId, ids: watchIds });
    setSourceCheck(result);
    router.refresh();
    return result;
  }

  /**
   * "Review impact": the server attaches the update and lets Cookin AI read it;
   * here the draft restarts from the decision's latest saved run (same seed)
   * with the update attached, and a Thinking message is prepared for the user
   * to send. Either way the next save goes through `save-preview`, which
   * records the run as "Revised after" the update.
   */
  async function reviewImpact(update: Update) {
    if (!savedId) return;
    await workspaceRequest(workspace, { action: 'review-impact', decision: savedId, evidence: update.id });
    setReviewing(update); setReviewReplied(false);
    router.refresh();
    // A revision builds on the latest run, even when an older one is on screen.
    const latest = saved.completed[0];
    const base = latest?.input ?? input;
    const candidate = { ...base, evidenceIds: [...new Set([...base.evidenceIds, update.id])] };
    if (latest) { previewSeed.current = Number(latest.seed); setPrior(latest.id); }
    draft.setAnalysisPermissions(previous => ({ ...previous, [update.id]: !demo }));
    editDraft(candidate);
    if (demo) {
      // The sample has no model chat: it shows a prepared suggestion to load into the draft instead.
      setShowForm(true);
      setSuggestions(sampleAssessment(candidate, [update, ...draft.workspaceEvidence]));
      return;
    }
    setChatPrefill(reviewPrefill(update));
    openSimulate();
  }

  /**
   * "Continue review" on an update already in the draft: reopens the guided
   * panel without calling the server again, so the draft keeps its edits and
   * the update keeps its current "Allow AI to read" setting.
   */
  function continueReview(update: Update) {
    if (!savedId) return;
    setReviewing(update); setReviewReplied(false);
    if (!input.evidenceIds.includes(update.id)) toggleEvidence(update.id, true);
    const latest = saved.completed[0];
    const base = saved.liveRuns.find(item => item.id === prior && item.status === 'complete') ?? latest;
    if (base) {
      if (!prior) setPrior(base.id);
      if (previewSeed.current === null) previewSeed.current = Number(base.seed);
    }
    if (demo) {
      setShowForm(true);
      if (!suggestions) setSuggestions(sampleAssessment(input, [update, ...draft.workspaceEvidence]));
      return;
    }
    setChatPrefill(reviewPrefill(update));
    openSimulate();
  }

  async function chat(message: string, history: ChatMessage[], context: ChatRequestContext) {
    const revision = draft.draftRevision.current;
    setChatPending(true);
    try {
      const turn = await requestChat(
        '/api/workspaces/' + workspace + '/chat', { draft: input, message, history, revision, decision: savedId, watchIds: chatWatchIds,
          sourceRequestShown: context.sourceRequestShown, mode: context.mode, clientRequestId: context.clientRequestId }, context.signal, context.onEvent,
      );
      context.signal.throwIfAborted();
      if (turn.revision !== draft.draftRevision.current) throw new Error('The draft or its sources changed while Cookin’ was replying. Retry to use the latest context.');
      if (turn.evidence?.length) draft.addImported(turn.evidence);
      if (turn.changed) editDraft(restoreChatDraft(turn.draft));
      if (reviewing) setReviewReplied(true);
      return turn;
    } finally {
      setChatPending(false);
      void refreshAiStatus();
    }
  }

  function openForecast() {
    const candidate = validated();
    focusForecast.current = true;
    preview.showPreview(candidate);
    setSurface(undefined);
  }

  async function saveForecast() {
    if (!forecast || !previewed) throw new Error('Preview the latest simulation before saving.');
    const result = await workspaceRequest<{ decisionId: string; run: Run; revisedAfter: string[] }>(workspace, {
      action: 'save-preview', requestId: forecast.requestId, input: forecast.input,
      engineVersion: forecast.engineVersion, seed: forecast.seed, basedOn: savedId ? undefined : basedOn,
      decision: savedId, prior: savedId ? prior || run?.id : undefined,
      watches: stagedWatches.map(item => item.plan),
    });
    if (savedId) {
      saved.addRun(result.run);
      saved.setRunId(result.run.id); saved.setCompareId(undefined); setSharingOpen(false);
      setPrior(result.run.id);
      setSuggestions(null); setConfirmedDraft(undefined);
      preview.clear(); setShowForm(false);
      setChoice(result.run.input.options[0].id); draft.setStagedWatches([]);
      const revised = updates.filter(update => result.revisedAfter.includes(update.id));
      setSavedLinks(previous => ({ ...previous, ...Object.fromEntries(result.revisedAfter.map(id => [id, result.run.id])) }));
      setReviewing(undefined);
      setNotice(revised.length
        ? 'Simulation saved and recorded as revised after ' + revised.map(update => '“' + update.title.replace(/[.!?]+$/, '') + '”').join(', ') + '.' +
          (result.run.prior_run_id ? ' The comparison with the earlier run is below.' : '')
        : 'Simulation saved. Export it or continue chatting from this version.');
      router.refresh();
    } else router.replace(root + result.decisionId);
  }

  const action: WorkflowAction | undefined = stage === 'collecting' && input.question.trim() ? { label: 'Review what’s missing', onClick: openReview, quiet: true }
    : stage === 'ready' ? { label: 'Preview simulation', onClick: () => void task(async () => openForecast()) }
    : stage === 'previewing' ? { label: 'Save simulation', onClick: () => void task(saveForecast) }
    : stage === 'saved' ? { label: 'Export or share', onClick: () => setSharingOpen(true) }
    : undefined;

  const updatesInbox = decision ? <>
    <ImpactHistory updates={updates} runs={saved.liveRuns} onViewRun={viewRevisedRun} />
    <UpdatesList workspace={workspace} updates={updates} onReviewImpact={reviewImpact} onContinueReview={continueReview} onViewRun={viewRevisedRun}
      onAttached={update => toggleEvidence(update.id, true)} emptyText="No new updates for this decision." />
  </> : undefined;
  const rail = (wide: boolean) => <ContextRail tab={railTab} onTab={setRailTab} wide={wide} input={input} evidence={draft.attached} workspace={workspace}
    watches={following} pendingWatches={stagedWatches} newUpdates={newUpdates} updates={updatesInbox}
    onAttach={() => setSurface('evidence')} onFollow={() => setSurface('watch')} />;

  return <div className="decision-page">
    <div className="decision-header">
      {header}
      {decision && <div className="actions decision-tools">
        {run && showForm && <button className="button quiet small" onClick={() => setShowForm(false)}>View saved run</button>}
        <Link className="button quiet small" href={root + 'new?reuse=' + decision.id + (run?.status === 'complete' ? '&run=' + run.id : '')}>Reuse in a new decision</Link>
      </div>}
    </div>
    {/* While a review is open, its panel carries the next action. */}
    <WorkflowBar stage={stage} started={Boolean(input.question.trim())} action={reviewing ? undefined : action} busy={busy} />
    {reviewing && savedId ? <ImpactReviewPanel update={reviewing} demo={demo} baseRun={compareWith} input={input}
      chatPending={chatPending} replied={reviewReplied} inDraft={input.evidenceIds.includes(reviewing.id)} suggestionsOpen={Boolean(suggestions)} ready={ready} gapCount={gaps.length} previewed={previewed} busy={busy}
      onShowSuggestions={() => suggestions ? suggestionsPanel.current?.scrollIntoView({ block: 'start' })
        : setSuggestions(sampleAssessment(input, [reviewing, ...draft.workspaceEvidence]))}
      onChat={openSimulate} onEditAssumptions={() => setSurface('draft')} onReviewMissing={openReview}
      onPreview={() => void task(async () => openForecast())} onSave={() => void task(saveForecast)}
      onClose={() => { setReviewing(undefined); setSuggestions(null); }} />
      : decision && <SourceUpdatesCard workspace={workspace} updates={updates} following={following} check={sourceCheck}
        checking={checkTask.busy} checkError={checkTask.error} onCheck={() => void checkTask.task(async () => { await checkSources(); })}
        onAddSources={() => setSurface('watch')}
        onReviewImpact={reviewImpact} onContinueReview={continueReview} onAttached={update => toggleEvidence(update.id, true)} onViewRun={viewRevisedRun} onShowAll={showUpdates} />}
    {samplePackaging && <details className="evidence-box"><summary>Try the full decision loop</summary>
      <ol>
        <li>Choose <strong>Review impact</strong> on the Fieldwork update under Source updates. Load the prepared suggestion, then preview and save. The new run is marked “Revised after” the update and compared with the original.</li>
        <li>Select a saved run and record the team decision. Use the sample billing close to compare an outcome with the original forecast, or log an interim result for the new run.</li>
        <li>To start over, choose <strong>Start a fresh sample</strong> at the top of the page. <Link href={'/workspace/' + workspace + '/sources#files'}>Sources</Link> also previews a sample CSV.</li>
      </ol>
    </details>}
    {(error || notice) && <div className="stack">
      {error && !surface && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
    </div>}

    <div hidden={!showForm} inert={!decision && busy}>
      <div className="decision-workspace" ref={simulateWorkspace} tabIndex={-1}>
        <SimulateConversation input={input} demo={demo} onPatch={draft.patchDraft} attached={draft.attached} hasWatchSources={chatWatchIds.length > 0} prefill={chatPrefill}
          onAttach={() => setSurface('evidence')} onFollow={() => setSurface('watch')} onReview={openReview}
          onPreview={() => void task(async () => openForecast())}
          onDraft={() => setSurface('draft')} busy={busy} ready={ready} contextKey={chatContext} onChat={chatEnabled ? chat : undefined} aiNote={aiStatusLine(aiStatus)} />
        {showForm && rail(false)}
      </div>
    </div>

    {surface === 'evidence' && <EvidenceDialog workspace={workspace} draft={draft} connections={connections} hosts={hosts} demo={demo}
      busy={busy} locked={chatPending} error={error} onClose={closeSurface}
      onPermission={(item, allowed) => void task(async () => {
        await workspaceRequest(workspace, { action: 'evidence-approval', id: item.id, allowed });
        draft.setPermission(item.id, allowed);
      })} />}
    {surface === 'watch' && <SourcesDialog workspace={workspace} admin={admin} demo={demo} connections={connections} sources={sources} sets={sets}
      decision={savedId} metric={input.metric} staged={stagedWatches} onStage={draft.updateStagedWatches} onCheck={checkSources} onClose={closeSurface} />}
    {surface === 'draft' && <DraftDialog workspace={workspace} draft={draft} saved={Boolean(decision)} busy={busy} locked={chatPending} error={error}
      onClose={closeSurface} onReview={openReview} onSave={() => void task(async () => {
        await workspaceRequest(workspace, { action: 'save-decision', input: validated(), id: decision!.id });
        setSurface(undefined);
        setNotice('Draft saved.');
        router.refresh();
      })} />}
    {surface === 'review' && isReviewed && <ReviewDialog draft={draft} priorInput={saved.priorInput} ready={ready} gaps={gaps} busy={busy} locked={chatPending} error={error}
      onClose={closeSurface} onBackToDraft={() => setSurface('draft')} onContinueChat={() => { closeSurface(); openSimulate(); }}
      onConfirm={() => void task(async () => openForecast())} />}

    {forecast && previewed && showForm && <PreviewPanel panel={previewPanel} forecast={forecast} draft={input} preset={preset} evidence={draft.workspaceEvidence}
      stagedCount={stagedWatches.length} busy={busy || chatPending} canSave={previewed} compareWith={compareWith} revising={revising}
      onSave={() => void task(saveForecast)} onChat={openSimulate} onEdit={() => setSurface('draft')} onManageSources={() => setSurface('watch')} />}

    {run?.result && !showForm && <SavedRunPanel run={{ ...run, result: run.result }} runs={saved.liveRuns} comparison={saved.comparison} preset={preset}
      chartMode={chartMode} onChartMode={setChartMode} revisedAfter={revisedAfter} onShowUpdates={showUpdates}
      onSelectRun={id => { saved.setRunId(id); setChoice(''); saved.setCompareId(undefined); setSharingOpen(false); }}
      onCompare={id => saved.setCompareId(id)}
      onContinue={() => { if (!prior) setPrior(run.id); openSimulate(); }}
      onEditFromRun={() => {
        previewSeed.current = Number(run.seed);
        editDraft(structuredClone(run.input)); setPrior(run.id); setSuggestions(null); openSimulate();
      }} />}

    {decision && run?.result && <section ref={sharingPanel} className="sharing" tabIndex={-1} hidden={showForm} aria-label="Export this saved simulation">
      <Sharing key={run.id} workspace={workspace} run={run} connections={connections} demo={demo} datawrapperApproved={datawrapperApproved} open={sharingOpen} onOpenChange={setSharingOpen} />
    </section>}

    {!showForm && rail(true)}

    {suggestions && <ReviewSuggestions panel={suggestionsPanel} assessment={suggestions} input={input} evidence={[...updates, ...draft.workspaceEvidence]}
      onDismiss={() => setSuggestions(null)}
      onLoad={() => { editDraft(previous => withSuggestedAssumptions(previous, suggestions)); setSuggestions(null); openSimulate(); }} />}

    {decision && run?.result && <div hidden={showForm}>
      <TeamOutcomePanel decision={decision} run={{ ...run, result: run.result }} runs={saved.liveRuns} choices={choices} outcomes={outcomes}
        evidence={evidence} outcomeEvidence={evidence.filter(item => item.coverage !== 'metadata')}
        choice={choice} onChoice={setChoice} busy={busy}
        sample={billingClose ? { observed: sampleObservedValue, evidenceId: billingClose.id } : undefined}
        onRecordChoice={(option, rationale) => void task(async () => {
          await workspaceRequest(workspace, { action: 'choice', requestId: crypto.randomUUID(), decision: decision.id, run: run.id, option, rationale });
          setNotice('Team decision recorded.');
          router.refresh();
        })}
        onRecordOutcome={form => void task(async () => {
          await workspaceRequest(workspace, { action: 'outcome', decision: decision.id, requestId: crypto.randomUUID(), input: {
            value: Number(form.get('value')), date: form.get('date'), evidenceId: form.get('evidence'), notes: form.get('notes'),
          } });
          setNotice('Outcome recorded.'); router.refresh();
        })} />
    </div>}
  </div>;
}
