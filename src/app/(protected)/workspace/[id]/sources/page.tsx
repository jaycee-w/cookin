import { connectionList } from '@/backend/integrations/provider-connections';
import { listDecisions } from '@/backend/decisions/decision-records';
import { listEvidence } from '@/backend/evidence/evidence-store';
import { allowedHosts } from '@/backend/infrastructure/source-network';
import { getCompanyContext, listSources, listSourceSets, workspaceHosts } from '@/backend/sources/source-library';
import { listUpdates } from '@/backend/sources/update-inbox';
import { pageWorkspace } from '@/backend/workspaces/page-access';
import { ImportPanel } from '@/frontend/evidence/evidence-import';
import { SourceApproval } from '@/frontend/evidence/evidence-approval';
import { CompanyContextForm } from '@/frontend/sources/company-context';
import { SourceLibrary } from '@/frontend/sources/source-library';
import { SourcesTabs } from '@/frontend/sources/sources-tabs';
import { UpdatesList } from '@/frontend/sources/updates-list';
import { External } from '@/frontend/common/icons';

export const metadata = { title: 'Sources' };

export default async function SourcesPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ slack?: string }>;
}) {
  const { workspace, user } = await pageWorkspace((await params).id);
  const [connections, decisions, evidence, sources, sets, updates, context, hosts] = await Promise.all([
    connectionList(workspace.id, user.id), listDecisions(workspace.id), listEvidence(workspace.id), listSources(workspace.id),
    listSourceSets(workspace.id), listUpdates(workspace.id, { limit: 80 }), getCompanyContext(workspace.id), workspaceHosts(workspace.id),
  ]);
  const slack = workspace.demo ? undefined : (await searchParams).slack;
  const admin = workspace.role === 'admin' && !workspace.demo;
  const decisionOptions = decisions.map(item => ({ id: item.id, title: item.draft.question }));
  const files = <div className="stack">
    <ImportPanel workspace={workspace.id} connections={connections} slack={slack} hosts={[...allowedHosts(), ...hosts]} demo={workspace.demo} />
    <section className="panel stack"><h2>Evidence library</h2>
      {evidence.length ? evidence.map(item => <details className="evidence-box library-item" key={item.id}>
        <summary>{item.title} <span className="inline-label">{item.kind} · {item.coverage === 'metadata' ? 'Headline only' : item.coverage}{item.modelAllowed ? ' · AI can read' : ''}</span></summary>
        <p className="caption">Imported {item.imported_at.slice(0, 10)}{item.publishedAt ? ' · Published ' + item.publishedAt.slice(0, 10) : ''}</p>
        {item.origin.startsWith('https://') ? <a href={item.origin} target="_blank" rel="noreferrer">Open original <External size={12} /></a> : <p>{item.origin}</p>}
        {item.transcriptUrl && <p><a href={item.transcriptUrl} target="_blank" rel="noreferrer">Open publisher transcript <External size={12} /></a></p>}
        {item.excerpts.length ? item.excerpts.map((chunk, number) => <p key={number}><strong>{chunk.locator}</strong> · {chunk.text}</p>) : <p className="muted">Headline only. Import permitted supporting text before using it as evidence.</p>}
        {!workspace.demo && item.coverage !== 'metadata' && <SourceApproval workspace={workspace.id} id={item.id} allowed={item.modelAllowed} />}
      </details>) : <p className="empty">Imported files and reviewed source updates will appear here.</p>}
    </section>
  </div>;

  return <>
    <div className="page-intro"><p className="eyebrow">{workspace.name}</p><h1>Sources</h1>
      <p>Follow the sources that could change a decision. New items arrive as updates; reviewed updates become evidence.</p></div>
    <SourcesTabs initial={slack ? 'files' : undefined} tabs={[
      { id: 'updates', label: 'Updates', urgent: true, count: updates.filter(update => update.status === 'new').length, content: <section className="panel stack">
        <h2>Updates</h2>
        <p className="caption">New items from your sources that match a decision. Review one to see whether an assumption should change.</p>
        <UpdatesList workspace={workspace.id} updates={updates} showDecision emptyText={workspace.demo
          ? 'No new updates. The sample’s fictional source was checked when the sample opened; choose Check now to read it again.'
          : 'No new updates. Active sources are checked on their daily or weekly schedule; paused ones only when you choose Check now.'} />
      </section> },
      { id: 'sources', label: 'Sources', count: sources.length, content: <SourceLibrary workspace={workspace.id} admin={admin} demo={workspace.demo}
        connections={connections} decisions={decisionOptions} sources={sources} sets={sets} /> },
      { id: 'files', label: 'Files', content: files },
      { id: 'context', label: 'Company context', content: <CompanyContextForm workspace={workspace.id} admin={admin} context={context} /> },
    ]} />
  </>;
}
