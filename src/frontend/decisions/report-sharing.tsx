'use client';

import { useEffect, useRef, useState } from 'react';
import { ResultTable } from '@/frontend/decisions/simulation-chart';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { External } from '@/frontend/common/icons';
import type { Run } from '@/backend/decisions/decision-records';
import type { Connection } from '@/backend/integrations/provider-connections';

type Grant = { email: string; revoked_at: string | null };
type Delivery = { status: string; receipt: { url?: string; error?: string } | null };
const providers = ['slack', 'linear', 'notion', 'datawrapper'] as const;
type Provider = typeof providers[number];

export function Sharing({ workspace, run, connections, demo, datawrapperApproved, open, onOpenChange: setOpen }: {
  workspace: string; run: Run; connections: Pick<Connection, 'id' | 'label' | 'provider'>[]; demo: boolean;
  datawrapperApproved: boolean; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const [grants, setGrants] = useState<Grant[]>([]);
  const [email, setEmail] = useState('');
  const [connectionId, setConnectionId] = useState(() => connections.find(item => item.provider === 'datawrapper')?.id ?? '');
  const [destination, setDestination] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const deliveryRequest = useRef<string | null>(null);
  const { task, busy, error, notice, setNotice } = useTask();
  const available = connections.filter(c => providers.includes(c.provider as Provider));
  const connection = available.find(c => c.id === connectionId);
  const chartBlocked = connection?.provider === 'datawrapper' && !datawrapperApproved;
  const report = '/reports/' + run.id;
  useEffect(() => {
    if (!open || demo) return;
    void workspaceRequest<Grant[]>(workspace, { action: 'grants', run: run.id }).then(setGrants).catch(() => {});
  }, [demo, open, run.id, workspace]);

  function resetDelivery() {
    setConfirm(false);
    setDelivery(null);
    deliveryRequest.current = null;
  }

  const aggregates = run.result?.options.map(option => <p key={option.id}>{option.name} · {Math.round(option.targetHit * 1000) / 10}%</p>);
  if (!open) return <button className="button outline" onClick={() => setOpen(true)}>{demo ? 'Preview report and export' : 'Share or export'}</button>;
  return <section className="panel stack" aria-label="Share saved run">
    <div className="section-heading"><h2>Share this run</h2><button className="button quiet small" onClick={() => setOpen(false)}>Close</button></div>
    {!demo && <section className="stack" aria-label="Export saved simulation">
      <h3>Export this saved simulation</h3>
      <p className="caption">Choose a connected app. Datawrapper receives the option labels and each option’s chance of hitting the target, for an unpublished chart.</p>
    {available.length > 0 && <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (!connection || !confirm || chartBlocked) return;
      void task(async () => {
        deliveryRequest.current ??= crypto.randomUUID();
        const response = await workspaceRequest<Delivery>(workspace, {
          action: 'deliver', run: run.id, requestId: deliveryRequest.current, provider: connection.provider,
          connection: connection.id, destination: connection.provider === 'datawrapper' ? 'chart draft' : destination,
        });
        setDelivery(response);
        setConfirm(false);
        if (response.status === 'sent') setNotice(connection.provider === 'datawrapper' ? 'Datawrapper draft created.' : 'Report link sent.');
      });
    }}>
      <label>Send or export to<select value={connectionId} onChange={event => { setConnectionId(event.target.value); setDestination(''); resetDelivery(); }}>
        <option value="">Choose a connected service</option>
        {available.map(c => <option key={c.id} value={c.id}>{c.provider} · {c.label}</option>)}
      </select></label>
      {connection && <>
        {chartBlocked && <p className="notice">A workspace admin must <a href={'/workspace/' + workspace + '/settings#exports'}>enable aggregate chart exports in Settings</a> before creating a Datawrapper draft.</p>}
        {connection.provider === 'datawrapper'
          ? <div className="evidence-box">
            <p className="caption">Datawrapper will receive these option labels and rates for an unpublished chart.</p>
            {aggregates}
          </div> : <label>{connection.provider === 'slack' ? 'Slack channel ID' : connection.provider === 'linear' ? 'Linear issue URL or ID' : 'Notion page URL or ID'}
            <input required value={destination} onChange={event => { setDestination(event.target.value); resetDelivery(); }} /></label>}
        <label className="checkbox"><input type="checkbox" checked={confirm} disabled={chartBlocked} onChange={event => setConfirm(event.target.checked)} />
          {connection.provider === 'datawrapper' ? 'Send the aggregate table to Datawrapper' : 'Send the report link to this destination'}</label>
        <div className="actions"><button disabled={!confirm || busy || chartBlocked || Boolean(delivery)} className="button primary small">
          {connection.provider === 'datawrapper' ? 'Create chart draft' : 'Send report link'}</button>
          {delivery && <button type="button" className="plain" onClick={resetDelivery}>Prepare another delivery</button>}</div>
      </>}
    </form>}
      {!available.length && <p className="notice">No export app is connected yet. A workspace admin can <a href={'/workspace/' + workspace + '/settings'}>connect Datawrapper or another app in Settings</a>, then return to this saved simulation.</p>}
    </section>}
    <details className="evidence-box"><summary>Preview what recipients can see</summary>
      <p>{run.input.question}</p><p className="caption">The report shows the forecast, target, and confirmed assumptions. Evidence and rationale stay in the workspace.</p>
      {run.result && <ResultTable input={run.input} result={run.result} />}
      <p><a href={report} target="_blank" rel="noreferrer">Open report preview <External size={12} /></a></p>
    </details>
    {demo ? <details className="evidence-box"><summary>Preview aggregate export</summary>
      <p className="caption">A connected Datawrapper account receives these option labels and chances of hitting the target.</p>
      {aggregates}
    </details> : <details className="evidence-box"><summary>Share report access</summary><form className="actions" onSubmit={event => {
      event.preventDefault();
      void task(async () => {
        setGrants(await workspaceRequest<Grant[]>(workspace, { action: 'grant', run: run.id, email }));
        setEmail('');
        setNotice('Recipient access granted.');
      });
    }}>
      <label className="search-input">Recipient email<input type="email" required value={email} onChange={event => setEmail(event.target.value)} /></label>
      <button className="button outline small" disabled={busy}>Grant access</button>
    </form>
    {grants.filter(grant => !grant.revoked_at).map(grant => <div key={grant.email} className="section-heading">
      <span>{grant.email}</span><button className="plain" disabled={busy} onClick={() => void task(async () => {
        setGrants(await workspaceRequest<Grant[]>(workspace, { action: 'grant', run: run.id, email: grant.email, revoke: true }));
      })}>Revoke access</button>
    </div>)}
    <div className="actions"><button className="button outline small" onClick={() => void task(async () => {
      await navigator.clipboard.writeText(window.location.origin + report);
      setNotice('Report link copied.');
    })}>Copy report link</button></div>
</details>}
    {delivery?.receipt?.url && <a href={delivery.receipt.url} target="_blank" rel="noreferrer">Open Datawrapper draft <External size={12} /></a>}
    {delivery && delivery.status !== 'sent' && <p className="warning">{delivery.receipt?.error ?? 'Delivery status is uncertain. Check the destination before sending again.'}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
