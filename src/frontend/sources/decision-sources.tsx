'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { MAX_PENDING_WATCHES } from '@/shared/watch-schema';
import { AddSource } from './add-source';
import { SourceCheckSummary } from './source-check';
import { formatLabels, type ConnectionOption, type DecisionCheck, type Source, type SourceSet, type StagedWatch } from './source-types';

/**
 * "+ → Add sources" on a decision. A saved decision follows sources and
 * collections immediately and checks them right away, showing what matched.
 * An unsaved one stages them; `save-preview` creates the follows together
 * with the decision.
 */
export function DecisionSources({ workspace, admin, demo, connections, sources, sets, decision, pending, onCheck }: {
  workspace: string; admin: boolean; demo: boolean; connections: ConnectionOption[];
  sources: Source[]; sets: SourceSet[];
  /** Saved decision ID; absent before the first save. */
  decision?: string;
  pending?: { items: StagedWatch[]; onChange: (items: StagedWatch[]) => void };
  /** Saved decision: checks the given sources now (`check-sources`). */
  onCheck?: (watchIds: string[]) => Promise<DecisionCheck>;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState('');
  const [adding, setAdding] = useState(false);
  const [check, setCheck] = useState<DecisionCheck>();
  const { task, busy, error, notice, setNotice } = useTask();
  const checking = useTask();

  /** The first check after a follow: read the sources now instead of waiting for their schedule. */
  function checkNow(watchIds: string[]) {
    if (!onCheck || !watchIds.length) return;
    setCheck(undefined);
    void checking.task(async () => setCheck(await onCheck(watchIds)));
  }
  const staged = pending?.items ?? [];
  const followed = decision ? sources.filter(source => source.target_ids.includes(decision)) : [];
  const followedSets = decision ? sets.filter(set => set.decision_ids.includes(decision)) : [];
  const isStaged = (id: string) => staged.some(item => (item.plan.kind === 'existing' && item.plan.watchId === id) || (item.plan.kind === 'set' && item.plan.setId === id));
  const availableSources = sources.filter(source => (!demo || source.kind === 'sample') && !followed.includes(source) && !isStaged(source.id));
  const availableSets = demo ? [] : sets.filter(set => !followedSets.includes(set) && !isStaged(set.id));
  const full = staged.length >= MAX_PENDING_WATCHES;

  function followExisting() {
    const source = sources.find(item => item.id === choice);
    const set = sets.find(item => item.id === choice);
    if (!source && !set) return;
    if (pending) {
      pending.onChange([...staged, source
        ? { key: source.id, plan: { kind: 'existing', watchId: source.id }, title: source.title, sourceKind: source.kind,
          locator: source.locator, cadence: source.cadence, topics: source.topics, active: source.active }
        : { key: set!.id, plan: { kind: 'set', setId: set!.id }, title: set!.name, sourceKind: 'set',
          locator: '', cadence: 'daily', topics: [], active: true }]);
      setChoice('');
      return;
    }
    void task(async () => {
      await workspaceRequest(workspace, source
        ? { action: 'follow-watch', id: source.id, decision }
        : { action: 'follow-source-set', id: set!.id, decision });
      setChoice('');
      setNotice('Now following ' + (source?.title ?? set!.name) + '.');
      router.refresh();
      checkNow(source ? [source.id] : set!.watch_ids);
    });
  }

  return <div className="stack">
    {pending && <p className="caption">Sources added here are followed when you save the simulation.</p>}
    {(followed.length > 0 || followedSets.length > 0 || staged.length > 0) && <ul className="workspace-list" aria-label="Sources for this decision">
      {staged.map(item => <li key={item.key}><strong>{item.title}</strong>
        <small>{item.sourceKind === 'set' ? 'Collection' : 'Source'} · Followed on save</small>
        <div><button type="button" className="plain" onClick={() => pending?.onChange(staged.filter(value => value.key !== item.key))}>Remove</button></div></li>)}
      {followedSets.map(set => <li key={set.id}><strong>{set.name}</strong><small>{set.kind === 'event' ? 'Event' : 'Collection'} · {set.watch_ids.length} sources</small></li>)}
      {followed.map(source => <li key={source.id}><strong>{source.title}</strong>
        <small>{source.kind === 'sample' ? 'Fictional source' : formatLabels[source.format]}{source.decision_ids.includes(decision!) ? '' : ' · through a collection'}</small></li>)}
    </ul>}
    {full && <p className="caption">Remove a staged source to add another.</p>}
    {!full && (availableSources.length > 0 || availableSets.length > 0) && <form className="source-link" onSubmit={event => { event.preventDefault(); followExisting(); }}>
      <label>Use a source or collection you already follow<select value={choice} onChange={event => setChoice(event.target.value)}>
        <option value="">Choose…</option>
        {availableSets.length > 0 && <optgroup label="Collections and events">{availableSets.map(set => <option key={set.id} value={set.id}>{set.name}</option>)}</optgroup>}
        {availableSources.length > 0 && <optgroup label="Sources">{availableSources.map(source => <option key={source.id} value={source.id}>{source.title}</option>)}</optgroup>}
      </select></label>
      <button className="button outline small" disabled={busy || checking.busy || !choice}>{pending ? 'Add to draft' : 'Follow'}</button>
    </form>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {checking.busy && <p className="caption" role="status">Checking for items that match this decision… A new feed can take up to half a minute.</p>}
    {checking.error && <p className="error" role="alert">{checking.error}</p>}
    {check && <SourceCheckSummary check={check} />}
    {demo ? <p className="caption">The sample follows a fictional source. Sign in to follow live sources.</p>
      : !full && (adding ? <section className="panel stack" aria-label="Add a new source">
        <AddSource workspace={workspace} admin={admin} connections={connections} target={decision}
          onStage={pending ? items => pending.onChange([...staged, ...items].slice(0, MAX_PENDING_WATCHES)) : undefined}
          onAdded={onCheck ? checkNow : undefined}
          onCancel={() => setAdding(false)} onDone={message => { setAdding(false); setNotice(message); }} />
      </section> : <div><button type="button" className="button primary small" onClick={() => setAdding(true)}>Add a new source</button></div>)}
  </div>;
}
