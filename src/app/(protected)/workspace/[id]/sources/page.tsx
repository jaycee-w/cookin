import { connectionList } from '@/backend/integrations/provider-connections';
import { listDecisions } from '@/backend/decisions/decision-records';
import { listEvidence } from '@/backend/evidence/evidence-store';
import { allowedHosts } from '@/backend/infrastructure/source-network';
import { pageWorkspace } from '@/backend/workspaces/page-access';
import { listWatches } from '@/backend/evidence/source-watches';
import { ImportPanel } from '@/frontend/evidence/evidence-import';
import { SourceApproval } from '@/frontend/evidence/evidence-approval';
import { WatchPanel } from '@/frontend/evidence/watchlist-panel';

export const metadata = { title: 'Sources and watchlists' };

export default async function SourcesPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ slack?: string }>;
}) {
  const { workspace, user } = await pageWorkspace((await params).id);
  const [connections, decisions, evidence, watches] = await Promise.all([
    connectionList(workspace.id, user.id), listDecisions(workspace.id), listEvidence(workspace.id), listWatches(workspace.id),
  ]);
  const slack = (await searchParams).slack;
  return <>
    <div className="page-intro"><p className="eyebrow">{workspace.name}</p><h1>Sources and watchlists</h1>
      <p>Bring in team evidence and follow the sources that could change a decision.</p></div>
    <div className="content-grid">
      <ImportPanel workspace={workspace.id} connections={connections} slack={workspace.demo ? undefined : slack} hosts={allowedHosts()} demo={workspace.demo} />
      <WatchPanel workspace={workspace.id} admin={workspace.role === 'admin' && !workspace.demo} connections={connections}
        decisions={decisions.map(item => ({ id: item.id, title: item.draft.question }))} watches={watches} />
    </div>
    <section className="panel stack top-gap"><h2>Evidence library</h2>
      {evidence.length ? evidence.map(item => <details className="evidence-box" key={item.id}>
        <summary>{item.title} <span className="inline-label">{item.kind} · {item.coverage === 'metadata' ? 'Discovery metadata' : item.coverage}</span></summary>
        <p className="caption">Imported {item.imported_at.slice(0, 10)}{item.publishedAt ? ' · Published ' + item.publishedAt.slice(0, 10) : ''}</p>
        {item.origin.startsWith('https://') ? <a href={item.origin} target="_blank" rel="noreferrer">Open original ↗</a> : <p>{item.origin}</p>}
        {item.transcriptUrl && <p><a href={item.transcriptUrl} target="_blank" rel="noreferrer">Open publisher transcript ↗</a></p>}
        {item.excerpts.length ? item.excerpts.map((chunk, number) => <p key={number}><strong>{chunk.locator}</strong> · {chunk.text}</p>) : <p className="muted">Metadata only. Import permitted supporting text before using it as evidence.</p>}
        {!workspace.demo && item.coverage !== 'metadata' && <SourceApproval workspace={workspace.id} id={item.id} allowed={item.modelAllowed} />}
      </details>) : <p className="empty">Imported evidence and watchlist updates will appear here.</p>}
    </section>
  </>;
}
