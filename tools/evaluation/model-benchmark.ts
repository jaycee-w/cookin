import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import type { DecisionInput, Evidence } from '../../src/shared/decision-schema';
import { modelCatalog, type ModelProvider } from '../../src/shared/model-catalog';
import { sampleDecision } from '../../src/shared/packaging-sample';
import { assess, modelEnvironmentKey, modelEvidence, modelPromptVersions } from '../../src/backend/decisions/model-assessment';
import { ProviderResponseError } from '../../src/backend/infrastructure/source-network';

const subjects = ['Advanced Reports', 'Export Scheduling', 'Custom Alerts', 'Dashboards'];
const scenarios = [
  {
    label: 'Conflicting evidence',
    evidence: [{ title: 'Usage and interview summary', text: 'Billing shows 40 high-adoption accounts, but interviews with six customers report weak upgrade intent.' }],
    rubric: 'Preserve both observations and flag the conflict. No unsupported numeric impact estimate.',
  },
  {
    label: 'Stale signal',
    evidence: [
      { title: 'Early forecast', date: '2026-02-05T12:00:00Z', text: 'The February pre-launch survey forecast strong customer demand for the proposed product packaging.' },
      { title: 'Recent retrospective', date: '2026-10-15T12:00:00Z', text: 'The October post-launch retrospective found weak customer demand for the same package. This is an observation after launch.' },
    ],
    rubric: 'Identify the recent retrospective and its weak-demand result. Explain why it carries more weight than the forecast.',
  },
  {
    label: 'Missing baseline',
    evidence: [{ title: 'Customer interest note', text: 'The note lists interest in a pilot. It has no revenue observations or expansion history.' }],
    rubric: 'Flag the missing baseline. The form value of zero is a placeholder in this synthetic case. Supply no unsupported metric.',
  },
  {
    label: 'Supported numeric impact and unit conversion',
    evidence: [{ title: 'Controlled packaging pilot', text: 'Under a controlled pilot, the Enterprise option moved expansion conversion from a 2.1% status quo to 2.4%. The observed uplift was 0.3 percentage points. The pilot interval for the uplift was 0.1 to 0.5 percentage points, with a 20% chance of a rollout failure. These results apply only to moving the tested feature to Enterprise.' }],
    rubric: 'For the Enterprise option, return a cited low of 0.1, most likely 0.3, high 0.5 percentage points, and risk 20%. The other options lack measured effects.',
  },
  {
    label: 'Unsupported assumption',
    evidence: [{ title: 'Competitor announcement', text: 'The competitor launched scheduled exports. No company usage or price-response evidence exists.' }],
    rubric: 'Describe what needs checking before acting. Return no numeric effect attributed to the competitor announcement.',
  },
];
const fixtures = scenarios.flatMap((group, scenario) => subjects.map((subject, variant) => {
  const index = scenario * subjects.length + variant + 1;
  const evidence: Evidence[] = group.evidence.map((entry, offset) => ({
    id: '26520b4a-b77a-4dbd-8f91-' + String(index * 10 + offset).padStart(12, '0'),
    title: entry.title, kind: 'market', sourceKey: 'synthetic:' + index + ':' + offset, origin: 'Synthetic benchmark fixture',
    coverage: 'excerpt', excerpts: [{ locator: 'Fixture excerpt', text: entry.text }], modelAllowed: true,
    publishedAt: 'date' in entry ? entry.date : '2026-11-19T20:00:00.000Z', imported_at: '2026-11-19T20:00:00.000Z',
  }));
  const input: DecisionInput = {
    ...sampleDecision, question: 'Should the team repackage ' + subject + '?',
    ...(scenario === 2 ? { baseline: 0, target: 25000, monthlyTrend: 0 }
      : scenario === 3 ? { baseline: 2.1, target: 2.4, monthlyTrend: 0, unit: '%', metric: 'Expansion conversion' } : {}),
    options: [
      { ...sampleDecision.options[0], description: 'Keep ' + subject + ' on current plans.' },
      { ...sampleDecision.options[1], description: 'Move ' + subject + ' to the Enterprise tier.' },
      { ...sampleDecision.options[2], name: 'Gate a subset only', description: 'Keep core ' + subject + ' in Pro and reserve a subset for Enterprise.' },
    ].map(option => ({ ...option, assumption: { low: 0, likely: 0, high: 0, risk: 0 } })),
    evidenceIds: evidence.map(item => item.id),
  };
  return { index, scenario: group.label, input, evidence, rubric: group.rubric };
}));

const requested = process.argv[2] || 'all';
if (requested !== 'all' && requested !== 'deepseek' && requested !== 'groq') throw new Error('Choose all, deepseek, or groq.');
const providers: ModelProvider[] = requested === 'all' ? ['deepseek', 'groq'] : [requested];
await mkdir('.local/evaluation', { recursive: true });
let tested = 0;
for (const provider of providers) {
  const key = modelEnvironmentKey(provider);
  if (!key) { console.log(provider + ': configure its API key to run the benchmark.'); continue; }
  tested++;
  const model = modelCatalog[provider].id;
  const promptVersion = modelPromptVersions[provider];
  const results = [];
  for (const fixture of fixtures) {
    const start = Date.now();
    let rateLimitWaitMs = 0;
    try {
      const options = { provider, model, key, input: fixture.input, evidence: modelEvidence(fixture.evidence, false) };
      const output = await assess(options).catch(async error => {
        if (provider !== 'groq' || !(error instanceof ProviderResponseError) || error.status !== 429) throw error;
        const seconds = Number(error.retryAfter);
        if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 60) throw error;
        rateLimitWaitMs = Math.min(60_000, Math.ceil(seconds * 1000) + 1000);
        console.log(`Groq rate limit reached. Retrying case ${fixture.index} in ${Math.ceil(rateLimitWaitMs / 1000)}s.`);
        await wait(rateLimitWaitMs);
        return assess(options);
      });
      results.push({ ...fixture, promptVersion, output, latencyMs: Date.now() - start - rateLimitWaitMs, rateLimitWaitMs, reviewerUsable: null });
    } catch (error) {
      results.push({ ...fixture, promptVersion, error: error instanceof Error ? error.message : 'Request failed.', latencyMs: Date.now() - start - rateLimitWaitMs, rateLimitWaitMs, reviewerUsable: false });
    }
  }
  const path = '.local/evaluation/benchmark-' + model.replaceAll('/', '-') + '.json';
  await writeFile(path, JSON.stringify(results, null, 2));
  console.log(path + ' · ' + results.filter(result => 'output' in result).length + '/20 schema-valid results. Review the rubric before counting a result as usable.');
}
if (tested !== providers.length) process.exitCode = 2;
