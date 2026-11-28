'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import type { Connection } from '@/backend/integrations/provider-connections';
import type { listWatches } from '@/backend/evidence/source-watches';
import { MAX_PENDING_WATCHES, watchDraft, type PendingWatch, type WatchDraft } from '@/shared/watch-schema';

export type Watch = Awaited<ReturnType<typeof listWatches>>[number];
export type StagedWatch = Pick<WatchDraft, 'title' | 'locator' | 'cadence' | 'topics' | 'active'> & {
  key: string;
  plan: PendingWatch;
  sourceKind: Watch['kind'];
};
const names = {
  feed: 'RSS or Atom feed', publisher: 'Publisher or conference page', bluesky: 'Public Bluesky account',
  youtube: 'YouTube channel or playlist', json: 'HTTPS JSON feed', postgres: 'Read-only PostgreSQL view',
} as const;
type Kind = keyof typeof names;

const examples = [
  { title: 'Anthropic newsroom', kind: 'publisher', locator: 'https://www.anthropic.com/news' },
  { title: 'All-In episodes', kind: 'publisher', locator: 'https://allin.com/episodes' },
  { title: 'NVIDIA GTC keynote', kind: 'publisher', locator: 'https://www.nvidia.com/gtc/keynote/' },
  { title: 'TechCrunch', kind: 'feed', locator: 'https://techcrunch.com/feed/' },
] as const;

export function WatchPanel({ workspace, admin, connections, decisions, watches, target, onReviewSignal, hasTargetSignals, pending, allowedHosts }: {
  workspace: string; admin: boolean; connections: Pick<Connection, 'id' | 'label' | 'provider'>[];
  decisions: { id: string; title: string }[]; watches: Watch[]; target?: string; onReviewSignal?: () => void; hasTargetSignals?: boolean;
  pending?: { items: StagedWatch[]; onChange: (items: StagedWatch[]) => void; allowSample?: boolean }; allowedHosts?: string[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Watch | { key: string; input: WatchDraft } | 'new' | null>(null);
  const [selectedWatch, setSelectedWatch] = useState('');
  const [kind, setKind] = useState<Kind>('feed');
  const [title, setTitle] = useState('');
  const [locator, setLocator] = useState('');
  const { task, busy, error, notice, setNotice } = useTask();
  const old = editing && typeof editing === 'object' && 'id' in editing ? editing : null;
  const staged = editing && typeof editing === 'object' && 'input' in editing ? editing : null;
  const visibleWatches = target ? watches.filter(watch => watch.decision_ids.includes(target)) : watches;
  const availableWatches = pending
    ? watches.filter(watch => (admin || (pending.allowSample && watch.kind === 'sample')) &&
        !pending.items.some(item => item.plan.kind === 'existing' && item.plan.watchId === watch.id))
    : target && admin ? watches.filter(watch => !watch.decision_ids.includes(target)) : [];
  const pendingLimitReached = pending && pending.items.length >= MAX_PENDING_WATCHES;
  const visibleConnections = connections.filter(item => item.provider === kind);

  function edit(watch?: Watch) {
    if (watch?.kind === 'sample') return;
    setKind(watch?.kind ?? 'feed');
    setTitle(watch?.title ?? '');
    setLocator(watch?.locator ?? '');
    setEditing(watch ?? 'new');
  }

  function editStaged(key: string, input: WatchDraft) {
    setKind(input.kind);
    setTitle(input.title);
    setLocator(input.locator);
    setEditing({ key, input });
  }

  return <section className="panel stack">
    <div className="section-heading"><h2>Watchlists</h2>{admin && !editing && <button className="button outline small" disabled={pendingLimitReached} onClick={() => edit()}>Add watch</button>}</div>
    {pending && <p className="caption">{admin || pending.allowSample
      ? 'Watches added here follow this decision after it is saved. Attach a source excerpt to use it in the preview.'
      : 'A workspace admin can add or link watches. You can attach an excerpt to use it in the preview.'}</p>}
    {pendingLimitReached && <p className="caption">Remove a pending follow to make room for another.</p>}
    {!pendingLimitReached && !editing && availableWatches.length > 0 && <form className="stack" onSubmit={event => {
      event.preventDefault();
      const watch = availableWatches.find(item => item.id === selectedWatch);
      if (!watch) return;
      if (pending) {
        pending.onChange([...pending.items, {
          key: watch.id, plan: { kind: 'existing', watchId: watch.id }, title: watch.title, sourceKind: watch.kind,
          locator: watch.locator, cadence: watch.cadence, topics: watch.topics, active: watch.active,
        }]);
        setSelectedWatch('');
        return;
      }
      void task(async () => {
        await workspaceRequest(workspace, { action: 'follow-watch', id: selectedWatch, decision: target });
        setSelectedWatch('');
        setNotice('Watch linked to this decision.');
        router.refresh();
      });
    }}>
      <label>Use an existing watch<select required value={selectedWatch} onChange={event => setSelectedWatch(event.target.value)}>
        <option value="">Select a watch</option>
        {availableWatches.map(watch => <option value={watch.id} key={watch.id}>{watch.title}</option>)}
      </select></label>
      <div><button className="button outline small" disabled={busy || !selectedWatch}>{pending ? 'Add existing watch to draft' : 'Confirm follow'}</button></div>
    </form>}
    {editing && <form key={old?.id ?? staged?.key ?? 'new'} className="stack" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void task(async () => {
        const candidate = {
          title, kind, locator: kind === 'postgres' ? '' : locator, cadence: data.get('cadence'),
          topics: String(data.get('topics')).split(',').map(topic => topic.trim()).filter(Boolean),
          connectionId: data.get('connection') || null, active: data.get('active') === 'on',
        };
        if (pending) {
          const parsed = watchDraft.safeParse(candidate);
          if (!parsed.success) throw new Error(parsed.error.issues[0].message);
          const input = parsed.data;
          if (input.kind === 'feed' || input.kind === 'publisher' || input.kind === 'json') {
            const url = URL.canParse(input.locator) ? new URL(input.locator) : null;
            if (!url || url.protocol !== 'https:' || (allowedHosts && !allowedHosts.includes(url.hostname)) || url.port || url.username || url.password) {
              throw new Error('Use a source URL on an approved HTTPS host.');
            }
          }
          const item = {
            key: staged?.key ?? crypto.randomUUID(), plan: { kind: 'new', input }, title: input.title, sourceKind: input.kind,
            locator: input.locator, cadence: input.cadence, topics: input.topics, active: input.active,
          } satisfies StagedWatch;
          pending.onChange(staged ? pending.items.map(value => value.key === staged.key ? item : value) : [...pending.items, item]);
          setEditing(null);
          return;
        }
        await workspaceRequest(workspace, { action: 'save-watch', id: old?.id, input: {
          ...candidate, decisionIds: target ? [target] : data.getAll('decision'),
        } });
        setEditing(null); setNotice('Watch saved.'); router.refresh();
      });
    }}>
      <h3>{old || staged ? 'Edit watch' : 'Follow an industry source'}</h3>
      {!old && !staged && <details className="evidence-box"><summary>Start from a publisher</summary><div className="actions">
        {examples.map(example => <button type="button" className="button outline small" key={example.title} onClick={() => {
          setTitle(example.title); setKind(example.kind); setLocator(example.locator);
        }}>{example.title}</button>)}
      </div></details>}
      <label>Watch name<input required maxLength={120} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>Source type<select value={kind} onChange={event => setKind(event.target.value as Kind)}>
        {Object.entries(names).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      {kind === 'feed' && <p className="caption">Follow a news or podcast feed. Available show notes can be reviewed as excerpts.</p>}
      {(kind === 'publisher' || kind === 'youtube') && <p className="caption">Discover links and publication dates. Attach a permitted excerpt, recap, or transcript separately.</p>}
      {kind !== 'postgres' && <label>{kind === 'bluesky' ? 'Bluesky handle' : kind === 'youtube' ? 'YouTube channel or playlist URL' : 'Source URL'}
        <input required value={locator} onChange={event => setLocator(event.target.value)} /></label>}
      {['youtube','json','postgres'].includes(kind) && <label>Connection<select name="connection" required={kind !== 'json'} key={kind} defaultValue={staged?.input.connectionId ?? old?.connection_id ?? ''}>
        <option value="">{kind === 'json' ? 'Public feed' : 'Select a connection in Settings'}</option>
        {visibleConnections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>}
      <div className="form-grid"><label>Refresh cadence<select name="cadence" defaultValue={staged?.input.cadence ?? old?.cadence ?? 'daily'}><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
        <label>Topics, separated by commas<input name="topics" defaultValue={(staged?.input.topics ?? old?.topics)?.join(', ') ?? ''} placeholder="Reporting, packaging" /></label></div>
      {target && <p className="caption">Matching updates will go to this decision for review.</p>}
      {!target && !pending && decisions.length > 0 && <fieldset className="fieldset stack"><legend>Send matching updates to</legend>
        {decisions.map(decision => <label className="checkbox" key={decision.id}>
          <input type="checkbox" name="decision" value={decision.id} defaultChecked={old?.decision_ids.includes(decision.id)} />{decision.title}</label>)}
      </fieldset>}
      <label className="checkbox"><input name="active" type="checkbox" defaultChecked={staged?.input.active ?? old?.active ?? true} /> Refresh on schedule</label>
      <div className="actions"><button className="button primary" disabled={busy}>{pending ? staged ? 'Update draft watch' : 'Add new watch to draft' : target ? 'Confirm and save watch' : 'Save watch'}</button>
        <button className="button outline" type="button" onClick={() => setEditing(null)}>Cancel</button></div>
    </form>}
    {pending ? (pending.items.length > 0 && <ul className="workspace-list" aria-label="Pending follows">
      {pending.items.map(item => <li key={item.key}>
        <strong>{item.title}</strong>
        <small>Pending follow · {item.sourceKind === 'sample' ? 'Refresh on demand' : item.active ? item.cadence : 'Paused'}{item.topics.length ? ' · ' + item.topics.join(', ') : ''}</small>
        <div className="actions">
          {item.plan.kind === 'new' && <button className="plain" type="button" onClick={() => {
            if (item.plan.kind === 'new') editStaged(item.key, item.plan.input);
          }}>Edit pending watch</button>}
          <button className="plain" type="button" onClick={() => {
            if (staged?.key === item.key) setEditing(null);
            pending.onChange(pending.items.filter(value => value.key !== item.key));
          }}>Remove pending watch</button>
        </div>
      </li>)}
    </ul>) : visibleWatches.length ? <ul className="workspace-list">{visibleWatches.map(watch => <li key={watch.id}>
      <strong>{watch.title}</strong><small>{watch.kind === 'sample' ? 'Fictional release feed · Refresh on demand' : `${names[watch.kind]} · ${watch.active ? watch.cadence : 'paused'}`} · {watch.status}</small>
      <small>{watch.last_success_at ? 'Last refreshed ' + new Date(watch.last_success_at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'Awaiting first successful refresh'}</small>
      {watch.last_error && <p className="warning">{watch.last_error}</p>}
      <div className="actions"><button className="button outline small" disabled={busy} onClick={() => void task(async () => {
        const output = await workspaceRequest<{ immediate: boolean }>(workspace, { action: 'refresh-watch', id: watch.id });
        setNotice(output.immediate ? 'Refresh finished. Check the watch status.' : 'Refresh queued. Reload the source list to see when it finishes.');
        router.refresh();
      })}>Refresh now</button>
      {watch.kind === 'sample' && watch.last_success_at && (!target || hasTargetSignals !== false) && (target || watch.decision_ids[0]) && <Link href={'/workspace/' + workspace + '/decisions/' + (target ?? watch.decision_ids[0]) + '#watchlist-signals'} onClick={onReviewSignal}>Review decision signal →</Link>}
      {admin && !target && watch.kind !== 'sample' && <button className="plain" onClick={() => edit(watch)}>Edit</button>}</div>
    </li>)}</ul> : <p className="empty">Follow a publisher, podcast, public account, conference channel, or industry database.</p>}
    {!pending && (!target || visibleWatches.length > 0) && <button className="plain" onClick={() => router.refresh()}>Reload source status</button>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
