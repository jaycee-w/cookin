import Link from 'next/link';
import { Brand, PublicNavigation } from '@/frontend/common/brand';
import { SimulationChart } from '@/frontend/decisions/simulation-chart';
import { sampleDecision, sampleResult } from '@/shared/packaging-sample';

const workflow = [
  { title: 'Bring the evidence together', text: 'Import usage and billing data, team notes, and requirements. Follow industry sources for changes that affect your roadmap.', symbol: '↳' },
  { title: 'Compare the options', text: 'Set a target and test each proposal under assumptions your team can inspect and edit.', symbol: '≈' },
  { title: 'Revisit the decision', text: 'See which assumption a new signal could change. Compare runs and review what happened after you shipped.', symbol: '↻' },
];

export default function Home() {
  return <>
    <PublicNavigation />
    <main>
      <section className="hero">
        <div className="site-width hero-grid">
          <div className="hero-copy">
            <p className="eyebrow"><span className="status-dot" /> A decision workspace for product teams</p>
            <h1>Simulate product decisions with company data and market signals</h1>
            <p className="hero-description">Compare competing proposals, see which assumptions drive the result, and revisit the call when new evidence comes in.</p>
            <div className="hero-actions">
              <Link className="button primary" href="/demo">Try the demo <span aria-hidden="true">↗</span></Link>
              <span className="muted">Fictional data · No sign-in</span>
            </div>
          </div>
          <div className="hero-visual">
            <div className="chart-card hero-chart">
              <div className="chart-card-top"><span><i /> Sample decision</span><span>6-month horizon</span></div>
              <div className="hero-chart-inner">
                <h2>{sampleDecision.question}</h2>
                <div className="chart-eyebrow"><span>Monthly recurring revenue</span><span>Target $1.05M</span></div>
                <SimulationChart input={sampleDecision} result={sampleResult} preview />
              </div>
              <div className="signal-preview">
                <span className="signal-symbol" aria-hidden="true">↻</span>
                <div><strong>Market signal</strong><p>A competitor added reporting to its mid-tier plan.</p></div>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section className="site-width workflow" id="workflow">
        <h2>From the first proposal to the next review</h2>
        <div className="workflow-grid">
          {workflow.map(step => <article key={step.title}>
            <span className="workflow-symbol" aria-hidden="true">{step.symbol}</span>
            <h3>{step.title}</h3><p>{step.text}</p>
          </article>)}
        </div>
      </section>
    </main>
    <footer className="public-footer"><div className="site-width"><Brand /><span>A Stanford CS 177 project</span><Link href="/demo">Try the demo ↗</Link></div></footer>
  </>;
}
