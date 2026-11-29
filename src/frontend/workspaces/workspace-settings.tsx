'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { aiStatusLine } from '@/frontend/common/use-ai-status';
import { AI_PERMISSION, resultLabels } from '@/frontend/common/result-copy';
import type { ChartPreset } from '@/shared/decision-schema';
import { modelCatalog, type ModelProvider } from '@/shared/model-catalog';
import type { Workspace } from '@/backend/workspaces/workspace-access';
import type { Connection } from '@/backend/integrations/provider-connections';
import type { AiStatus } from '@/backend/models/model-access';

const oauth = ['slack', 'linear', 'notion'] as const;
const providerNames = {
  slack: 'Slack', linear: 'Linear', notion: 'Notion', deepseek: modelCatalog.deepseek.label, groq: modelCatalog.groq.label, mistral: 'Mistral (retired)',
  datawrapper: 'Datawrapper', youtube: 'YouTube', json: 'HTTPS JSON', postgres: 'PostgreSQL',
} as const;
type Provider = keyof typeof providerNames;
/** Data-source and export credentials. Model keys live in the AI panel. */
const sourceCredentials = ['datawrapper', 'youtube', 'json', 'postgres'] as const;
type SourceCredential = typeof sourceCredentials[number];

export function WorkspaceSettings({ workspace, connections, members, preset, userId, aiStatus, credentialMode }: {
  workspace: Workspace; connections: Pick<Connection, 'id' | 'provider' | 'label' | 'owner_id'>[];
  members: { email: string; role: string }[]; preset: ChartPreset; userId: string;
  aiStatus: AiStatus | null; credentialMode: 'managed' | 'own_key';
}) {
  const router = useRouter();
  const admin = workspace.role === 'admin';
  const [credential, setCredential] = useState<SourceCredential>('datawrapper');
  const [ownKey, setOwnKey] = useState(credentialMode === 'own_key');
  const [provider, setProvider] = useState<ModelProvider>(workspace.model_provider === 'groq' ? 'groq' : 'deepseek');
  const [chart, setChart] = useState(preset);
  const { task, busy, error, notice, setNotice } = useTask();
  const request = <T,>(value: unknown) => workspaceRequest<T>(workspace.id, value);
  const modelKeyConnected = connections.some(item => item.provider === provider && !item.owner_id);
  const currentModel = {
    provider: workspace.model_provider === 'mistral' ? null : workspace.model_provider,
    model: workspace.model_provider === 'mistral' ? null : workspace.model_name,
  };

  async function update(value: unknown, message: string) {
    await request(value);
    setNotice(message);
    router.refresh();
  }

  /** Saves the BYOK provider and (optionally) a new key, then switches the workspace to its own key. */
  async function saveOwnKey(form: HTMLFormElement) {
    const data = new FormData(form);
    const key = String(data.get('key') ?? '').trim();
    if (key) await request({ action: 'save-connection', provider, label: providerNames[provider] + ' key', key });
    else if (!modelKeyConnected) throw new Error('Enter an API key for ' + providerNames[provider] + '.');
    await request({ action: 'model-settings', provider, model: modelCatalog[provider].id,
      allowPrivate: workspace.private_model_approved && provider === 'groq', allowExport: workspace.datawrapper_approved });
    await update({ action: 'ai-credential-mode', mode: 'own_key' }, 'This workspace now uses its own model key.');
    form.reset();
  }

  return <div className="stack">
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}

    {!workspace.demo && <section id="ai" className="panel stack settings-section">
      <div className="section-heading"><h2>AI</h2>
        <span className="inline-label">{aiStatus?.source === 'cookin' ? 'Provided by Cookin' : aiStatus?.source === 'workspace' ? 'Own key' : 'Unavailable'}</span></div>
      {aiStatus?.source === 'cookin' && aiStatus.available && aiStatus.remaining !== null && aiStatus.limit ? <div className="allowance-block">
        <p className="allowance">{aiStatus.remaining}<small>of {aiStatus.limit} replies left today</small></p>
        <div className="meter" role="meter" aria-label="AI replies left today" aria-valuemin={0} aria-valuemax={aiStatus.limit} aria-valuenow={aiStatus.remaining}>
          <span style={{ width: Math.round((aiStatus.remaining / aiStatus.limit) * 100) + '%' }} /></div>
      </div> : <p>{aiStatusLine(aiStatus) ?? 'Checking AI availability…'}</p>}
      <p className="caption">Cookin pays for and limits model usage for team workspaces. Each file’s “{AI_PERMISSION}” setting still decides what the AI sees.</p>
      {admin && <details open={ownKey}>
        <summary>Use your own API key (advanced)</summary>
        <div className="stack top-gap">
          <label className="checkbox"><input type="checkbox" checked={ownKey} disabled={busy} onChange={event => {
            const next = event.target.checked;
            setOwnKey(next);
            if (!next && credentialMode === 'own_key') {
              void task(() => update({ action: 'ai-credential-mode', mode: 'managed' }, 'This workspace now uses Cookin-provided AI.'));
            }
          }} /> Bill AI to our own model account instead of Cookin</label>
          {ownKey && <form className="stack" onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            void task(() => saveOwnKey(form));
          }}>
            <label>Provider<select value={provider} onChange={event => setProvider(event.target.value as ModelProvider)}>
              <option value="deepseek">DeepSeek</option><option value="groq">Groq · GPT-OSS 120B</option>
            </select></label>
            <label>{modelKeyConnected ? 'Replace API key (optional)' : 'API key'}
              <input name="key" type="password" autoComplete="new-password" maxLength={4000} required={!modelKeyConnected} /></label>
            <p className="caption">Keys are encrypted and never shown again. Cookin does not fall back to its own account if this key fails.</p>
            <div><button className="button outline" disabled={busy}>Use this key</button></div>
          </form>}
        </div>
      </details>}
    </section>}

    {!workspace.demo && <div className="settings-grid">
      <section className="panel stack settings-section"><h2>Team members</h2>
        <ul className="workspace-list">{members.map(member => <li key={member.email}>
          <div className="member-row"><span>{member.email}</span><span className="inline-label">{member.role === 'admin' ? 'Admin' : 'Editor'}</span></div>
          {admin && member.role === 'editor' && <div><button className="plain" disabled={busy} onClick={() => void task(() =>
            update({ action: 'invite', email: member.email, remove: true }, 'Workspace access removed.'))}>Remove editor</button></div>}
        </li>)}</ul>
        {admin && <form className="stack" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const email = new FormData(form).get('email');
          void task(async () => { await update({ action: 'invite', email }, 'Editor added. Share the workspace link with the invitee.'); form.reset(); });
        }}>
          <label>Editor’s email<input required type="email" name="email" /></label>
          <div className="actions"><button className="button outline" disabled={busy}>Add editor</button>
            <button type="button" className="plain" onClick={() => void task(async () => {
              await navigator.clipboard.writeText(window.location.origin + '/workspace/' + workspace.id);
              setNotice('Workspace link copied.');
            })}>Copy workspace link</button></div>
        </form>}
      </section>
      <section className="panel stack settings-section"><h2>Connected services</h2>
        <div className="actions">{oauth.filter(name => admin || name === 'linear').map(name =>
          <button key={name} className="button outline small" disabled={busy} onClick={() => void task(async () => {
            const output = await request<{ url: string }>({ action: 'oauth-start', provider: name });
            window.location.assign(output.url);
          })}>Connect {providerNames[name]}</button>)}</div>
        {connections.length ? <ul className="workspace-list">{connections.map(item => <li key={item.id}>
          <div className="member-row"><span>{providerNames[item.provider as Provider]} · {item.label}</span>
            {(item.owner_id === userId || (admin && !item.owner_id)) && <button className="plain" disabled={busy}
              onClick={() => void task(() => update({ action: 'disconnect', id: item.id }, 'Connection removed.'))}>Disconnect</button>}</div>
        </li>)}</ul> : <p className="muted">Connect a service to import evidence, share reports, or follow a source.</p>}
        {admin && <form className="stack" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          void task(async () => {
            await update({ action: 'save-connection', provider: credential, label: data.get('label'), key: data.get('key'),
              view: data.get('view') || undefined, host: data.get('host') || undefined }, 'Credential saved.');
            form.reset();
          });
        }}>
          <hr />
          <label>Credential type<select value={credential} onChange={event => setCredential(event.target.value as SourceCredential)}>
            {sourceCredentials.map(name => <option key={name} value={name}>{providerNames[name]}</option>)}
          </select></label>
          <label>Connection label<input required name="label" maxLength={100} placeholder={providerNames[credential]} /></label>
          <label>{credential === 'postgres' ? 'Read-only connection URL' : 'API key or token'}
            <input required name="key" type="password" autoComplete="new-password" maxLength={4000} /></label>
          {credential === 'json' && <label>Approved hostname<input name="host" required placeholder="data.example.com" /></label>}
          {credential === 'postgres' && <label>Approved view<input name="view" required placeholder="public.industry_signals" /></label>}
          <div><button className="button outline" disabled={busy}>Save credential</button></div>
        </form>}
      </section>
    </div>}

    {admin && <div className="settings-grid">
      {!workspace.demo && <form id="exports" className="panel stack settings-section" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void task(() => update({ action: 'model-settings', ...currentModel,
          allowPrivate: workspace.private_model_approved, allowExport: data.get('export') === 'on' }, 'Export settings saved.'));
      }}>
        <h2>Exports</h2>
        <label className="checkbox"><input name="export" type="checkbox" defaultChecked={workspace.datawrapper_approved} />
          Allow editors to send approved aggregate tables to Datawrapper.</label>
        <div><button className="button primary" disabled={busy}>Save export settings</button></div>
      </form>}
      <form className="panel stack settings-section" onSubmit={event => {
        event.preventDefault();
        void task(() => update({ action: 'preset', input: chart }, 'Chart defaults saved.'));
      }}>
        <h2>Default chart</h2>
        <label>Chart title<input value={chart.title} maxLength={120} placeholder="Use the decision metric" onChange={e => setChart({ ...chart, title: e.target.value })} /></label>
        <label>Default view<select value={chart.view} onChange={e => setChart({ ...chart, view: e.target.value as ChartPreset['view'] })}>
          <option value="trend">Trend and likely range</option><option value="comparison">{resultLabels.targetHit}</option></select></label>
        <div className="swatch-grid">{chart.colors.map((color, i) => <fieldset className="fieldset stack" key={i}>
          <legend>Option {i + 1}</legend>
          <label>Color<input type="color" aria-label={'Color for option ' + (i + 1)} value={color}
            onChange={e => setChart({ ...chart, colors: chart.colors.map((value, j) => j === i ? e.target.value : value) })} /></label>
          <label>Marker<select value={chart.markers[i]} onChange={e => setChart({
            ...chart, markers: chart.markers.map((value, j) => j === i ? e.target.value as ChartPreset['markers'][number] : value),
          })}><option value="circle">Circle</option><option value="square">Square</option><option value="diamond">Diamond</option><option value="triangle-up">Triangle</option></select></label>
        </fieldset>)}</div>
        <div><button className="button primary" disabled={busy}>Save chart defaults</button></div>
      </form>
    </div>}
  </div>;
}
