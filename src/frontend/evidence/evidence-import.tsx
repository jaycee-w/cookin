'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { parseLocalFile } from '@/frontend/evidence/file-parser';
import type { Evidence, EvidenceInput } from '@/shared/decision-schema';
import { textExcerpts } from '@/shared/text-excerpts';
import type { Connection } from '@/backend/integrations/provider-connections';
import { DataUse, ModelDataUseNotice } from './data-use';
import { AI_PERMISSION } from '@/frontend/common/result-copy';

type ImportMethod = 'file' | 'text' | 'web' | 'linear' | 'notion';
type Preview = { item: EvidenceInput; token?: string };

/** The source key a save uses: without a server preview token, an HTTPS origin names the source. */
function savedSourceKey(preview: Preview) {
  const origin = preview.item.origin.trim();
  return !preview.token && origin.startsWith('https://') ? origin : preview.item.sourceKey;
}

export function ImportPanel({ workspace, connections, slack, hosts, demo, source, onSaved }: {
  workspace: string; connections: Pick<Connection, 'id' | 'label' | 'provider'>[]; slack?: string; hosts: string[]; demo: boolean; source?: Pick<Evidence, 'title' | 'origin' | 'publishedAt'>; onSaved?: (item: Evidence) => void;
}) {
  const router = useRouter();
  const [method, setMethod] = useState<ImportMethod>(source ? 'text' : 'file');
  const [file, setFile] = useState<File>();
  const [locator, setLocator] = useState('');
  const [title, setTitle] = useState(source?.title ?? '');
  const [connection, setConnection] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [scanPages, setScanPages] = useState<number[]>([]);
  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const [selection, setSelection] = useState<number[]>([]);
  const usedSlack = useRef(false);
  const { task, busy, error, notice, setNotice } = useTask();
  const available = connections.filter(item => item.provider === method);

  /**
   * Shows a preview. Outside the demo, "Allow AI to read" starts from the source's current setting,
   * so re-importing a source keeps that setting unless the box is changed (the save applies the box).
   */
  async function show(next: Preview, selected = true) {
    let shown: Preview = !next.token && source ? { ...next, item: {
      ...next.item, origin: source.origin, publishedAt: source.publishedAt, kind: 'market',
    } } : next;
    if (!demo) {
      const current = await workspaceRequest<{ allowed: boolean }>(workspace, { action: 'evidence-permission', sourceKey: savedSourceKey(shown) });
      shown = { ...shown, item: { ...shown.item, modelAllowed: current.allowed } };
    }
    setPreview(shown);
    setSelection(selected ? next.item.excerpts.map((_, index) => index) : []);
  }

  useEffect(() => {
    if (!slack || usedSlack.current) return;
    usedSlack.current = true;
    void task(async () => show(await workspaceRequest<Preview>(workspace, { action: 'preview-source', provider: 'slack', locator: slack })));
  }, [slack, workspace, task]);

  async function makePreview() {
    setScanPages([]); setSelectedPages([]);
    if (method === 'file') {
      if (!file) throw new Error('Choose a file first.');
      const result = await parseLocalFile(file);
      await show({ item: result.item });
      setScanPages(result.scanned);
      if (result.truncated) setNotice('This preview contains the first supported rows or pages. Split the file to import a later section.');
      return;
    }
    if (method === 'text') {
      const excerpts = textExcerpts(locator, 'Pasted notes');
      if (!excerpts.length) throw new Error('Add text to your source.');
      await show({ item: {
        title, excerpts, kind: 'internal', coverage: 'excerpt', origin: 'Pasted notes',
        sourceKey: 'text:' + title.toLowerCase(), modelAllowed: false,
      } });
      return;
    }
    await show(await workspaceRequest<Preview>(workspace, { action: 'preview-source', provider: method, locator, connection: connection || undefined }));
  }

  return <section className="panel stack">
    <h2>Import evidence</h2>
    <ModelDataUseNotice />
    <DataUse workspace={workspace} />
    {demo && <p className="caption">Use fictional files and notes in this sample workspace.</p>}
    <form className="stack" onSubmit={event => { event.preventDefault(); void task(makePreview); }}>
      <label>Import from<select value={method} onChange={event => {
        const next = event.target.value as ImportMethod;
        setMethod(next); setLocator(next === 'web' ? source?.origin ?? '' : ''); setConnection(''); setPreview(null); setScanPages([]);
      }}>
        <option value="file">File</option><option value="text">Pasted text</option>
        {!demo && <><option value="web">Webpage or publisher transcript</option>
          <option value="linear">Linear issue</option><option value="notion">Notion page</option></>}
      </select></label>
      {method === 'file' && <>
        <label>Choose file<input type="file" required accept=".csv,.xlsx,.docx,.pdf,.txt,.md,.html,.vtt,.srt,.xls,.doc" onChange={event => {
          setFile(event.target.files?.[0]); setPreview(null); setScanPages([]);
        }} /></label>
        <p className="caption">CSV, XLSX, DOCX, PDF, text, Markdown, HTML, VTT, or SRT. Files are parsed on this device.</p>
      </>}
      {method === 'text' && <>
        <label>Source title<input required maxLength={240} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>Notes or excerpt<textarea required maxLength={32000} value={locator} onChange={event => setLocator(event.target.value)} /></label>
      </>}
      {method === 'web' && <>
        <label>Public URL<input type="url" required value={locator} onChange={event => setLocator(event.target.value)} /></label>
        <details className="evidence-box"><summary>Approved source hosts</summary><p>{hosts.join(', ')}</p></details>
      </>}
      {(method === 'linear' || method === 'notion') && <>
        <label>Connection<select required value={connection} onChange={event => setConnection(event.target.value)}>
          <option value="">Select a connected account</option>{available.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <label>{method === 'linear' ? 'Issue URL or identifier' : 'Page URL or ID'}<input required value={locator} onChange={event => setLocator(event.target.value)} /></label>
      </>}
      <div><button className="button outline" disabled={busy}>Preview import</button></div>
      {demo && method === 'file' && <div><button className="plain" type="button" disabled={busy} onClick={() => void task(async () => {
        setScanPages([]); setSelectedPages([]);
        const sample = new File(['Segment,Observation\nPro,12 of 20 pilot accounts ran Advanced Reports\nEnterprise,5 of 8 pilot accounts used scheduled exports'], 'Pilot usage.csv', { type: 'text/csv' });
        const result = await parseLocalFile(sample);
        await show({ item: result.item });
      })}>Preview a sample CSV</button></div>}
      {!demo && <p className="caption">For Slack, start from the Import to Cookin’ message shortcut.</p>}
    </form>
    {scanPages.length > 0 && <div className="evidence-box stack">
      <h3>Scanned PDF pages</h3><p className="caption">Select up to five pages for local English OCR.</p>
      <div className="actions">{scanPages.map(page => <label className="checkbox" key={page}>
        <input type="checkbox" checked={selectedPages.includes(page)} disabled={selectedPages.length >= 5 && !selectedPages.includes(page)}
          onChange={event => setSelectedPages(event.target.checked ? [...selectedPages, page] : selectedPages.filter(value => value !== page))} />
        Page {page}</label>)}</div>
      <div><button className="button outline small" disabled={busy || !selectedPages.length} onClick={() => void task(async () => {
        const parsed = await parseLocalFile(file!, { pages: selectedPages, ocr: true });
        if (!parsed.item.excerpts.length) throw new Error('OCR could not read the selected pages.');
        await show({ item: { ...parsed.item, excerpts: [...(preview?.item.excerpts ?? []), ...parsed.item.excerpts].slice(0, 75) } });
        setScanPages(scanPages.filter(page => !selectedPages.includes(page) || parsed.scanned.includes(page)));
        setSelectedPages([]);
      })}>Read selected pages</button></div>
    </div>}
    {preview && <form className="stack" onSubmit={event => {
      event.preventDefault();
      const publishedOn = new FormData(event.currentTarget).get('publishedOn');
      let publishedAt = preview.item.publishedAt;
      if (typeof publishedOn === 'string' && publishedOn !== publishedAt?.slice(0, 10)) {
        publishedAt = publishedOn ? publishedOn + 'T00:00:00.000Z' : undefined;
      }
      void task(async () => {
        const origin = preview.item.origin.trim();
        if (!preview.token && origin.includes('://')) {
          const url = new URL(origin);
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS source URL without credentials.');
        }
        const item = await workspaceRequest<Evidence>(workspace, { action: 'save-source', previewToken: preview.token,
          input: {
            ...preview.item, origin, publishedAt, sourceKey: savedSourceKey(preview),
            excerpts: preview.item.excerpts.filter((_, index) => selection.includes(index)),
          } });
        onSaved?.(item);
        setNotice('Evidence saved.');
        setPreview(null);
        setScanPages([]);
        if (slack) router.replace('/workspace/' + workspace + '/sources');
        else router.refresh();
      });
    }}>
      <hr /><h3>Review excerpts</h3>
      <p className="caption">Coverage · {preview.item.coverage}</p>
      <label>Title<input value={preview.item.title} maxLength={240} required onChange={event => setPreview({ ...preview, item: { ...preview.item, title: event.target.value } })} /></label>
      {!preview.token && <label>Source type<select value={preview.item.kind} onChange={event => setPreview({ ...preview, item: { ...preview.item, kind: event.target.value as EvidenceInput['kind'] } })}>
        <option value="internal">Company evidence</option><option value="market">Public market evidence</option></select></label>}
      {!demo && <details className="evidence-box" open={source ? true : undefined}>
        <summary>Source details</summary>
        {preview.token ? <p className="caption">{preview.item.origin}</p> : <label>Original link or source name
          <input maxLength={700} value={preview.item.origin} onChange={event => setPreview({ ...preview, item: { ...preview.item, origin: event.target.value } })} />
        </label>}
        {preview.token && preview.item.publishedAt && <p className="caption">Published {preview.item.publishedAt.slice(0, 10)}</p>}
        {!preview.token && <label>Published or recorded on<input type="date" name="publishedOn"
          key={preview.item.sourceKey} defaultValue={preview.item.publishedAt?.slice(0, 10) ?? ''} /></label>}
      </details>}
      <div className="preview-list stack">
        {preview.item.excerpts.map((excerpt, index) => <div className="evidence-box" key={index}>
          <label className="checkbox"><input type="checkbox" checked={selection.includes(index)} onChange={event => setSelection(event.target.checked ? [...selection, index] : selection.filter(value => value !== index))} />{excerpt.locator}</label>
          {!demo && selection.includes(index) && <label>Excerpt {index + 1} locator
            <input required maxLength={240} placeholder="Session, chapter, or timestamp" value={excerpt.locator}
              onChange={event => setPreview({ ...preview, item: { ...preview.item, excerpts: preview.item.excerpts.map((value, i) => i === index ? { ...value, locator: event.target.value } : value) } })} />
          </label>}
          {selection.includes(index) && <textarea aria-label={'Edit ' + excerpt.locator} value={excerpt.text} required maxLength={4500}
            onChange={event => setPreview({ ...preview, item: { ...preview.item, excerpts: preview.item.excerpts.map((value, i) => i === index ? { ...value, text: event.target.value } : value) } })} />}
        </div>)}
      </div>
      {!demo && <label className="checkbox"><input type="checkbox" checked={preview.item.modelAllowed} onChange={event => setPreview({ ...preview, item: { ...preview.item, modelAllowed: event.target.checked } })} /> {AI_PERMISSION} the selected excerpts</label>}
      <div className="actions"><button className="button primary" disabled={busy || (!selection.length && preview.item.coverage !== 'metadata')}>Save evidence</button>
        <button className="button outline" type="button" onClick={() => { setPreview(null); setScanPages([]); setSelectedPages([]); }}>Cancel</button></div>
    </form>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
