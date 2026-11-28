import Link from 'next/link';
import { listDecisions } from '@/backend/decisions/decision-records';
import { pageWorkspace } from '@/backend/workspaces/page-access';
import { ArrowRight, Plus } from '@/frontend/common/icons';

export const metadata = { title: 'Decisions' };

export default async function DecisionLibrary({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ q?: string }>;
}) {
  const { workspace } = await pageWorkspace((await params).id);
  const root = '/workspace/' + workspace.id;
  const q = (await searchParams).q?.trim().slice(0, 120) ?? '';
  const list = await listDecisions(workspace.id);
  const displayed = list.filter(item => [item.draft.question, item.draft.metric, item.draft.topic].some(value => value.toLowerCase().includes(q.toLowerCase())));
  const needsReview = list.filter(item => item.new_signals || item.is_due);
  return <>
    <div className="page-intro"><p className="eyebrow">{workspace.name}</p>
      <div className="section-heading"><h1>Decisions</h1><Link className="button primary" href={root + '/decisions/new'}><Plus /> New decision</Link></div>
      <p>Return to the evidence and assumptions behind each product decision.</p>
    </div>
    <div className="content-grid">
      <section className="panel stack">
        <form action={root} className="actions">
          <label className="search-input"><span className="sr-only">Search decisions</span><input name="q" type="search" defaultValue={q} placeholder="Search by question, metric or topic" /></label>
          <button className="button outline small">Search</button>{q && <Link className="plain" href={root}>Clear</Link>}
        </form>
        {displayed.length ? <ul className="decision-rows">{displayed.map(item => <li key={item.id}>
          <Link className="decision-row" href={root + '/decisions/' + item.id}>
            <span><strong>{item.draft.question}</strong>
              <small>{[item.draft.topic, item.draft.metric, item.committed_run_id ? 'Decision recorded' : 'In review'].filter(Boolean).join(' · ')}</small></span>
            <ArrowRight className="row-arrow" />
          </Link>
        </li>)}</ul> : <p className="empty">{q ? 'No decisions match your search.' : 'Create your first decision to compare options.'}</p>}
      </section>
      <section className="panel stack"><div className="section-heading"><h2>Needs a review</h2>{needsReview.length > 0 && <span className="tab-count">{needsReview.length}</span>}</div>
        {needsReview.length ? <ul className="decision-rows">{needsReview.map(item => <li key={item.id}>
          <Link className="decision-row" href={root + '/decisions/' + item.id}>
            <span><strong>{item.draft.question}</strong>
              <small>{[item.new_signals ? item.new_signals + (item.new_signals === 1 ? ' new update' : ' new updates') : '', item.is_due ? 'Outcome review due' : ''].filter(Boolean).join(' · ')}</small></span>
            <ArrowRight className="row-arrow" />
          </Link>
        </li>)}</ul> : <p className="empty">New source updates and due outcome reviews will appear here.</p>}
      </section>
    </div>
  </>;
}
