import Link from 'next/link';
import { PublicNavigation, SiteFooter } from '@/frontend/common/brand';
import { ArrowRight, Eye, formatIcons, Lock, Quote } from '@/frontend/common/icons';
import { dataColors } from '@/frontend/marketing/data-colors';
import { HeroCanvas } from '@/frontend/marketing/hero-canvas';
import { LiveDemo } from '@/frontend/marketing/live-demo';
import { ChatMock, EvidenceMock, ResultsMock, UpdateMock } from '@/frontend/marketing/product-mocks';
import { RevealOnScroll } from '@/frontend/marketing/reveal';
import { sampleDecision } from '@/shared/packaging-sample';

const steps = [
  { title: 'Describe the call', text: 'Write the decision and the options the way you would in a doc. Cookin’ asks for the metric, the baseline and the records it needs.', mock: <ChatMock /> },
  { title: 'Bring your evidence', text: 'Attach billing and usage exports, notes and specs, and follow the sources your market reads. You decide what the AI may read.', mock: <EvidenceMock /> },
  { title: 'Compare likely ranges', text: 'A seeded simulation shows each option’s likely range and its chance of hitting the target. Save a version; revise it when the evidence moves.', mock: <ResultsMock /> },
];

// Coverage is stated exactly; see docs/source-monitoring.md.
const sourceTypes = [
  { format: 'news', label: 'News', text: 'Blogs, newsletters and release notes. Article text for new items when the page allows.' },
  { format: 'podcast', label: 'Podcasts', text: 'Show notes, and published transcripts when a feed links one. No audio transcription.' },
  { format: 'video', label: 'YouTube', text: 'Titles and descriptions from public channels and playlists. Captions are not read.' },
  { format: 'event', label: 'Events', text: 'Conference bundles: the organizer’s feeds and pages, grouped with dates.' },
  { format: 'social', label: 'Bluesky', text: 'Public posts from an account you choose.' },
  { format: 'data', label: 'Data feeds', text: 'A JSON feed or a read-only PostgreSQL view you connect.' },
] as const;

const trust = [
  { icon: Lock, title: 'Your workspace stays yours', text: 'Every record is scoped to its workspace and checked against membership. Shared reports use per-run grants and leave out source excerpts.' },
  { icon: Eye, title: 'The AI reads only what you allow', text: 'Each file and each source carries its own permission. New updates wait for your review before they reach a chat or a forecast.' },
  { icon: Quote, title: 'Every number keeps its basis', text: 'Each input records where it came from: a quoted source excerpt, a calculation, an estimate, or the person who typed it.' },
];

// Planned prices, copied from the team's pitch deck (Pricing slide). Nothing is billed yet:
// every workspace is free during the alpha. Keep these figures in step with the deck.
const betaProgram = { teams: 10, price: '$99', months: 6, simulations: 150 };
type PlanTerm = { years: number; price: string; simulations: string };
const plans: { name: string; terms: PlanTerm[] }[] = [
  { name: 'Basic', terms: [{ years: 1, price: '$149', simulations: '100' }, { years: 3, price: '$139', simulations: '150' }, { years: 5, price: '$119', simulations: '200' }] },
  { name: 'Premium', terms: [{ years: 1, price: '$299', simulations: '300' }, { years: 3, price: '$249', simulations: '400' }, { years: 5, price: '$199', simulations: '500' }] },
  { name: 'Enterprise', terms: [{ years: 1, price: '$599', simulations: '750' }, { years: 3, price: '$499', simulations: '1,000' }, { years: 5, price: '$399', simulations: '1,500' }] },
];

export default function Home() {
  return <>
    <PublicNavigation sections />
    <RevealOnScroll />
    <main>
      <section className="hero">
        <div className="site-width">
          <div className="hero-copy">
            <p className="eyebrow"><span className="status-dot" /> Decision simulation for SaaS product teams</p>
            <h1>Run the decision before you make it.</h1>
            <p className="hero-sub">Put the options, your company’s data and the sources you trust in one place. Cookin’ shows each option’s likely range, so the room argues about the same numbers.</p>
            <div className="hero-actions">
              <Link className="button primary" href="/demo">Try the live demo <ArrowRight /></Link>
              <Link className="button outline" href="/workspace">Sign in</Link>
              <span className="caption">No sign-in for the demo · Fictional data</span>
            </div>
          </div>
          <figure className="hero-figure">
            <div className="hero-figure-head">
              <span><span className="eyebrow">Sample decision</span><br /><strong>{sampleDecision.question}</strong></span>
              <ul className="legend-inline" aria-label="Options">
                {sampleDecision.options.map((option, index) => <li key={option.id}><i style={{ background: dataColors[index] }} />{option.name}</li>)}
              </ul>
            </div>
            <HeroCanvas />
            <figcaption>Each line is one of 1,500 seeded scenarios per option, from today to month {sampleDecision.horizon}. The heavy lines are the medians.</figcaption>
          </figure>
        </div>
      </section>

      <section className="section" id="demo">
        <div className="site-width">
          <div className="section-intro reveal">
            <p className="eyebrow">Live demo</p>
            <h2>Move an assumption. Watch the odds move.</h2>
            <p>This is the engine the product runs. Change how much moving reports to Enterprise could add, and how likely it is to change nothing at all.</p>
          </div>
          <div className="reveal"><LiveDemo /></div>
        </div>
      </section>

      <section className="section" id="how-it-works">
        <div className="site-width">
          <div className="section-intro reveal">
            <p className="eyebrow">How it works</p>
            <h2>From a contested call to a version everyone can check.</h2>
            <p>Built for product leads at 51–1,000-person B2B SaaS companies: the teams that have the data, but not an analyst for every decision.</p>
          </div>
          <div className="steps">
            {steps.map((step, index) => <article className="step-card reveal" key={step.title}>
              <div className="step-copy"><p className="eyebrow">Step {index + 1}</p><h3>{step.title}</h3><p>{step.text}</p></div>
              {step.mock}
            </article>)}
          </div>
        </div>
      </section>

      <section className="section" id="sources">
        <div className="site-width split">
          <div className="stack reveal">
            <div className="section-intro">
              <p className="eyebrow">Sources and updates</p>
              <h2>Know when the evidence moves.</h2>
              <p>Follow the sources your market reads. New items that match a decision arrive as updates. Review one, and Cookin’ shows which assumption it could change.</p>
            </div>
            <ul className="source-types">
              {sourceTypes.map(({ format, label, text }) => {
                const Icon = formatIcons[format];
                return <li key={format}><Icon /><strong>{label}</strong><span>{text}</span></li>;
              })}
            </ul>
          </div>
          <div className="reveal"><UpdateMock /></div>
        </div>
      </section>

      <section className="section">
        <div className="site-width works-with reveal">
          <p className="eyebrow">Works with</p>
          <p>Slack <span>·</span> Linear <span>·</span> Notion <span>·</span> Datawrapper</p>
        </div>
      </section>

      <section className="section" id="trust">
        <div className="site-width">
          <div className="section-intro reveal">
            <p className="eyebrow">Trust</p>
            <h2>Evidence you can audit, not a black box.</h2>
          </div>
          <div className="trust-grid reveal">
            {trust.map(({ icon: Icon, title, text }) => <article key={title}><Icon size={20} /><h3>{title}</h3><p>{text}</p></article>)}
          </div>
        </div>
      </section>

      <section className="section" id="pricing">
        <div className="site-width">
          <div className="section-intro reveal">
            <p className="eyebrow">Pricing</p>
            <h2>Plans for a team, priced by the simulations you run.</h2>
            <p>Each plan includes a number of simulations a month. A longer agreement costs less per month and includes more simulations.</p>
          </div>
          <div className="beta-offer reveal">
            <div>
              <p className="eyebrow">Open to {betaProgram.teams} teams</p>
              <h3>Beta program: {betaProgram.price} a month for {betaProgram.months} months</h3>
            </div>
            <p>{betaProgram.simulations} simulations a month, and a direct say in what we build next.</p>
          </div>
          <div className="pricing-grid reveal">
            {plans.map(plan => <article className="plan-card" key={plan.name}>
              <h3>{plan.name}</h3>
              <p className="plan-price"><strong>{plan.terms[0].price}</strong><span>a month on a 1-year agreement</span></p>
              <table className="plan-terms">
                <thead><tr><th scope="col">Agreement</th><th scope="col">Price / month</th><th scope="col">Simulations / month</th></tr></thead>
                <tbody>
                  {plan.terms.map(term => <tr key={term.years}>
                    <th scope="row">{term.years} {term.years === 1 ? 'year' : 'years'}</th>
                    <td>{term.price}</td>
                    <td>{term.simulations}</td>
                  </tr>)}
                </tbody>
              </table>
            </article>)}
          </div>
          <div className="pricing-note reveal">
            <p>Cookin’ is in alpha. Every workspace is free while we run pilots; nothing is billed yet.</p>
            <Link className="button outline" href="/workspace">Start free</Link>
          </div>
        </div>
      </section>

      <section className="closing">
        <div className="site-width reveal">
          <h2>Bring your next contested call.</h2>
          <div className="hero-actions">
            <Link className="button primary" href="/demo">Try the live demo <ArrowRight /></Link>
            <Link className="button outline" href="/workspace">Sign in with Google</Link>
          </div>
        </div>
      </section>
    </main>
    <SiteFooter />
  </>;
}
