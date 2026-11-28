import Link from 'next/link';
import { listDecisions } from '@/backend/decisions/decision-records';
import { pageWorkspace } from '@/backend/workspaces/page-access';

export default async function DecisionLibrary({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ q?: string }>;
}) {
  const { workspace } = await pageWorkspace((await params).id);
  const root = '/workspace/' + workspace.id;
  const q = (await searchParams).q?.trim().slice(0, 120) ?? '';
  const list = await listDecisions(workspace.id);
  const displayed = list.filter(item => [item.draft.question, item.draft.metric, item.draft.topic].some(value => value.toLowerCase().includes(q.toLowerCase())));
  return <>
    <div className="page-intro"><p className="eyebrow">{workspace.name}</p>
      <div className="section-heading"><h1>Decision library</h1><Link className="button primary" href={root + '/decisions/new'}>New decision <span aria-hidden="true">＋</span></Link></div>
      <p>Return to the evidence and assumptions behind each product decision.</p>
    </div>
    <div className="content-grid">
      <section className="panel">
        <form action={root} className="actions">
          <label className="search-input">Search decisions<input name="q" defaultValue={q} placeholder="Question, metric, or topic" /></label>
          <button className="button outline small">Search</button>{q && <Link href={root}>Clear</Link>}
        </form>
        {displayed.length ? <ul className="workspace-list top-gap">{displayed.map(item => <li key={item.id}>
          <Link href={root + '/decisions/' + item.id}>{item.draft.question}</Link>
          <small>{[item.draft.topic, item.draft.metric, item.committed_run_id ? 'Decision recorded' : 'In review'].filter(Boolean).join(' · ')}</small>
        </li>)}</ul> : <p className="empty">{q ? 'No decisions match your search.' : 'Create your first decision to compare options.'}</p>}
      </section>
      <section className="panel"><h2>Needs a review</h2>
        {list.some(item => item.new_signals || item.is_due) ? <ul className="workspace-list">{list.filter(item => item.new_signals || item.is_due).map(item => <li key={item.id}>
          <Link href={root + '/decisions/' + item.id}>{item.draft.question}</Link>
          <small>{[item.new_signals ? item.new_signals + (item.new_signals === 1 ? ' new update' : ' new updates') : '', item.is_due ? 'Outcome review due' : ''].filter(Boolean).join(' · ')}</small>
        </li>)}</ul> : <p className="empty">New source updates and due outcome reviews will appear here.</p>}
      </section>
    </div>
  </>;
}
