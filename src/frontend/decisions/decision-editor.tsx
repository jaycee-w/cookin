'use client';

import { useEffect, useRef, useState, type SetStateAction } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AssumptionFields, assumptionFields } from '@/frontend/decisions/assumption-fields';
import { requestJSON, workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { ResultTable, SimulationChart } from '@/frontend/decisions/simulation-chart';
import { decisionInput, type ChartPreset, type DecisionInput, type Evidence } from '@/shared/decision-schema';
import { modelCatalog, type ModelProvider } from '@/shared/model-catalog';
import { sampleDecision, sampleObservedValue, sampleOutcomeEvidence } from '@/shared/packaging-sample';
import { ENGINE_VERSION, metricValue, simulate, type Simulation } from '@/shared/simulation';
import type { Choice, Decision, Outcome, Run } from '@/backend/decisions/decision-records';
import type { Connection } from '@/backend/integrations/provider-connections';
import { ImportPanel } from '@/frontend/evidence/evidence-import';
import { DecisionSources } from '@/frontend/sources/decision-sources';
import type { Source, SourceSet, StagedWatch, Update } from '@/frontend/sources/source-types';
import { UpdatesList } from '@/frontend/sources/updates-list';
import { emptyAssumption } from '@/shared/simulate-conversation';
import { DecisionContext } from './decision-context';
import { SimulateDialog } from './simulate-dialog';
import { restoreChatDraft } from '@/shared/simulate-chat';
import { SimulateConversation, type ChatMessage, type ChatPrefill, type ChatRequestContext } from './simulate-conversation';
import { requestChat } from './simulate-chat-client';
import { aiStatusLine, useAiStatus } from '@/frontend/common/use-ai-status';
import { Sharing } from './report-sharing';
import { basisIssues, forecastFieldLabel, manualBasis, riskExplanation } from '@/shared/forecast-provenance';
import { ForecastBasis } from './forecast-basis';
import { simulationGaps, simulationStage } from '@/shared/simulation-flow';

type ForecastPreview = {
  draft: DecisionInput; input: DecisionInput; result: Simulation;
  seed: number; engineVersion: string; requestId: string;
};

type ModelPreview = {
  provider: ModelProvider; model: string; privateAllowed: boolean; input: DecisionInput;
  evidence: { id: string; title: string; publishedAt: string | null; excerpts: { locator: string; text: string }[] }[];
  priorInput: DecisionInput | null; priorEvidenceTitles: string[]; token: string; priorId?: string;
};

const runDate = (value: Date) => new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

/** The Thinking message prepared by "Review impact". The user reads it and sends it. */
const reviewPrefill = (update: Update, key = update.id + ':' + Date.now()): ChatPrefill => ({
  key, mode: 'thinking',
  text: 'Review the impact of the source update "' + update.title + '"' + (update.watchTitle ? ' from ' + update.watchTitle : '') +
    (update.publishedAt ? ' (' + update.publishedAt.slice(0, 10) + ')' : '') +
    ' on this decision. Which assumptions should change, by how much, and on what basis? If it does not justify a change, say so.',
});
const evidenceOrigin = (item: Evidence) => item.origin.startsWith('https://')
  ? <a href={item.origin} target="_blank" rel="noreferrer">Open original ↗</a> : <span>{item.origin}</span>;

export function DecisionEditor({ workspace, decision, basedOn, draft, runs, updates, outcomes, choices, evidence, preset, connections, demo, sources, sets, reviewUpdate, hosts, admin, chatEnabled, datawrapperApproved }: {
  workspace: string; decision: Decision | null; basedOn?: string; draft: DecisionInput;
  runs: Run[]; updates: Update[]; outcomes: Outcome[]; choices: Choice[]; evidence: Evidence[]; preset: ChartPreset;
  connections: Pick<Connection, 'id' | 'label' | 'provider'>[];
  demo: boolean; sources: Source[]; sets: SourceSet[];
  /** Evidence ID of an update opened from "Review impact" on the Sources page. */
  reviewUpdate?: string;
  hosts: string[]; admin: boolean; chatEnabled: boolean; datawrapperApproved: boolean;
}) {
  const root = '/workspace/' + workspace + '/decisions/';
  const router = useRouter();
  const [input, setInput] = useState(() => chatEnabled ? manualBasis(undefined, draft) : draft);
  const savedId = decision?.id;
  const draftRevision = useRef(0);
  const [chatPending, setChatPending] = useState(false);
  const { status: aiStatus, refresh: refreshAiStatus } = useAiStatus(workspace, chatEnabled);
  const latestRun = runs.find(item => item.status === 'complete');
  const openedUpdate = reviewUpdate ? updates.find(update => update.id === reviewUpdate) : undefined;
  // A review starts from the latest saved run with the same seed, so the new preview is comparable.
  const previewSeed = useRef<number | null>(openedUpdate && latestRun ? Number(latestRun.seed) : null);
  const [chatPrefill, setChatPrefill] = useState<ChatPrefill | undefined>(() => openedUpdate && reviewPrefill(openedUpdate, openedUpdate.id));
  const previewPanel = useRef<HTMLElement>(null);
  const sharingPanel = useRef<HTMLElement>(null);
  const focusForecast = useRef(false);
  const [forecast, setForecast] = useState<ForecastPreview>();
  const [previewedDraft, setPreviewedDraft] = useState<DecisionInput>();
  const [sharingOpen, setSharingOpen] = useState(false);
  const [stagedWatches, setStagedWatches] = useState<StagedWatch[]>([]);
  const [confirmedDraft, setConfirmedDraft] = useState<{ input: DecisionInput; requestId: string }>();
  const [surface, setSurface] = useState<'draft' | 'review' | 'evidence' | 'watch'>();
  const [evidenceSearch, setEvidenceSearch] = useState('');
  const [importSource, setImportSource] = useState<Evidence>();
  const [imported, setImported] = useState<Evidence[]>([]);
  const [analysisPermissions, setAnalysisPermissions] = useState<Record<string, boolean>>({});
  const modelPreviewPanel = useRef<HTMLElement>(null);
  const simulateWorkspace = useRef<HTMLDivElement>(null);
  const focusSimulate = useRef(false);
  const [liveRuns, setRuns] = useState(runs);
  const [runId, setRunId] = useState(runs.find(r => r.status === 'complete')?.id ?? '');
  const [prior, setPrior] = useState(openedUpdate ? latestRun?.id ?? '' : '');
  const [compareId, setCompareId] = useState<string>();
  const [publicConfirmed, setPublicConfirmed] = useState(false);
  const [review, setReview] = useState<Run | null>(runs.find(r => r.status === 'review') ?? null);
  const [usingReview, setUsingReview] = useState('');
  const [pending, setPending] = useState(runs.find(r => r.status === 'queued' || r.status === 'estimating')?.id ?? '');
  const [preview, setPreview] = useState<ModelPreview | null>(null);
  const [showForm, setShowForm] = useState(!runId || Boolean(openedUpdate));
  const [chartMode, setChartMode] = useState(preset.view);
  const [choice, setChoice] = useState(decision?.committed_option_id ?? '');
  const [rationale, setRationale] = useState(decision?.rationale ?? '');
  const { task, busy, error, notice, setNotice } = useTask();

  const run = liveRuns.find(value => value.id === runId);
  const comparison = liveRuns.find(value => value.id === (compareId ?? run?.prior_run_id ?? prior) && value.id !== run?.id && value.status === 'complete');
  const outcomesEvidence = evidence.filter(item => item.coverage !== 'metadata');
  const samplePackaging = demo && draft.options.some(option => option.id === sampleDecision.options[1].id);
  const billingClose = samplePackaging ? evidence.find(item => item.sourceKey === sampleOutcomeEvidence.sourceKey) : undefined;
  const workspaceEvidence = [...imported.filter(item => !evidence.some(saved => saved.id === item.id)), ...evidence]
    .map(item => analysisPermissions[item.id] === undefined ? item : { ...item, modelAllowed: analysisPermissions[item.id] });
  const evidenceList = workspaceEvidence.filter(item => item.coverage !== 'metadata' &&
    !updates.some(update => update.id === item.id && update.status === 'new'));
  const attached = workspaceEvidence.filter(item => input.evidenceIds.includes(item.id));
  const newUpdates = updates.filter(update => update.status === 'new').length;
  const matchingEvidence = evidenceList.filter(item => item.title.toLowerCase().includes(evidenceSearch.trim().toLowerCase()));
  const following = sources.filter(source => savedId && source.target_ids.includes(savedId));
  const chatWatchIds = [...new Set([
    ...following.map(item => item.id),
    ...stagedWatches.flatMap(({ plan }) => plan.kind === 'existing' ? [plan.watchId]
      : plan.kind === 'set' ? sets.find(set => set.id === plan.setId)?.watch_ids ?? [] : []),
  ])].slice(0, 20).sort();
  const revisedAfter = updates.filter(update => run && update.resultingRunId === run.id);
  const chatContext = JSON.stringify([[...input.evidenceIds].sort(), chatWatchIds]);
  const isReviewed = confirmedDraft?.input === input;
  const priorInput = liveRuns.find(value => value.id === prior)?.input;
  const gaps = simulationGaps(input);
  const ready = gaps.length === 0;
  const forecastCurrent = forecast?.draft === input && forecast.engineVersion === ENGINE_VERSION;
  const previewed = forecastCurrent && previewedDraft === input;
  const flowStage = simulationStage({ analyzing: chatPending || Boolean(pending), ready: ready && !usingReview, prepared: forecastCurrent,
    previewed, saved: Boolean(run?.result && !showForm) });
  const flowStep = flowStage === 'saved' ? 3 : flowStage === 'previewing' ? 2 : flowStage === 'ready' ? 1 : 0;
  const flowCopy = usingReview ? ['Review suggested assumptions', 'Review the background estimate before confirming this saved-run assessment.'] : {
    collecting: [input.question.trim() ? 'Not ready to preview' : 'Build your comparison', input.question.trim()
      ? 'Review what is missing below the latest reply. Cookin’ can develop the forecast in Thinking, or explain which company data is still needed.'
      : 'Describe your decision and add any relevant sources to begin.'],
    analyzing: ['Analyzing your inputs', 'Your details and selected sources are being analyzed together. Progress and response mode are available in chat.'],
    preparing: ['Preparing simulation', 'Calculating an unsaved preview from the checked assumptions.'],
    ready: ['Simulation ready to preview', 'This working version is not saved. Preview the results, then keep chatting, edit or save.'],
    previewing: ['Preview · Not saved', 'Review this version. You can keep chatting or edit assumptions before saving.'],
    saved: ['Simulation saved', 'Export this saved version, or continue chatting to explore a new version.'],
  }[flowStage];
  const editDraft = (next: SetStateAction<DecisionInput>) => {
    draftRevision.current++;
    setInput(previous => {
      const candidate = typeof next === 'function' ? next(previous) : next;
      return (chatEnabled || previous.provenance) && candidate.provenance === previous.provenance ? manualBasis(previous, candidate) : candidate;
    });
    setPreview(null);
  };
  const patchDraft = (patch: Partial<DecisionInput>) => editDraft(previous => ({ ...previous, ...patch }));
  const update = <K extends keyof DecisionInput>(key: K, value: DecisionInput[K]) => patchDraft({ [key]: value });
  const toggleEvidence = (id: string, checked: boolean) => {
    editDraft(previous => ({ ...previous, evidenceIds: checked
      ? [...new Set([...previous.evidenceIds, id])]
      : previous.evidenceIds.filter(value => value !== id) }));
  };

  const forecastResult = forecast?.result;
  useEffect(() => {
    if (!showForm || chatPending || !ready || usingReview || forecastCurrent) return;
    const seed = previewSeed.current ??= crypto.getRandomValues(new Uint32Array(1))[0];
    setForecast({ draft: input, input, seed, engineVersion: ENGINE_VERSION, requestId: crypto.randomUUID(), result: simulate(input, seed) });
    setPreviewedDraft(undefined);
  }, [showForm, chatPending, ready, usingReview, forecastCurrent, input]);

  useEffect(() => {
    if (!surface && forecastResult && previewed && focusForecast.current) {
      focusForecast.current = false;
      previewPanel.current?.focus();
      previewPanel.current?.scrollIntoView({ block: 'start' });
    }
  }, [forecastResult, surface, previewed]);

  useEffect(() => {
    if (sharingOpen) { sharingPanel.current?.focus(); sharingPanel.current?.scrollIntoView({ block: 'start' }); }
  }, [sharingOpen]);

  useEffect(() => {
    if (preview) modelPreviewPanel.current?.focus();
  }, [preview]);
  useEffect(() => {
    if (showForm && focusSimulate.current) {
      focusSimulate.current = false;
      simulateWorkspace.current?.focus();
    }
  }, [showForm]);
  const updateOption = (id: string, change: Partial<DecisionInput['options'][number]>) =>
    update('options', input.options.map(option => option.id === id ? { ...option, ...change } : option));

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
        if (result.error) setNotice(result.error);
      } catch {
        if (!stopped) { setPending(''); setNotice('Could not check the assessment. Reopen the decision to check its status.'); }
      } finally { waiting = false; }
    }, 1700);
    return () => { stopped = true; window.clearInterval(poll); };
  }, [pending, workspace, setNotice]);

  function validated(candidate = input) {
    const parsed = decisionInput.safeParse(candidate);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error((issue.path.length ? issue.path.join('.') + ' · ' : '') + issue.message);
    }
    const gaps = basisIssues(parsed.data);
    if (gaps.length) throw new Error('Review the sources or assumptions for: ' + gaps.map(field => forecastFieldLabel(parsed.data, field)).join('; '));
    return parsed.data;
  }

  function openSimulate() {
    if (!showForm && run && previewSeed.current === null) previewSeed.current = Number(run.seed);
    if (showForm) {
      simulateWorkspace.current?.focus();
      simulateWorkspace.current?.scrollIntoView({ block: 'start' });
      simulateWorkspace.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus();
    }
    else {
      focusSimulate.current = true;
      setShowForm(true);
    }
  }

  function closeSurface() { setSurface(undefined); }

  function openEvidence(source?: Evidence) {
    setImportSource(source);
    setEvidenceSearch('');
    setSurface('evidence');
  }

  function openReview() {
    setConfirmedDraft(previous => previous?.input === input ? previous : { input, requestId: crypto.randomUUID() });
    setSurface('review');
  }

  function updateStagedWatches(items: StagedWatch[]) {
    draftRevision.current++;
    setStagedWatches(items);
  }

  /**
   * "Review impact": the server attaches the update and lets Cookin AI read it;
   * here the draft restarts from the latest saved run (same seed) with the
   * update attached, and a Thinking message is prepared for the user to send.
   */
  async function reviewImpact(update: Update) {
    if (!savedId) return;
    await workspaceRequest(workspace, { action: 'review-impact', decision: savedId, evidence: update.id });
    const base = run?.input ?? input;
    const candidate = { ...base, evidenceIds: [...new Set([...base.evidenceIds, update.id])] };
    if (run) { previewSeed.current = Number(run.seed); setPrior(run.id); }
    setAnalysisPermissions(previous => ({ ...previous, [update.id]: !demo }));
    editDraft(candidate); setReview(null); setUsingReview('');
    if (demo) {
      // The sample has no model chat; it uses the prepared sample assessment instead.
      setShowForm(true);
      await submitRun('estimate', candidate, run?.id ?? prior);
      return;
    }
    setChatPrefill(reviewPrefill(update));
    openSimulate();
  }

  async function chat(message: string, history: ChatMessage[], context: ChatRequestContext) {
    const revision = draftRevision.current;
    setChatPending(true);
    try {
      const turn = await requestChat(
        '/api/workspaces/' + workspace + '/chat', { draft: input, message, history, revision, decision: savedId, watchIds: chatWatchIds,
          sourceRequestShown: context.sourceRequestShown, mode: context.mode, clientRequestId: context.clientRequestId }, context.signal, context.onEvent,
      );
      context.signal.throwIfAborted();
      if (turn.revision !== draftRevision.current) throw new Error('The draft or its sources changed while Cookin’ was replying. Retry to use the latest context.');
      if (turn.evidence?.length) setImported(previous => [...turn.evidence!, ...previous.filter(item => !turn.evidence!.some(source => source.id === item.id))]);
      if (turn.changed) { editDraft(restoreChatDraft(turn.draft)); setUsingReview(''); }
      return turn;
    } finally {
      setChatPending(false);
      void refreshAiStatus();
    }
  }

  function openForecast() {
    const candidate = validated();
    const seed = previewSeed.current ??= crypto.getRandomValues(new Uint32Array(1))[0];
    const requestId = crypto.randomUUID();
    const next = { draft: input, input: candidate, seed, engineVersion: ENGINE_VERSION, requestId, result: simulate(candidate, seed) };
    focusForecast.current = true;
    setForecast(previous => previous?.draft === input && previous.engineVersion === ENGINE_VERSION ? previous : next);
    setPreviewedDraft(input);
    setSurface(undefined);
  }

  async function saveForecast() {
    if (!forecast || !previewed) throw new Error('Preview the latest simulation before saving.');
    const saved = await workspaceRequest<{ decisionId: string; run: Run }>(workspace, {
      action: 'save-preview', requestId: forecast.requestId, input: forecast.input,
      engineVersion: forecast.engineVersion, seed: forecast.seed, basedOn: savedId ? undefined : basedOn,
      decision: savedId, prior: savedId ? prior || run?.id : undefined,
      watches: stagedWatches.map(item => item.plan),
    });
    if (savedId) {
      setRuns(previous => [saved.run, ...previous.filter(item => item.id !== saved.run.id)]);
      setRunId(saved.run.id); setCompareId(undefined); setSharingOpen(false);
      setPrior(saved.run.id);
      setReview(null); setUsingReview(''); setConfirmedDraft(undefined);
      setForecast(undefined); setPreviewedDraft(undefined); setShowForm(false);
      setChoice(saved.run.input.options[0].id); setStagedWatches([]);
      setNotice('Simulation saved. Export it or continue chatting from this version.');
      router.refresh();
    } else router.replace(root + saved.decisionId);
  }

  async function submitRun(mode: 'estimate' | 'simulate', candidate: DecisionInput, before?: string, requestId = crypto.randomUUID()) {
    const target = savedId;
    if (!target) return;
    const result = await workspaceRequest<Run>(workspace, {
      action: 'create-run', mode, decision: target, input: validated(candidate), requestId,
      prior: before || undefined, review: mode === 'simulate' && usingReview ? usingReview : undefined,
      modelPreviewToken: mode === 'estimate' ? preview?.token : undefined, publicConfirmed,
    });
    setRuns(previous => [result, ...previous.filter(item => item.id !== result.id)]);
    setPreview(null);
    if (result.status === 'queued' || result.status === 'estimating') setPending(result.id);
    if (result.status === 'review') setReview(result);
    if (result.status === 'failed') throw new Error(result.error ?? 'The assessment failed.');
    if (result.status === 'complete') {
      setRunId(result.id);
      setSharingOpen(false);
      setCompareId(undefined);
      setUsingReview('');
      setReview(null);
      setShowForm(false);
      setSurface(undefined);
      setConfirmedDraft(undefined);
      setChoice(result.input.options[0].id);
      setNotice('Simulation saved.');
      router.refresh();
    }
  }

  async function prepare(candidate = input, before = prior) {
    if (!decision) return;
    const data = await workspaceRequest<ModelPreview>(workspace, {
      action: 'preview-model', decision: decision.id, input: validated(candidate), prior: before || undefined,
    });
    setPreview(data);
    setPublicConfirmed(false);
  }

  return <div className="stack">
    <section className="simulation-flow" aria-label="Simulation workflow">
      <ol>{['Prepare', 'Preview', 'Save', 'Export'].map((label, index) => <li key={label} aria-current={index === flowStep ? 'step' : undefined}>
        <span>{index + 1}</span>{label}
      </li>)}</ol>
      <div><p className="simulation-flow-title" role="status">{flowCopy[0]}</p><p className="caption">{flowCopy[1]}</p></div>
      <div className="actions">
        {usingReview && <button className="button primary small" disabled={busy} onClick={openReview}>Review assumptions</button>}
        {flowStage === 'collecting' && !usingReview && input.question.trim() && <>
          <button className="button outline small" onClick={openReview}>Review what's missing</button>
          <button className="button outline small" onClick={openSimulate}>Continue in chat</button>
        </>}
        {flowStage === 'ready' && <button className="button primary small" disabled={busy} onClick={openForecast}>Preview simulation</button>}
        {flowStage === 'previewing' && <button className="button primary small" disabled={busy} onClick={() => void task(saveForecast)}>Save simulation</button>}
        {flowStage === 'previewing' && <button className="button outline small" onClick={openSimulate}>Keep chatting</button>}
        {flowStage === 'saved' && <button className="button primary small" onClick={() => setSharingOpen(true)}>Export or share</button>}
        {flowStage === 'saved' && <button className="button outline small" onClick={() => {
          if (!prior) setPrior(run!.id); openSimulate();
        }}>Continue chat</button>}
      </div>
    </section>
    {samplePackaging && <details className="evidence-box"><summary>Try the full decision loop</summary>
      <ol>
        <li>Open <Link href={'/workspace/' + workspace + '/sources#sources'}>Sources</Link> to preview a sample CSV or check the Fieldwork source.</li>
        <li>Return to the decision and select <strong>Review impact</strong> on the update. Load the sample suggestions, review the assumptions, and run a simulation to compare with the original.</li>
        <li>Select a saved run and record the team decision. Use the sample billing close to compare an outcome with the original forecast, or log an interim result for the new run.</li>
      </ol>
    </details>}
    {(error || notice || pending) && <div className="stack">
      {error && !surface && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {pending && <p className="notice" role="status">Estimating assumptions from the approved evidence…</p>}
    </div>}
    {decision && <div className="actions">
      {run && showForm && <button className="button outline small" onClick={() => setShowForm(false)}>View saved run</button>}
      <Link className="button outline small" href={root + 'new?reuse=' + decision.id + (run?.status === 'complete' ? '&run=' + run.id : '')}>Reuse in a new decision</Link>
    </div>}

    <div hidden={!showForm} inert={!decision && busy}>
      <div className="simulate-workspace" ref={simulateWorkspace} tabIndex={-1}>
        <SimulateConversation input={input} demo={demo} onPatch={patchDraft} attached={attached} hasWatchSources={chatWatchIds.length > 0} prefill={chatPrefill}
          onAttach={() => openEvidence()} onFollow={() => setSurface('watch')} onReview={openReview} onPreview={usingReview ? openReview : openForecast}
          onDraft={() => setSurface('draft')} busy={busy} ready={ready} contextKey={chatContext} onChat={chatEnabled ? chat : undefined} aiNote={aiStatusLine(aiStatus)} />
        <DecisionContext input={input} evidence={attached} workspace={workspace} watches={following} pendingWatches={stagedWatches} newUpdates={newUpdates}
          onAttach={() => openEvidence()} onFollow={() => setSurface('watch')} />
      </div>
    </div>

    {surface === 'evidence' && <SimulateDialog key="evidence" title="Attach evidence" onDismiss={closeSurface}>
      <div className="stack">
        {error && <p className="error" role="alert">{error}</p>}
        {!importSource && <section className="stack" aria-label="Workspace evidence">
          <label>Search workspace evidence<input type="search" value={evidenceSearch} onChange={event => setEvidenceSearch(event.target.value)} /></label>
          {matchingEvidence.length ? <ul className="simulate-picker-list workspace-list">{matchingEvidence.map(item => <li key={item.id}>
            <label className="checkbox"><input type="checkbox" checked={input.evidenceIds.includes(item.id)}
              onChange={event => toggleEvidence(item.id, event.target.checked)} />
              <span>{item.title} <small>· {item.coverage}</small></span>
            </label>
            {input.evidenceIds.includes(item.id) && !demo && <label className="checkbox caption"><input type="checkbox"
              checked={item.modelAllowed} disabled={busy || chatPending} onChange={event => {
                const allowed = event.target.checked;
                void task(async () => {
                  await workspaceRequest(workspace, { action: 'evidence-approval', id: item.id, allowed });
                  draftRevision.current++;
                  setAnalysisPermissions(previous => ({ ...previous, [item.id]: allowed }));
                });
              }} />Allow model analysis for {item.title}</label>}
          </li>)}</ul> : <p className="caption">{evidenceSearch ? 'No matching evidence.' : 'Import an excerpt to attach evidence to this decision.'}</p>}
          <p className="caption">Reference-only files are not sent to the model. Your unfinished questions and answers stay in chat.</p>
        </section>}
        <ImportPanel workspace={workspace} connections={connections} hosts={hosts} demo={demo} source={importSource} onSaved={item => {
          setImported(previous => [item, ...previous.filter(value => value.id !== item.id)]);
          if (item.coverage !== 'metadata') toggleEvidence(item.id, true);
        }} />
        <div className="actions simulate-draft-actions"><button type="button" className="button primary small" onClick={closeSurface} disabled={busy}>Done · Back to chat</button></div>
      </div>
    </SimulateDialog>}

    {surface === 'watch' && <SimulateDialog key="watch" title="Add sources" onDismiss={closeSurface}>
      <div className="stack">
        {input.metric.trim() && <p className="caption">Updates are matched against this decision’s question, {input.metric.trim()} and its options.</p>}
        <DecisionSources workspace={workspace} admin={admin} demo={demo} connections={connections} sources={sources} sets={sets}
          decision={savedId} pending={savedId ? undefined : { items: stagedWatches, onChange: updateStagedWatches }} />
      </div>
    </SimulateDialog>}

    {surface === 'draft' && <SimulateDialog key="draft" title="Decision draft" busy={busy} onDismiss={closeSurface}>
      <form className="stack" onSubmit={event => {
        event.preventDefault();
        if (!decision) return;
        void task(async () => {
          await workspaceRequest(workspace, { action: 'save-decision', input: validated(), id: decision.id });
          setSurface(undefined);
          setNotice('Draft saved.');
          router.refresh();
        });
      }}>
        {error && <p className="error" role="alert">{error}</p>}
        <label>Decision question<input required maxLength={240} value={input.question} onChange={e => update('question', e.target.value)} /></label>
        <div className="form-grid">
          <label>Topic<input maxLength={120} value={input.topic} onChange={e => update('topic', e.target.value)} /></label>
          <label>Success metric<input required value={input.metric} onChange={e => update('metric', e.target.value)} /></label>
          <label>Unit<input required placeholder="USD, %, or accounts" value={input.unit} onChange={e => update('unit', e.target.value)} /></label>
          <label>Better result<select value={input.direction} onChange={e => update('direction', e.target.value as DecisionInput['direction'])}><option value="higher">Higher</option><option value="lower">Lower</option></select></label>
          {([['baseline', 'Current baseline'], ['monthlyTrend', 'Status quo change per month'], ['target', 'Target'], ['horizon', 'Horizon in months']] as const).map(([key, label]) =>
            <label key={key}>{label}<input required type="number" step={key === 'horizon' ? 1 : 'any'} min={key === 'horizon' ? 1 : undefined} max={key === 'horizon' ? 24 : undefined}
              value={Number.isNaN(input[key]) ? '' : input[key]} onChange={e => update(key, e.currentTarget.valueAsNumber)} /></label>)}
        </div>
        <h3>Proposals and assumptions</h3>
        <p className="caption">Cookin’ develops these estimates from the selected data. You can override them here. Extra effects are changes versus the existing business trend at the comparison date; they are not total revenue or the final metric level.</p>
        {input.options.map((option, index) => <fieldset key={option.id} className="fieldset stack">
          <legend>Option {index + 1}</legend>
          <label>Option name<input required value={option.name} onChange={e => updateOption(option.id, { name: e.target.value })} /></label>
          <label>Description<textarea value={option.description} onChange={e => updateOption(option.id, { description: e.target.value })} /></label>
          <AssumptionFields value={option.assumption} name={option.name || 'Option ' + (index + 1)} metric={input.metric} onChange={assumption => updateOption(option.id, { assumption })} />
          {input.options.length > 2 && <div><button type="button" className="plain" onClick={() => update('options', input.options.filter(o => o.id !== option.id))}>Remove option</button></div>}
        </fieldset>)}
        {input.options.length < 4 && <div><button type="button" className="button outline small" onClick={() => update('options', [
          ...input.options, { id: crypto.randomUUID(), name: '', description: '', assumption: { ...emptyAssumption } },
        ])}>Add proposal</button></div>}
        <fieldset className="fieldset stack"><legend>Evidence</legend>
          {evidenceList.map(item => <label className="checkbox" key={item.id}><input type="checkbox" checked={input.evidenceIds.includes(item.id)}
            onChange={e => toggleEvidence(item.id, e.target.checked)} />
            <span>{item.title} <small className="muted">· {item.kind}</small></span></label>)}
          <Link href={'/workspace/' + workspace + '/sources'}>Open sources</Link>
        </fieldset>
        <div className="actions simulate-draft-actions">
          {decision && <button className="button outline small" disabled={busy}>Save draft</button>}
          {decision && !demo && <button type="button" className="button outline small" disabled={busy || Boolean(pending)} onClick={() => void task(async () => {
            await prepare();
            setSurface(undefined);
          })}>Estimate assumptions</button>}
          <button type="button" className="button primary small" disabled={busy || chatPending} onClick={openReview}>Review assumptions</button>
        </div>
      </form>
    </SimulateDialog>}

    {surface === 'review' && isReviewed && <SimulateDialog key="review" title="Assumption review" busy={busy} onDismiss={closeSurface}>
      <div className="stack">
        {error && <p className="error" role="alert">{error}</p>}
        {!ready && <section className="notice stack" aria-label="What is needed for preview">
          <h3>Not ready to preview</h3>
          <p>These items are still missing or need checking. Cookin’ can develop the forecast from your data; you can also edit your own assumptions.</p>
          <ul>{gaps.map(gap => <li key={gap.field}>{gap.message}</li>)}</ul>
          <div><button type="button" className="button outline small" onClick={() => { closeSurface(); openSimulate(); }}>Continue with Cookin’</button></div>
        </section>}
        <p><strong>{input.question}</strong></p>
        <p>{input.metric} · {Number.isFinite(input.baseline) ? input.baseline : 'Not supplied'} → {Number.isFinite(input.target) ? input.target : 'Not supplied'} {input.unit} · {Number.isFinite(input.horizon) ? input.horizon + ' months' : 'Timeframe not supplied'} · {input.direction} is better</p>
        <p className="caption">Status quo change per month {Number.isFinite(input.monthlyTrend) ? input.monthlyTrend : 'Not supplied'} {input.unit}</p>
        <ForecastBasis input={input} evidence={workspaceEvidence} compact />
        <ul className="workspace-list">{input.options.map(option => {
          const previous = priorInput?.options.find(value => value.id === option.id)?.assumption;
          const changes = previous && assumptionFields.filter(({ key }) => previous[key] !== option.assumption[key]);
          return <li key={option.id}>
            <strong>{option.name}</strong>
            {option.description && <p>{option.description}</p>}
            <small>{assumptionFields.filter(field => field.key !== 'risk').map(({ key, label }) =>
              label + ' ' + (Number.isFinite(option.assumption[key]) ? option.assumption[key] : 'Not supplied')).join(' · ')} {input.unit}</small>
            <small>{riskExplanation(option.name, option.assumption, input.metric)}</small>
            {previous && changes?.length ? <small>Changed from previous run · {changes.map(({ key, label }) =>
              label + ' ' + previous[key] + ' → ' + option.assumption[key]).join(' · ')}</small> : null}
          </li>;
        })}</ul>
        {attached.length ? <details className="evidence-box"><summary>Evidence for this forecast</summary>
          {attached.map(item => <div className="evidence-snippet" key={item.id}>
            <h3>{item.title} <span className="inline-label">{item.coverage}</span></h3>
            {evidenceOrigin(item)}
            {item.excerpts.map((excerpt, index) => <p key={index}><strong>{excerpt.locator}</strong> · {excerpt.text}</p>)}
          </div>)}
        </details> : <p className="caption">No evidence attached.</p>}
        <div className="actions simulate-draft-actions">
          <button type="button" className="button primary" disabled={busy || !ready || chatPending} onClick={() => void task(async () => {
            if (decision && usingReview) await submitRun('simulate', input, prior, confirmedDraft.requestId);
            else openForecast();
          })}>{decision && usingReview ? 'Run simulation' : 'Preview simulation'}</button>
          <button type="button" className="button outline" disabled={busy} onClick={() => setSurface('draft')}>Back to draft</button>
        </div>
      </div>
    </SimulateDialog>}


    {forecast && previewed && showForm && <section className="panel stack simulation-preview" ref={previewPanel} tabIndex={-1} aria-label="Unsaved preview">
      <div className="section-heading">
        <h2>Simulation preview · {forecast.input.metric}</h2><span className="inline-label">Not saved</span>
      </div>
      <p className="chart-meta">Baseline <strong>{metricValue(forecast.input.baseline, forecast.input.unit)}</strong><span />
        Target <strong>{metricValue(forecast.input.target, forecast.input.unit)}</strong><span />{forecast.input.horizon}-month horizon</p>
      <SimulationChart input={forecast.input} result={forecast.result} preset={preset} />
      <ResultTable input={forecast.input} result={forecast.result} evidence={workspaceEvidence} />
      {forecast.input.evidenceIds.length > 0 && <details className="evidence-box"><summary>Evidence for this preview</summary>
        {forecast.input.evidenceIds.map(id => {
          const item = workspaceEvidence.find(source => source.id === id);
          return item ? <p key={id}>{item.title} · {evidenceOrigin(item)}</p> : <p key={id}>An evidence item is unavailable.</p>;
        })}
      </details>}
      {stagedWatches.length > 0 && <p className="caption">{stagedWatches.length} staged {stagedWatches.length === 1 ? 'source' : 'sources'} will be followed on save.</p>}
      {forecast.draft !== input && <p className="notice">The draft has changed. Review it again to update the preview.</p>}
      <div className="actions">
        <button type="button" className="button primary" disabled={busy || chatPending || !previewed} onClick={() => void task(saveForecast)}>Save simulation</button>
        <button type="button" className="button outline" disabled={busy} onClick={openSimulate}>Keep chatting</button>
        <button type="button" className="button outline" disabled={busy} onClick={() => setSurface('draft')}>Edit draft</button>
        {stagedWatches.length > 0 && <button type="button" className="button outline" disabled={busy} onClick={() => setSurface('watch')}>Manage sources</button>}
      </div>
    </section>}

    {run?.result && !showForm && <section className="panel stack" aria-label="Simulation results">
      <div className="section-heading"><h2>{preset.title || run.input.metric}</h2>
        <div className="segmented"><button aria-pressed={chartMode === 'trend'} onClick={() => setChartMode('trend')}>Trend</button>
          <button aria-pressed={chartMode === 'comparison'} onClick={() => setChartMode('comparison')}>Target</button></div></div>
      <div className="actions">
        <label>Saved run<select value={runId} onChange={event => { setRunId(event.target.value); setChoice(''); setCompareId(undefined); setSharingOpen(false); }}>
          {liveRuns.filter(r => r.status === 'complete').map(r => <option key={r.id} value={r.id}>{runDate(r.created_at)} · {r.model || (r.input.provenance?.entries.some(entry => entry.kind === 'estimated') ? 'Evidence-led estimates' : 'Manual assumptions')}</option>)}
        </select></label>
        <label>Compare with<select value={comparison?.id ?? ''} onChange={event => setCompareId(event.target.value)}>
          <option value="">Select an earlier run</option>
          {liveRuns.filter(r => r.status === 'complete' && r.id !== run.id).map(r => <option key={r.id} value={r.id}>{runDate(r.created_at)}</option>)}
        </select></label>
      </div>
      <p className="chart-meta">Baseline <strong>{metricValue(run.input.baseline, run.input.unit)}</strong><span />
        Target <strong>{metricValue(run.input.target, run.input.unit)}</strong><span />{run.input.horizon}-month horizon</p>
      {revisedAfter.length > 0 && <p className="revised-after">Revised after: {revisedAfter.map((update, index) => <span key={update.id}>
        {index ? ' · ' : ''}<a href="#source-updates">{update.title}</a>{update.watchTitle ? ' (' + update.watchTitle + ')' : ''}</span>)}</p>}
      <SimulationChart input={run.input} result={run.result} preset={{ ...preset, view: chartMode }} />
      <ResultTable input={run.input} result={run.result} evidence={run.evidence} />
      <p className="caption">{run.result.draws.toLocaleString('en-US')} draws per option. Target hit rates are conditional on these assumptions.</p>
      {comparison?.result && <div className="evidence-box">
        <h3>Compared with {runDate(comparison.created_at)}</h3>
        {run.result.options.map(option => {
          const base = comparison.result!.options.find(o => o.id === option.id);
          if (!base) return null;
          const delta = Math.round(option.targetHit * 100) - Math.round(base.targetHit * 100);
          return <p key={option.id}>{option.name} · {Math.round(base.targetHit * 100)}% → {Math.round(option.targetHit * 100)}% ({delta > 0 ? '+' : ''}{delta} pp)</p>;
        })}
      </div>}
      <details className="evidence-box"><summary>Assumptions and evidence for this run</summary>
        <ul className="workspace-list">{run.input.options.map(option => <li key={option.id}>
          <strong>{option.name}</strong><small>{option.assumption.low} / {option.assumption.likely} / {option.assumption.high} {run.input.unit}</small>
          <small>{riskExplanation(option.name, option.assumption, run.input.metric)}</small>
        </li>)}</ul>
        {run.evidence.map(item => <div className="evidence-snippet" key={item.id}><h3>{item.title}</h3>
          {evidenceOrigin(item)}{item.excerpts.slice(0, 3).map((chunk, index) => <p key={index}><b>{chunk.locator}</b> · {chunk.text}</p>)}</div>)}
      </details>
      <div><button className="button outline small" onClick={() => {
        previewSeed.current = Number(run.seed);
        editDraft(structuredClone(run.input)); setPrior(run.id); setReview(null); setUsingReview(''); openSimulate();
      }}>Edit from this run</button></div>
    </section>}

    {decision && run?.result && <section ref={sharingPanel} className="simulation-export" tabIndex={-1} hidden={showForm} aria-label="Export this saved simulation">
      <Sharing key={run.id} workspace={workspace} run={run} connections={connections} demo={demo} datawrapperApproved={datawrapperApproved} open={sharingOpen} onOpenChange={setSharingOpen} />
    </section>}

    {decision && (updates.length > 0 || following.length > 0) && <section className="panel stack" id="source-updates">
      <div className="section-heading"><h2>Updates</h2><button type="button" className="plain" onClick={() => setSurface('watch')}>Sources · {following.length}</button></div>
      <p className="caption">New items from the sources this decision follows. Review one to see whether an assumption should change.</p>
      <UpdatesList workspace={workspace} updates={updates} onReviewImpact={reviewImpact}
        onAttached={update => toggleEvidence(update.id, true)} emptyText="No new updates for this decision." />
    </section>}

    {preview && <section className="panel stack" ref={modelPreviewPanel} tabIndex={-1} aria-label="Model request preview">
      <h2>Review before sending to {modelCatalog[preview.provider].label}</h2>
      <p className="caption">{preview.model} receives the draft and the approved excerpts below. {preview.privateAllowed ? 'This workspace permits approved private evidence.' : 'Use public or synthetic information in the draft, including option descriptions.'}</p>
      <details className="evidence-box"><summary>Decision inputs and prior assumptions</summary>
        <pre className="payload-preview">{JSON.stringify({ draft: preview.input, prior: preview.priorInput, priorEvidence: preview.priorEvidenceTitles }, null, 2)}</pre></details>
      {preview.evidence.length ? preview.evidence.map(item => <details key={item.id} className="evidence-box">
        <summary>{item.title}</summary>{item.publishedAt && <p className="caption">Published {item.publishedAt.slice(0, 10)}</p>}{item.excerpts.map(chunk => <p key={chunk.locator}>{chunk.locator} · {chunk.text}</p>)}</details>)
        : <p className="warning">No selected excerpts are approved for this model.</p>}
      {!preview.privateAllowed && <label className="checkbox"><input type="checkbox" checked={publicConfirmed} onChange={e => setPublicConfirmed(e.target.checked)} /> I reviewed the draft and it contains only public or fictional information.</label>}
      <div className="actions"><button className="button primary" disabled={busy || Boolean(pending) || (!preview.privateAllowed && !publicConfirmed)} onClick={() => void task(() => submitRun('estimate', preview.input, preview.priorId))}>Confirm and estimate</button>
        <button className="button outline" onClick={() => setPreview(null)}>Cancel</button></div>
    </section>}

    {review?.assessment && <section className="panel stack">
      <h2>Review suggested assumptions</h2>
      {demo && <p className="caption">A prepared example for this fictional update. Review the citation and confirm or edit the suggestion before simulating.</p>}
      {review.assessment.options.map(suggestion => <div className="evidence-box" key={suggestion.optionId}>
        <h3>{review.input.options.find(o => o.id === suggestion.optionId)?.name}</h3>
        <p>{suggestion.rationale}</p>
        <p className="caption">{suggestion.assumption ? [suggestion.assumption.low, suggestion.assumption.likely, suggestion.assumption.high].join(' / ') + ' ' + review.input.unit + ' · ' + suggestion.assumption.risk + '% modeled chance of no additional impact' : 'More supporting data is needed.'}</p>
        {suggestion.citations.map(citation => {
          const item = review.evidence.find(e => e.id === citation);
          return item && <details key={item.id}><summary>{item.title}</summary>{evidenceOrigin(item)}
            {item.excerpts.slice(0, 3).map((chunk, index) => <p key={index}>{chunk.locator} · {chunk.text}</p>)}</details>;
        })}
      </div>)}
      {review.assessment.gaps.length > 0 && <p className="warning">{review.assessment.gaps.join(' ')}</p>}
      <div className="actions">
        <button className="button outline" onClick={() => {
          editDraft({ ...review.input, options: review.input.options.map(option => ({
            ...option, assumption: review.assessment!.options.find(s => s.optionId === option.id)?.assumption ?? option.assumption,
          })) });
          setPrior(review.prior_run_id ?? '');
          setUsingReview(review.id); openSimulate();
        }}>Load suggestions into draft</button>
        {usingReview && <button className="plain" onClick={() => setUsingReview('')}>Use manual assumptions</button>}
      </div>
    </section>}

    {decision && run?.result && <details className="evidence-box" hidden={showForm}>
      <summary>Team decision and outcome review · Optional</summary>
      <div className="content-grid">
        <form className="panel stack" onSubmit={event => {
          event.preventDefault();
          void task(async () => {
            await workspaceRequest(workspace, { action: 'choice', requestId: crypto.randomUUID(), decision: decision.id, run: run.id, option: choice || run.input.options[0].id, rationale });
            setNotice('Team decision recorded.');
            router.refresh();
          });
        }}>
          <h2>Record the team decision</h2>
          {decision.committed_run_id && <p className="notice">A team decision is on record. Outcome review date: {String(decision.review_on).slice(0, 10)}.</p>}
          <label>Chosen option<select value={choice && run.input.options.some(o => o.id === choice) ? choice : run.input.options[0].id} onChange={e => setChoice(e.target.value)}>
            {run.input.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
          <label>Rationale<textarea required minLength={3} maxLength={2000} value={rationale} onChange={e => setRationale(e.target.value)} /></label>
          <div><button className="button primary" disabled={busy}>Record decision</button></div>
          {choices.length > 0 && <details className="evidence-box"><summary>Decision history</summary>
            <ul className="workspace-list">{choices.map(entry => <li key={entry.id}>
              <strong>{liveRuns.find(run => run.id === entry.run_id)?.input.options.find(option => option.id === entry.option_id)?.name ?? 'Recorded option'}</strong>
              <small>{runDate(entry.recorded_at)}{entry.author ? ' · ' + entry.author : ''}</small><p>{entry.rationale}</p>
            </li>)}</ul>
          </details>}
        </form>
        <section className="panel stack"><h2>Outcome review</h2>
          {decision.committed_run_id ? <form className="stack" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void task(async () => {
              await workspaceRequest(workspace, { action: 'outcome', decision: decision.id, requestId: crypto.randomUUID(), input: {
                value: Number(form.get('value')), date: form.get('date'), evidenceId: form.get('evidence'), notes: form.get('notes'),
              } });
              setNotice('Outcome recorded.'); router.refresh();
            });
          }}>
            <label>Observed value<input type="number" step="any" name="value" required defaultValue={billingClose ? sampleObservedValue : undefined} /></label>
            <label>Observation date<input type="date" name="date" required max={new Date().toISOString().slice(0, 10)} defaultValue={new Date().toISOString().slice(0, 10)} /></label>
            <label>Supporting evidence<select name="evidence" required defaultValue={billingClose?.id ?? ''}><option value="">Select evidence</option>
              {outcomesEvidence.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
            <label>Notes<textarea name="notes" maxLength={1500} /></label>
            <div><button className="button primary" disabled={busy}>Record outcome</button></div>
          </form> : <p className="muted">Record the team decision to open an outcome review.</p>}
          {outcomes.map(outcome => {
            const settled = liveRuns.find(item => item.id === outcome.run_id);
            const option = settled?.result?.options.find(item => item.id === outcome.option_id);
            const range = option?.series.at(-1);
            const interim = outcome.observed_on < outcome.horizon_on;
            const matchesHorizon = outcome.observed_on.slice(0, 7) === outcome.horizon_on.slice(0, 7);
            return <div className="evidence-box" key={outcome.id}>
              <p><strong>{settled ? metricValue(outcome.observed_value, settled.input.unit) : outcome.observed_value}</strong> · {outcome.observed_on}</p>
              <p className="caption">{interim ? 'Interim observation. Forecast horizon: ' + outcome.horizon_on
                : !matchesHorizon ? 'Follow-up observation after the forecast month.' : range ? (outcome.observed_value >= range.low && outcome.observed_value <= range.high ? 'Within' : 'Outside') + ' the saved 80% range for ' + option?.name
                : 'Observed outcome'}</p>
              {outcome.notes && <p>{outcome.notes}</p>}
              {evidence.find(item => item.id === outcome.evidence_id) && <details><summary>Supporting evidence</summary>
                <p>{evidence.find(item => item.id === outcome.evidence_id)?.title}</p>
                {evidenceOrigin(evidence.find(item => item.id === outcome.evidence_id)!)}
              </details>}
            </div>;
          })}
        </section>
      </div>
    </details>}
  </div>;
}
