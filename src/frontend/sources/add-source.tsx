'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { Data, Event, LinkIcon, News, Podcast, Social, Video } from '@/frontend/common/icons';
import { AI_PERMISSION } from '@/frontend/common/result-copy';
import type { DetectedSource } from '@/backend/sources/source-detect';
import { catalogBundles, catalogSources, type CatalogBundle, type CatalogSource } from '@/shared/source-catalog';
import { coverageLabels, type SourceCoverage } from '@/shared/source-health';
import { watchDraft, type SourceFormat, type SourceKind } from '@/shared/watch-schema';
import { formatLabels, topicList, type ConnectionOption, type DecisionOption, type Source, type SourceSet, type StagedWatch } from './source-types';

type Tile = 'link' | 'news' | 'podcast' | 'video' | 'event' | 'social' | 'data';
const tiles: { id: Tile; label: string; hint: string }[] = [
  { id: 'link', label: 'Paste a link', hint: 'Cookin works out the type' },
  { id: 'news', label: 'News', hint: 'Blogs, newsletters, releases' },
  { id: 'podcast', label: 'Podcast', hint: 'Episodes and transcripts' },
  { id: 'video', label: 'YouTube', hint: 'Channels and playlists' },
  { id: 'event', label: 'Event', hint: 'Conference bundles' },
  { id: 'social', label: 'Bluesky', hint: 'A public account' },
  { id: 'data', label: 'Data feed', hint: 'JSON or PostgreSQL' },
];
const tileIcons = { link: LinkIcon, news: News, podcast: Podcast, video: Video, event: Event, social: Social, data: Data } as const;
const tileFormat: Partial<Record<Tile, SourceFormat>> = { news: 'news', podcast: 'podcast', video: 'video' };
const placeholders: Partial<Record<Tile, string>> = {
  link: 'https://example.com/blog', news: 'https://example.com/feed', podcast: 'https://feeds.example.com/podcast',
  video: 'https://www.youtube.com/@channel',
};

/** A source ready to confirm: detected, picked from the catalog, entered manually or being edited. */
type Draft = {
  title: string; kind: SourceKind; format: SourceFormat; locator: string; connectionId: string | null;
  coverage?: SourceCoverage; host?: string; hostStatus?: DetectedSource['hostStatus']; preview?: DetectedSource['preview'];
};

/** What Cookin will capture, stated without overclaiming. */
export function coverageNote(format: SourceFormat, coverage?: SourceCoverage) {
  if (format === 'video') return 'Video titles and descriptions. Captions are not read.';
  if (coverage === 'transcript') return 'Episodes with a published transcript are captured with timestamps; others keep their show notes.';
  if (format === 'podcast') return 'Episode show notes. Cookin does not transcribe audio.';
  if (coverage === 'full_text') return 'Article text is captured for new items.';
  return 'Summaries or headlines. Cookin reads up to three new articles in full when the page allows.';
}

const fromCatalog = (source: CatalogSource): Draft => ({
  title: source.title, kind: source.kind, format: source.format, locator: source.locator, connectionId: null, hostStatus: 'allowed',
});

export function AddSource({ workspace, admin, connections, decisions = [], sets = [], target, editing, onStage, onAdded, onDone, onCancel }: {
  workspace: string; admin: boolean; connections: ConnectionOption[];
  /** Decisions and collections offered as links (Sources page). */
  decisions?: DecisionOption[]; sets?: SourceSet[];
  /** A saved decision that new sources report to. */
  target?: string;
  editing?: Source;
  /** Unsaved decision: stage the follow instead of saving it. */
  onStage?: (items: StagedWatch[]) => void;
  /** Saved decision: the sources it now follows, so the page can check them right away. */
  onAdded?: (watchIds: string[]) => void;
  onDone: (message: string) => void; onCancel?: () => void;
}) {
  const router = useRouter();
  const [tile, setTile] = useState<Tile>('link');
  const [link, setLink] = useState('');
  const [manual, setManual] = useState({ handle: '', url: '', connection: '' });
  const [draft, setDraft] = useState<Draft | null>(editing ? {
    title: editing.title, kind: editing.kind === 'sample' ? 'feed' : editing.kind, format: editing.format,
    locator: editing.locator, connectionId: editing.connection_id, coverage: editing.coverage ?? undefined,
  } : null);
  const [bundle, setBundle] = useState<CatalogBundle | null>(null);
  const { task, busy, error } = useTask();
  const catalog = catalogSources.filter(source => !tileFormat[tile] || source.format === tileFormat[tile]);
  const linkable = !onStage && !target;

  function detect() {
    void task(async () => {
      const found = await workspaceRequest<DetectedSource>(workspace, { action: 'detect-source', url: link });
      setDraft({ ...found, connectionId: null });
    });
  }

  function chooseManual() {
    if (tile === 'social') setDraft({ title: manual.handle, kind: 'bluesky', format: 'social', locator: manual.handle.replace(/^@/, ''), connectionId: null });
    else {
      const connection = connections.find(item => item.id === manual.connection);
      const postgres = connection?.provider === 'postgres';
      setDraft({
        title: connection?.label ?? 'Data feed', kind: postgres ? 'postgres' : 'json', format: 'data',
        locator: postgres ? '' : manual.url, connectionId: connection?.id ?? null,
      });
    }
  }

  function submit(form: FormData) {
    void task(async () => {
      if (!draft) return;
      const input = {
        title: String(form.get('title')), kind: draft.kind, format: draft.format, locator: draft.locator,
        topics: topicList(String(form.get('topics') ?? '')), cadence: String(form.get('cadence')),
        active: editing ? form.get('active') === 'on' : true, connectionId: draft.connectionId,
        analysisAllowed: form.get('analysis') === 'on',
      };
      if (onStage) {
        const parsed = watchDraft.safeParse(input);
        if (!parsed.success) throw new Error(parsed.error.issues[0].message);
        onStage([{ key: crypto.randomUUID(), plan: { kind: 'new', input: parsed.data }, title: parsed.data.title,
          locator: parsed.data.locator, cadence: parsed.data.cadence, topics: parsed.data.topics, active: true, sourceKind: parsed.data.kind }]);
        onDone('Added to this draft. It is followed when you save the simulation.');
        return;
      }
      const saved = await workspaceRequest<{ id: string; reused: boolean }>(workspace, { action: 'save-watch', id: editing?.id, input: {
        ...input, decisionIds: target ? [target] : form.getAll('decision'), setIds: form.getAll('set'),
      } });
      onDone(saved.reused ? 'Already following this source. It now reports here too.' : editing ? 'Source saved.'
        : onAdded ? 'Source added.' : 'Source added. Use Check now to read it.');
      onAdded?.([saved.id]);
      router.refresh();
    });
  }

  function submitBundle(form: FormData) {
    void task(async () => {
      if (!bundle) return;
      const analysisAllowed = form.get('analysis') === 'on';
      const cadence = String(form.get('cadence')) as 'daily' | 'weekly';
      if (onStage) {
        onStage(bundle.sources.map(source => ({
          key: crypto.randomUUID(), title: source.title, locator: source.locator, cadence, topics: [], active: true, sourceKind: source.kind,
          plan: { kind: 'new', input: { title: source.title, kind: source.kind, format: source.format, locator: source.locator,
            topics: [], cadence, active: true, connectionId: null, analysisAllowed } },
        })));
        onDone(bundle.title + ' sources added to this draft.');
        return;
      }
      const added = await workspaceRequest<{ watchIds: string[] }>(workspace, { action: 'add-catalog-bundle', bundle: bundle.id, analysisAllowed, cadence,
        decisionIds: target ? [target] : form.getAll('decision') });
      onDone(bundle.title + ' added as an event collection.');
      onAdded?.(added.watchIds);
      router.refresh();
    });
  }

  const links = linkable && (decisions.length > 0 || sets.length > 0) && <fieldset className="fieldset stack">
    <legend>Send matching updates to</legend>
    {decisions.map(decision => <label className="checkbox" key={decision.id}>
      <input type="checkbox" name="decision" value={decision.id} defaultChecked={editing?.decision_ids.includes(decision.id)} />{decision.title}</label>)}
    {!bundle && sets.map(set => <label className="checkbox" key={set.id}>
      <input type="checkbox" name="set" value={set.id} defaultChecked={editing?.set_ids.includes(set.id)} />{set.name} <small className="muted">· {set.kind === 'event' ? 'Event' : 'Collection'}</small></label>)}
  </fieldset>;
  const cadenceAndAi = <>
    <label>Check for updates<select name="cadence" defaultValue={editing?.cadence ?? 'daily'}><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
    <label className="checkbox"><input type="checkbox" name="analysis" defaultChecked={editing?.analysis_allowed ?? false} />
      <span>{AI_PERMISSION} updates from this source<br /><small className="muted">Updates still need your review before they reach a chat or a forecast.</small></span></label>
  </>;

  if (bundle) return <form className="stack" onSubmit={event => { event.preventDefault(); submitBundle(new FormData(event.currentTarget)); }}>
    <h3>{bundle.title}</h3>
    <p className="caption">{bundle.description} {bundle.startsOn} to {bundle.endsOn}.</p>
    <ul className="workspace-list">{bundle.sources.map(source => <li key={source.id}><strong>{source.title}</strong>
      <small>{formatLabels[source.format]} · {coverageNote(source.format)}</small></li>)}</ul>
    {cadenceAndAi}
    {links}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="button primary" disabled={busy}>{onStage ? 'Add to draft' : 'Follow this event'}</button>
      <button type="button" className="button outline" onClick={() => setBundle(null)}>Back</button></div>
  </form>;

  if (draft) return <form className="stack" onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}>
    <div className="source-detected">
      <span className="format-badge">{formatLabels[draft.format]}</span>
      <p className="caption">{draft.locator || 'Read-only PostgreSQL view'}</p>
      {(draft.coverage || draft.kind === 'feed' || draft.kind === 'youtube' || draft.kind === 'publisher') && <p className="caption">
        {draft.coverage && <strong>{coverageLabels[draft.coverage]}. </strong>}{coverageNote(draft.format, draft.coverage)}</p>}
      {draft.hostStatus === 'admit' && <p className="notice">Adding this source lets everyone in this workspace follow sources from {draft.host}.</p>}
      {draft.preview && draft.preview.length > 0 && <ul className="source-preview">{draft.preview.map(item =>
        <li key={item.title}>{item.title}{item.publishedAt ? <small> · {item.publishedAt.slice(0, 10)}</small> : null}</li>)}</ul>}
    </div>
    <label>Name<input name="title" required maxLength={120} defaultValue={draft.title} /></label>
    <label>Topics <small className="muted">Optional, separated by commas. Without topics, updates match the decision’s own words.</small>
      <input name="topics" defaultValue={editing?.topics.join(', ') ?? ''} placeholder="pricing, reporting" /></label>
    {cadenceAndAi}
    {editing && <label className="checkbox"><input type="checkbox" name="active" defaultChecked={editing.active} /> Check on schedule</label>}
    {links}
    {target && <p className="caption">Matching updates go to this decision for review.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="button primary" disabled={busy}>{onStage ? 'Add to draft' : editing ? 'Save source' : 'Follow source'}</button>
      <button type="button" className="button outline" onClick={() => editing ? onCancel?.() : setDraft(null)}>{editing ? 'Cancel' : 'Back'}</button></div>
  </form>;

  return <div className="stack">
    <div className="source-tiles" role="radiogroup" aria-label="Source type">
      {tiles.map(item => {
        const Icon = tileIcons[item.id];
        return <button key={item.id} type="button" role="radio" aria-checked={tile === item.id} className="source-tile"
          onClick={() => setTile(item.id)}><Icon size={18} /><strong>{item.label}</strong><small>{item.hint}</small></button>;
      })}
    </div>
    {placeholders[tile] && <form className="source-link" onSubmit={event => { event.preventDefault(); detect(); }}>
      <label>Link<input type="url" required value={link} onChange={event => setLink(event.target.value)} placeholder={placeholders[tile]} /></label>
      <button className="button primary small" disabled={busy || !link.trim()}>{busy ? 'Checking…' : 'Check link'}</button>
    </form>}
    {placeholders[tile] && !admin && <p className="caption">You can add links from sites your workspace already follows or from the catalog. An admin can add new sites.</p>}
    {tile === 'social' && <form className="source-link" onSubmit={event => { event.preventDefault(); chooseManual(); }}>
      <label>Bluesky handle<input required value={manual.handle} onChange={event => setManual({ ...manual, handle: event.target.value })} placeholder="name.bsky.social" /></label>
      <button className="button primary small">Continue</button>
    </form>}
    {tile === 'data' && <form className="stack" onSubmit={event => { event.preventDefault(); chooseManual(); }}>
      <label>Connection<select value={manual.connection} onChange={event => setManual({ ...manual, connection: event.target.value })}>
        <option value="">Public JSON feed (no credential)</option>
        {connections.filter(item => item.provider === 'json' || item.provider === 'postgres').map(item =>
          <option key={item.id} value={item.id}>{item.label} · {item.provider === 'postgres' ? 'PostgreSQL view' : 'JSON token'}</option>)}
      </select></label>
      {connections.find(item => item.id === manual.connection)?.provider !== 'postgres' &&
        <label>JSON feed URL<input type="url" required value={manual.url} onChange={event => setManual({ ...manual, url: event.target.value })} placeholder="https://example.com/updates.json" /></label>}
      <p className="caption">Data credentials are added by an admin in Settings.</p>
      <div><button className="button primary small">Continue</button></div>
    </form>}
    {tile === 'event' ? <ul className="workspace-list">{catalogBundles.map(item => <li key={item.id}>
      <strong>{item.title}</strong><small>{item.startsOn} to {item.endsOn} · {item.sources.length} sources</small><p className="caption">{item.description}</p>
      <div><button type="button" className="button outline small" onClick={() => setBundle(item)}>Choose</button></div>
    </li>)}</ul> : catalog.length > 0 && tile !== 'social' && tile !== 'data' && <section className="stack" aria-label="Catalog">
      <h3>From the catalog</h3>
      <ul className="source-catalog">{catalog.map(source => <li key={source.id}>
        <button type="button" onClick={() => setDraft(fromCatalog(source))}><strong>{source.title}</strong>
          <small>{formatLabels[source.format]} · {source.description}</small></button></li>)}</ul>
    </section>}
    {error && <p className="error" role="alert">{error}</p>}
    {onCancel && <div><button type="button" className="button outline small" onClick={onCancel}>Cancel</button></div>}
  </div>;
}
