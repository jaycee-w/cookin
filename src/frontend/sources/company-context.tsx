'use client';

import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import type { CompanyContext } from '@/backend/sources/source-library';

/** The team's brief and standing instructions. Chat receives them as labeled, user-provided context. */
export function CompanyContextForm({ workspace, admin, context }: { workspace: string; admin: boolean; context: CompanyContext }) {
  const router = useRouter();
  const { task, busy, error, notice, setNotice } = useTask();
  return <form className="panel stack" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void task(async () => {
      await workspaceRequest(workspace, { action: 'save-context', input: { companyBrief: form.get('brief'), instructions: form.get('instructions') } });
      setNotice('Company context saved. New chat replies use it.');
      router.refresh();
    });
  }}>
    <h2>Company context</h2>
    <p className="caption">Cookin includes this in every chat as background you provided. It shapes framing and terminology; it is never cited as evidence for a number.</p>
    <label>Company and product brief
      <textarea name="brief" maxLength={2000} rows={5} readOnly={!admin} defaultValue={context.companyBrief}
        placeholder="Who you sell to, your plans and pricing, the metrics leadership watches." /></label>
    <label>Standing instructions
      <textarea name="instructions" maxLength={2000} rows={4} readOnly={!admin} defaultValue={context.instructions}
        placeholder="For example: report revenue in USD; treat enterprise churn separately." /></label>
    {context.updatedAt && <p className="caption">Last updated {context.updatedAt.slice(0, 10)}.</p>}
    {admin ? <div><button className="button primary" disabled={busy}>Save context</button></div>
      : <p className="caption">Only workspace admins can change the company context.</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </form>;
}
