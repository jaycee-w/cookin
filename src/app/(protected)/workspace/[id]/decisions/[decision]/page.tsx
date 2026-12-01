import { notFound } from 'next/navigation';
import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { id, type DecisionInput } from '@/shared/decision-schema';
import { connectionList } from '@/backend/integrations/provider-connections';
import { getPreset, findDecision, getRun, listRuns, listOutcomes, listChoices } from '@/backend/decisions/decision-records';
import { emptyAssumption, reusedDraft } from '@/shared/simulate-conversation';
import { allowedHosts } from '@/backend/infrastructure/source-network';
import { listSources, listSourceSets, workspaceHosts } from '@/backend/sources/source-library';
import { listUpdates } from '@/backend/sources/update-inbox';
import { listEvidence, listPreviewEvidence } from '@/backend/evidence/evidence-store';
import { pageWorkspace } from '@/backend/workspaces/page-access';
import { simulateChatEnabled } from '@/backend/decisions/simulate-chat';
import { DecisionEditor } from '@/frontend/decisions/decision-editor';
import { ArrowLeft } from '@/frontend/common/icons';

const emptyDecision = (): DecisionInput => ({
  question: '', topic: '', metric: '', unit: '', baseline: NaN, target: NaN, monthlyTrend: NaN,
  direction: 'higher', horizon: NaN, evidenceIds: [],
  options: Array.from({ length: 2 }, () => ({ id: randomUUID(), name: '', description: '', assumption: { ...emptyAssumption } })),
});

export const metadata = { title: 'Decision' };

export default async function DecisionPage({ params, searchParams }: {
  params: Promise<{ id: string; decision: string }>;
  searchParams: Promise<{ reuse?: string; run?: string; review?: string }>;
}) {
  const p = await params;
  const query = await searchParams;
  const { workspace, user } = await pageWorkspace(p.id);
  const root = '/workspace/' + workspace.id;
  const fresh = p.decision === 'new';
  if (!fresh && !id.safeParse(p.decision).success) notFound();
  const record = fresh ? null : await findDecision(workspace.id, p.decision);
  if (!fresh && !record) notFound();

  const [evidence, preset, integrations, runs, updates, outcomes, choices, sources, sets, hosts] = await Promise.all([
    fresh ? listPreviewEvidence(workspace.id) : listEvidence(workspace.id), getPreset(workspace.id), connectionList(workspace.id, user.id),
    record ? listRuns(workspace.id, record.id) : [],
    record ? listUpdates(workspace.id, { decision: record.id }) : [],
    record ? listOutcomes(workspace.id, record.id) : [],
    record ? listChoices(workspace.id, record.id) : [], listSources(workspace.id), listSourceSets(workspace.id), workspaceHosts(workspace.id),
  ]);
  // Arriving from "Review impact" on the Sources page: open chat about that update.
  const review = record && id.safeParse(query.review).success && updates.some(update => update.id === query.review) ? query.review : undefined;
  // Arriving from "View revised run": show that saved run of this decision first.
  const shownRun = record && runs.some(run => run.id === query.run) ? query.run : undefined;
  const reuse = fresh && id.safeParse(query.reuse).success ? await findDecision(workspace.id, query.reuse!) : null;
  const reuseRun = reuse && id.safeParse(query.run).success ? await getRun(workspace.id, query.run!) : null;
  const reused = reuseRun?.decision_id === reuse?.id ? reuseRun?.input : undefined;
  const previous = reused ?? reuse?.draft;
  const input = record?.draft ?? (previous ? reusedDraft(previous, evidence.map(item => item.id)) : emptyDecision());
  const header = <div className="page-intro"><Link className="back-link" href={root}><ArrowLeft size={14} /> Decisions</Link>
    <h1>{record?.draft.question || 'New decision'}</h1>
    {reuse && <p>Based on <Link href={root + '/decisions/' + reuse.id}>{reuse.draft.question}</Link>. Edit the prefilled assumptions and evidence before saving.</p>}
    {record?.based_on_question && <p>Based on <Link href={root + '/decisions/' + record.based_on_id}>{record.based_on_question}</Link></p>}
  </div>;
  return <>
    <DecisionEditor header={header} key={record?.id ?? ('new:' + (reuse?.id ?? ''))} workspace={workspace.id} decision={record ?? null}
      basedOn={reuse?.id} draft={input} runs={runs} updates={updates} outcomes={outcomes} choices={choices} evidence={evidence}
      preset={preset} connections={integrations} demo={workspace.demo} sources={sources} sets={sets} reviewUpdate={review} initialRun={shownRun}
      hosts={[...allowedHosts(), ...hosts]} admin={workspace.role === 'admin' && !workspace.demo} chatEnabled={simulateChatEnabled(workspace)} datawrapperApproved={workspace.datawrapper_approved} />
  </>;
}
