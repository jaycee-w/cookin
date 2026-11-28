'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { SimulateDialog } from '@/frontend/decisions/simulate-dialog';
import { Plus } from '@/frontend/common/icons';
import { AddSource } from './add-source';
import { SourceCard } from './source-card';
import type { ConnectionOption, DecisionOption, Source, SourceSet } from './source-types';

/** Sources tab: followed sources, then collections and events. */
export function SourceLibrary({ workspace, admin, demo, connections, decisions, sources, sets }: {
  workspace: string; admin: boolean; demo: boolean; connections: ConnectionOption[];
  decisions: DecisionOption[]; sources: Source[]; sets: SourceSet[];
}) {
  const [dialog, setDialog] = useState<'add' | Source | null>(null);
  const [notice, setNotice] = useState('');
  return <div className="stack">
    <section className="panel stack">
      <div className="section-heading"><h2>Sources</h2>
        {!demo && <button type="button" className="button primary small" onClick={() => { setNotice(''); setDialog('add'); }}><Plus size={14} /> Add source</button>}</div>
      <p className="caption">News, podcasts, YouTube channels and events your team follows. New items become updates for the decisions they match.</p>
      {notice && <p className="notice" role="status">{notice}</p>}
      {sources.length ? <ul className="source-list">{sources.map(source =>
        <SourceCard key={source.id} workspace={workspace} source={source} onEdit={demo ? undefined : () => setDialog(source)} />)}</ul>
        : <p className="empty">{demo ? 'The sample follows one fictional source.' : 'Follow a newsletter, podcast, YouTube channel or event to start.'}</p>}
    </section>
    <SourceSets workspace={workspace} demo={demo} sources={sources} sets={sets} decisions={decisions} />
    {dialog && <SimulateDialog title={dialog === 'add' ? 'Add a source' : 'Edit source'} onDismiss={() => setDialog(null)}>
      <AddSource workspace={workspace} admin={admin} connections={connections} decisions={decisions} sets={sets}
        editing={dialog === 'add' ? undefined : dialog} onCancel={() => setDialog(null)}
        onDone={message => { setDialog(null); setNotice(message); }} />
    </SimulateDialog>}
  </div>;
}

/** Collections and events: reusable groups a decision can follow as a whole. */
function SourceSets({ workspace, demo, sources, sets, decisions }: {
  workspace: string; demo: boolean; sources: Source[]; sets: SourceSet[]; decisions: DecisionOption[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<SourceSet | 'new' | null>(null);
  const [kind, setKind] = useState<'collection' | 'event'>('collection');
  const { task, busy, error, notice, setNotice } = useTask();
  const current = editing && editing !== 'new' ? editing : null;
  const names = (ids: string[], options: { id: string; title: string }[]) =>
    ids.map(id => options.find(option => option.id === id)?.title).filter(Boolean).join(', ');
  const sourceOptions = sources.filter(source => source.kind !== 'sample').map(source => ({ id: source.id, title: source.title }));

  return <section className="panel stack">
    <div className="section-heading"><h2>Collections and events</h2>
      {!demo && !editing && sourceOptions.length > 0 && <button type="button" className="button outline small" onClick={() => { setKind('collection'); setEditing('new'); }}>New collection</button>}</div>
    <p className="caption">Group sources once and reuse them. A decision that follows a collection also gets sources added to it later.</p>
    {notice && <p className="notice" role="status">{notice}</p>}
    {editing && <form key={current?.id ?? 'new'} className="stack" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void task(async () => {
        await workspaceRequest(workspace, { action: 'save-source-set', id: current?.id, input: {
          name: form.get('name'), kind, description: form.get('description') ?? '',
          startsOn: kind === 'event' ? form.get('startsOn') || null : null, endsOn: kind === 'event' ? form.get('endsOn') || null : null,
          watchIds: form.getAll('watch'), decisionIds: form.getAll('decision'),
        } });
        setEditing(null); setNotice('Collection saved.'); router.refresh();
      });
    }}>
      <label>Name<input name="name" required maxLength={120} defaultValue={current?.name} /></label>
      <div className="segmented" role="group" aria-label="Collection type">
        <button type="button" aria-pressed={kind === 'collection'} onClick={() => setKind('collection')}>Collection</button>
        <button type="button" aria-pressed={kind === 'event'} onClick={() => setKind('event')}>Event</button>
      </div>
      {kind === 'event' && <div className="form-grid">
        <label>Starts<input type="date" name="startsOn" defaultValue={current?.starts_on ?? ''} /></label>
        <label>Ends<input type="date" name="endsOn" defaultValue={current?.ends_on ?? ''} /></label></div>}
      <label>Description<input name="description" maxLength={600} defaultValue={current?.description} /></label>
      <fieldset className="fieldset stack"><legend>Sources</legend>
        {sourceOptions.map(source => <label className="checkbox" key={source.id}>
          <input type="checkbox" name="watch" value={source.id} defaultChecked={current?.watch_ids.includes(source.id)} />{source.title}</label>)}
      </fieldset>
      {decisions.length > 0 && <fieldset className="fieldset stack"><legend>Decisions that follow it</legend>
        {decisions.map(decision => <label className="checkbox" key={decision.id}>
          <input type="checkbox" name="decision" value={decision.id} defaultChecked={current?.decision_ids.includes(decision.id)} />{decision.title}</label>)}
      </fieldset>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="button primary" disabled={busy}>Save collection</button>
        <button type="button" className="button outline" onClick={() => setEditing(null)}>Cancel</button></div>
    </form>}
    {sets.length ? <ul className="workspace-list">{sets.map(set => <li key={set.id}>
      <strong>{set.name} <span className="inline-label">{set.kind === 'event' ? 'Event' : 'Collection'}</span></strong>
      {set.kind === 'event' && set.starts_on && <small>{set.starts_on}{set.ends_on ? ' to ' + set.ends_on : ''}</small>}
      <small>{set.watch_ids.length} {set.watch_ids.length === 1 ? 'source' : 'sources'}{set.watch_ids.length ? ': ' + names(set.watch_ids, sourceOptions) : ''}</small>
      <small>{set.decision_ids.length ? 'Followed by: ' + names(set.decision_ids, decisions) : 'Not followed by a decision yet'}</small>
      {!demo && !editing && <div><button type="button" className="plain" onClick={() => { setKind(set.kind); setEditing(set); }}>Edit</button></div>}
    </li>)}</ul> : !editing && <p className="empty">No collections yet.</p>}
  </section>;
}
