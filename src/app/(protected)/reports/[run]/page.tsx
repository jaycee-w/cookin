import { notFound, redirect } from 'next/navigation';
import { PublicNavigation } from '@/frontend/common/brand';
import { ResultTable, SimulationChart } from '@/frontend/decisions/simulation-chart';
import { id } from '@/shared/decision-schema';
import { metricValue } from '@/shared/simulation';
import { noChangeValue, resultLabels } from '@/frontend/common/result-copy';
import { currentDemo, identity } from '@/backend/workspaces/workspace-access';
import { getPreset, getRun } from '@/backend/decisions/decision-records';
import { findReport, reportView } from '@/backend/decisions/saved-reports';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Shared decision report', robots: { index: false, follow: false } };

export default async function Report({ params }: { params: Promise<{ run: string }> }) {
  const run = (await params).run;
  if (!id.safeParse(run).success) notFound();
  const demo = await currentDemo();
  let record = demo ? await getRun(demo.workspace_id, run) : undefined;
  if (!record) {
    const user = await identity();
    if (!user) redirect('/sign-in?next=' + encodeURIComponent('/reports/' + run));
    record = await findReport(run, user.email);
  }
  if (!record || record.status !== 'complete') notFound();
  const { input, result, createdAt, hasProvenance } = reportView(record);
  const preset = await getPreset(record.workspace_id);
  return <><PublicNavigation /><main className="site-width standalone-page">
    <div className="page-intro"><p className="eyebrow">Shared decision report</p><h1>{input.question}</h1>
      <p>{demo?.workspace_id === record.workspace_id && 'Sample workspace preview · '}Saved {createdAt.slice(0, 10)} · {input.horizon}-month horizon</p></div>
    <div className="report-grid"><section className="panel stack">
      <h2>{preset.title || input.metric}</h2>
      <p className="chart-meta">Baseline <strong>{metricValue(input.baseline, input.unit)}</strong><span />Target <strong>{metricValue(input.target, input.unit)}</strong></p>
      <SimulationChart input={input} result={result} preset={preset} />
      <ResultTable input={input} result={result} restrictedSources={hasProvenance} />
      <p className="caption">Chances of hitting the target are conditional on the assumptions in this saved run.</p>
    </section><section className="panel stack"><h2>Confirmed assumptions</h2>
      <p className="caption">Impact at the end of the horizon in {input.unit}</p>
      <ul className="workspace-list">{input.options.map(option => <li key={option.id}>
        <strong>{option.name}</strong>
        <small>Low {option.assumption.low.toLocaleString('en-US')} · Most likely {option.assumption.likely.toLocaleString('en-US')} · High {option.assumption.high.toLocaleString('en-US')}</small>
        <small>{resultLabels.noChange}: {noChangeValue(option.assumption)}</small>
      </li>)}</ul>
    </section></div>
  </main></>;
}
