'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Connection } from '@/backend/integrations/provider-connections';
import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import { riskExplanation } from '@/shared/forecast-provenance';
import { emptyAssumption } from '@/shared/simulate-conversation';
import { AI_PERMISSION, plainCopy } from '@/frontend/common/result-copy';
import { ImportPanel } from '@/frontend/evidence/evidence-import';
import { DecisionSources } from '@/frontend/sources/decision-sources';
import type { DecisionCheck, Source, SourceSet, StagedWatch } from '@/frontend/sources/source-types';
import { AssumptionFields, assumptionFields } from '../assumption-fields';
import { ForecastBasis } from '../forecast-basis';
import { SimulateDialog } from '../simulate-dialog';
import { evidenceOrigin } from './evidence-origin';
import type { DecisionDraft } from './use-decision-draft';

type Connections = Pick<Connection, 'id' | 'label' | 'provider'>[];

/** + → Attach evidence: pick workspace evidence, set each item's AI permission, or import a new excerpt. */
export function EvidenceDialog({ workspace, draft, connections, hosts, demo, source, busy, locked, error, onPermission, onClose }: {
  workspace: string; draft: DecisionDraft; connections: Connections; hosts: string[]; demo: boolean;
  /** Evidence to re-import (e.g. a headline-only update). */
  source?: Evidence;
  busy: boolean;
  /** A chat reply is in progress; permissions cannot change under it. */
  locked: boolean;
  error: string; onPermission: (item: Evidence, allowed: boolean) => void; onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const { input, evidenceList, toggleEvidence } = draft;
  const matching = evidenceList.filter(item => item.title.toLowerCase().includes(search.trim().toLowerCase()));
  return <SimulateDialog title="Attach evidence" onDismiss={onClose}>
    <div className="stack">
      {error && <p className="error" role="alert">{error}</p>}
      {!source && <section className="stack" aria-label="Workspace evidence">
        <label>Search workspace evidence<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {matching.length ? <ul className="picker-list workspace-list">{matching.map(item => <li key={item.id}>
          <label className="checkbox"><input type="checkbox" checked={input.evidenceIds.includes(item.id)}
            onChange={event => toggleEvidence(item.id, event.target.checked)} />
            <span>{item.title} <small className="muted">· {item.coverage}</small></span>
          </label>
          {input.evidenceIds.includes(item.id) && !demo && <label className="checkbox caption"><input type="checkbox"
            checked={item.modelAllowed} disabled={busy || locked} onChange={event => onPermission(item, event.target.checked)} />
            {AI_PERMISSION} “{item.title}”</label>}
        </li>)}</ul> : <p className="caption">{search ? 'No matching evidence.' : 'Import an excerpt to attach evidence to this decision.'}</p>}
        <p className="caption">Files the AI can’t read stay attached for reference and are never sent to the model. Your unfinished questions and answers stay in chat.</p>
      </section>}
      <ImportPanel workspace={workspace} connections={connections} hosts={hosts} demo={demo} source={source} onSaved={item => {
        draft.addImported([item]);
        if (item.coverage !== 'metadata') toggleEvidence(item.id, true);
      }} />
      <div className="actions dialog-actions"><button type="button" className="button primary small" onClick={onClose} disabled={busy}>Done · Back to chat</button></div>
    </div>
  </SimulateDialog>;
}

/** + → Add sources: follow sources and collections now, or stage them until the first save. */
export function SourcesDialog({ workspace, admin, demo, connections, sources, sets, decision, metric, staged, onStage, onCheck, onClose }: {
  workspace: string; admin: boolean; demo: boolean; connections: Connections; sources: Source[]; sets: SourceSet[];
  decision?: string; metric: string; staged: StagedWatch[]; onStage: (items: StagedWatch[]) => void;
  onCheck: (watchIds: string[]) => Promise<DecisionCheck>; onClose: () => void;
}) {
  return <SimulateDialog title="Add sources" onDismiss={onClose}>
    <div className="stack">
      {metric.trim() && <p className="caption">Updates are matched against this decision’s question, {metric.trim()} and its options.</p>}
      <DecisionSources workspace={workspace} admin={admin} demo={demo} connections={connections} sources={sources} sets={sets}
        decision={decision} pending={decision ? undefined : { items: staged, onChange: onStage }} onCheck={decision ? onCheck : undefined} />
    </div>
  </SimulateDialog>;
}

/** "Open draft": the manual path through every field, with no AI. */
export function DraftDialog({ workspace, draft, saved, busy, locked, error, onSave, onReview, onClose }: {
  workspace: string; draft: DecisionDraft; saved: boolean; busy: boolean; locked: boolean; error: string;
  onSave: () => void; onReview: () => void; onClose: () => void;
}) {
  const { input, update, updateOption, toggleEvidence, evidenceList } = draft;
  return <SimulateDialog title="Decision draft" busy={busy} onDismiss={onClose}>
    <form className="stack" onSubmit={event => { event.preventDefault(); if (saved) onSave(); }}>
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
      <h3>Options and assumptions</h3>
      <p className="caption">Cookin’ develops these estimates from the selected data, and you can override them here. Extra effects are changes against the existing trend at the comparison date, not total revenue or the final metric level.</p>
      {input.options.map((option, index) => <fieldset key={option.id} className="fieldset stack">
        <legend>Option {index + 1}</legend>
        <label>Option name<input required value={option.name} onChange={e => updateOption(option.id, { name: e.target.value })} /></label>
        <label>Description<textarea value={option.description} onChange={e => updateOption(option.id, { description: e.target.value })} /></label>
        <AssumptionFields value={option.assumption} name={option.name || 'Option ' + (index + 1)} metric={input.metric} onChange={assumption => updateOption(option.id, { assumption })} />
        {input.options.length > 2 && <div><button type="button" className="plain" onClick={() => update('options', input.options.filter(o => o.id !== option.id))}>Remove option</button></div>}
      </fieldset>)}
      {input.options.length < 4 && <div><button type="button" className="button outline small" onClick={() => update('options', [
        ...input.options, { id: crypto.randomUUID(), name: '', description: '', assumption: { ...emptyAssumption } },
      ])}>Add option</button></div>}
      <fieldset className="fieldset stack"><legend>Evidence</legend>
        {evidenceList.map(item => <label className="checkbox" key={item.id}><input type="checkbox" checked={input.evidenceIds.includes(item.id)}
          onChange={e => toggleEvidence(item.id, e.target.checked)} />
          <span>{item.title} <small className="muted">· {item.kind}</small></span></label>)}
        <Link href={'/workspace/' + workspace + '/sources'}>Open sources</Link>
      </fieldset>
      <div className="actions dialog-actions">
        {saved && <button className="button outline small" disabled={busy}>Save draft</button>}
        <button type="button" className="button primary small" disabled={busy || locked} onClick={onReview}>Review assumptions</button>
      </div>
    </form>
  </SimulateDialog>;
}

/** Assumption review: what still blocks a preview, every value and its basis, and the evidence. */
export function ReviewDialog({ draft, priorInput, ready, gaps, busy, locked, error, onConfirm, onContinueChat, onBackToDraft, onClose }: {
  draft: DecisionDraft; priorInput?: DecisionInput; ready: boolean; gaps: { field: string; message: string }[];
  busy: boolean; locked: boolean; error: string;
  onConfirm: () => void; onContinueChat: () => void; onBackToDraft: () => void; onClose: () => void;
}) {
  const { input, attached, workspaceEvidence } = draft;
  const known = (value: number, suffix = '') => Number.isFinite(value) ? value + suffix : 'Not supplied';
  return <SimulateDialog title="Assumption review" busy={busy} onDismiss={onClose}>
    <div className="stack">
      {error && <p className="error" role="alert">{error}</p>}
      {!ready && <section className="notice stack" aria-label="What is needed for preview">
        <h3>Not ready to preview</h3>
        <p>These items are missing or need checking. Cookin’ can develop the forecast from your data, or you can edit the assumptions yourself.</p>
        <ul>{gaps.map(gap => <li key={gap.field}>{plainCopy(gap.message)}</li>)}</ul>
        <div><button type="button" className="button outline small" onClick={onContinueChat}>Continue with Cookin’</button></div>
      </section>}
      <p><strong>{input.question}</strong></p>
      <p>{input.metric} · {known(input.baseline)} → {known(input.target)} {input.unit} · {Number.isFinite(input.horizon) ? input.horizon + ' months' : 'Timeframe not supplied'} · {input.direction} is better</p>
      <p className="caption">Status quo change per month {known(input.monthlyTrend)} {input.unit}</p>
      <ForecastBasis input={input} evidence={workspaceEvidence} compact />
      <ul className="workspace-list">{input.options.map(option => {
        const previous = priorInput?.options.find(value => value.id === option.id)?.assumption;
        const changes = previous && assumptionFields.filter(({ key }) => previous[key] !== option.assumption[key]);
        return <li key={option.id}>
          <strong>{option.name}</strong>
          {option.description && <p>{option.description}</p>}
          <small>{assumptionFields.filter(field => field.key !== 'risk').map(({ key, label }) =>
            label + ' ' + known(option.assumption[key])).join(' · ')} {input.unit}</small>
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
      <div className="actions dialog-actions">
        <button type="button" className="button primary" disabled={busy || !ready || locked} onClick={onConfirm}>Preview simulation</button>
        <button type="button" className="button outline" disabled={busy} onClick={onBackToDraft}>Back to draft</button>
      </div>
    </div>
  </SimulateDialog>;
}
