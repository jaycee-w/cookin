'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import type { ChartPreset } from '@/shared/decision-schema';
import { modelCatalog, type ModelProvider } from '@/shared/model-catalog';
import type { Workspace } from '@/backend/workspaces/workspace-access';
import type { Connection } from '@/backend/integrations/provider-connections';

const oauth = ['slack', 'linear', 'notion'] as const;
const providerNames = {
  slack: 'Slack', linear: 'Linear', notion: 'Notion', deepseek: modelCatalog.deepseek.label, groq: modelCatalog.groq.label, mistral: 'Mistral (retired)',
  datawrapper: 'Datawrapper', youtube: 'YouTube', json: 'HTTPS JSON', postgres: 'PostgreSQL',
} as const;
type Provider = keyof typeof providerNames;

export function WorkspaceSettings({ workspace, connections, members, preset, userId, chatEnabled = false }: {
  workspace: Workspace; connections: Pick<Connection, 'id' | 'provider' | 'label' | 'owner_id'>[];
  members: { email: string; role: string }[]; preset: ChartPreset; userId: string; chatEnabled?: boolean;
}) {
  const router = useRouter();
  const admin = workspace.role === 'admin';
  const [credential, setCredential] = useState<Provider>('deepseek');
  const [provider, setProvider] = useState<ModelProvider | ''>(workspace.model_provider === 'mistral' ? '' : workspace.model_provider ?? '');
  const [chart, setChart] = useState(preset);
  const { task, busy, error, notice, setNotice } = useTask();
  const request = <T,>(value: unknown) => workspaceRequest<T>(workspace.id, value);

  async function update(value: unknown, message: string) {
    await request(value);
    setNotice(message);
    router.refresh();
  }

  return <div className="stack">
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {!workspace.demo && <div className="content-grid">
      <section className="panel stack"><h2>Team members</h2>
        <ul className="workspace-list">{members.map(member => <li key={member.email}>
          <div className="section-heading"><span>{member.email}</span><span className="inline-label">{member.role}</span></div>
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
      <section className="panel stack"><h2>Connected services</h2>
        <div className="actions">{oauth.filter(name => admin || name === 'linear').map(name =>
          <button key={name} className="button outline small" disabled={busy} onClick={() => void task(async () => {
            const output = await request<{ url: string }>({ action: 'oauth-start', provider: name });
            window.location.assign(output.url);
          })}>Connect {providerNames[name]}</button>)}</div>
        {connections.length ? <ul className="workspace-list">{connections.map(item => <li key={item.id}>
          <div className="section-heading"><span>{providerNames[item.provider as Provider]} · {item.label}</span>
            {(item.owner_id === userId || (admin && !item.owner_id)) && <button className="plain" disabled={busy}
              onClick={() => void task(() => update({ action: 'disconnect', id: item.id }, 'Connection removed.'))}>Disconnect</button>}</div>
        </li>)}</ul> : <p className="muted">Connect a service to import evidence, share reports, or configure a watch.</p>}
        {admin && <form className="stack" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          void task(async () => { await update({ action: 'save-connection', provider: credential, label: data.get('label'), key: data.get('key'), view: data.get('view') || undefined, host: data.get('host') || undefined }, 'Credential saved.'); form.reset(); });
        }}>
          <hr />
          <label>Credential type<select value={credential} onChange={event => setCredential(event.target.value as Provider)}>
            {(['deepseek','groq','datawrapper','youtube','json','postgres'] as const).map(name => <option key={name} value={name}>{providerNames[name]}</option>)}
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
    {admin && <div className="content-grid">
      {!workspace.demo && <form id="model-settings" className="panel stack" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void task(() => update({ action: 'model-settings', provider: provider || null, model: provider ? modelCatalog[provider].id : null,
          allowPrivate: data.get('private') === 'on', allowExport: data.get('export') === 'on' }, 'Model and export settings saved.'));
      }}>
        <h2>Model and export settings</h2>
        <label>Foundation model provider<select value={provider} onChange={event => setProvider(event.target.value as typeof provider)}>
          <option value="">Manual assumptions</option><option value="deepseek">DeepSeek</option><option value="groq">Groq · GPT-OSS 120B</option>
        </select></label>
        {provider && <p className="caption">{chatEnabled ? 'Assumption estimation model ' : 'Model '}{modelCatalog[provider].id}</p>}
        {chatEnabled && provider && <p className="caption">{provider === 'deepseek'
          ? 'Simulate uses DeepSeek V4 Pro without reasoning in Instant and DeepSeek Flash with reasoning in Thinking. Choose the response mode in the chat.'
          : `Simulate uses ${modelCatalog.groq.id} with lower reasoning effort in Instant and more reasoning in Thinking.`}</p>}
        {provider === 'groq' && <label className="checkbox"><input name="private" type="checkbox" defaultChecked={workspace.model_provider === 'groq' && workspace.private_model_approved} />
          Allow private evidence in background estimates for saved runs.</label>}
        {chatEnabled && <p className="caption">Chat uses each file’s Allow model analysis setting in Manage evidence. No additional private-model switch is required for chat.</p>}
        <label className="checkbox"><input name="export" type="checkbox" defaultChecked={workspace.datawrapper_approved} />
          Allow editors to send approved aggregate tables to Datawrapper.</label>
        <div><button className="button primary" disabled={busy}>Save approvals</button></div>
      </form>}
      <form className="panel stack" onSubmit={event => {
        event.preventDefault();
        void task(() => update({ action: 'preset', input: chart }, 'Chart defaults saved.'));
      }}>
        <h2>Default chart</h2>
        <label>Chart title<input value={chart.title} maxLength={120} placeholder="Use the decision metric" onChange={e => setChart({ ...chart, title: e.target.value })} /></label>
        <label>Default view<select value={chart.view} onChange={e => setChart({ ...chart, view: e.target.value as ChartPreset['view'] })}>
          <option value="trend">Trend and uncertainty</option><option value="comparison">Target hit rate</option></select></label>
        <div className="form-grid">{chart.colors.map((color, i) => <fieldset className="fieldset" key={i}>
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
