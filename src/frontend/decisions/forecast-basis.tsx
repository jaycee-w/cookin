import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import { basisIssues, forecastLimitIssues, forecastFieldLabel, forecastValues, riskExplanation, type SourceCitation } from '@/shared/forecast-provenance';
import { metricValue } from '@/shared/simulation';
import { External } from '@/frontend/common/icons';
import { plainCopy, resultLabels } from '@/frontend/common/result-copy';

const kindLabel = { reported: 'Reported in a source', user: 'User-provided input', calculated: 'Calculated', estimated: 'Model estimate' };

function Citations({ citations, evidence }: { citations: SourceCitation[]; evidence: Evidence[] }) {
  return <div className="forecast-citations">{citations.map((citation, index) => {
    const source = evidence.find(item => item.id === citation.evidenceId);
    return <details key={citation.evidenceId + ':' + index} className="evidence-box">
      <summary>{source?.title ?? 'Saved evidence version'} · {citation.locator}</summary>
      {source?.publishedAt && <p className="caption">Published {source.publishedAt.slice(0, 10)}</p>}
      {source?.origin.startsWith('https://') && <a href={source.origin} target="_blank" rel="noreferrer">Open original source <External size={12} /></a>}
      <blockquote>{source?.excerpts.find(excerpt => excerpt.locator === citation.locator)?.text ?? citation.quote}</blockquote>
      <small>Evidence version {citation.evidenceId}</small>
    </details>;
  })}</div>;
}

export function ForecastBasis({ input, evidence = [], optionId, compact = false, restricted = false }: {
  input: DecisionInput; evidence?: Evidence[]; optionId?: string; compact?: boolean; restricted?: boolean;
}) {
  const provenance = input.provenance;
  const values = forecastValues(input);
  const issues = basisIssues(input);
  const display = (field: string, value: string | number) => {
    if (typeof value !== 'number') return value;
    if (field === 'horizon') return value + ' months';
    if (field.endsWith(':risk')) {
      const option = input.options.find(option => field === 'option:' + option.id + ':risk');
      return option && option.assumption.low === 0 && option.assumption.likely === 0 && option.assumption.high === 0
        ? 'Not applicable (zero extra effect)' : value + '%';
    }
    return metricValue(value, input.unit);
  };
  if (!provenance) return <p className="caption">{restricted
    ? 'Source excerpts and quoted chat statements are restricted to the workspace. The saved forecast retains its source references.'
    : 'Source details were not recorded for this legacy forecast. New source-led forecasts record their inputs and assumptions.'}</p>;
  const entries = provenance.entries.filter(entry => Object.keys(entry.values).some(field => Object.hasOwn(values, field) &&
    (!optionId || !field.startsWith('option:') || field.startsWith('option:' + optionId + ':'))));
  return <details className={'forecast-basis stack' + (compact ? ' compact' : '')} open={compact ? undefined : true}>
    <summary>Sources and assumptions <small>· {entries.length} records</small></summary>
    {!entries.length && <p className="caption">Add company actuals and relevant sources. Cookin’ will develop and label the forecast assumptions.</p>}
    {issues.length > 0 && <p className="notice">Source review needed: {plainCopy(issues.map(field => forecastFieldLabel(input, field)).join('; '))}.</p>}
    {forecastLimitIssues(input).map((issue, index) => <p className="notice" key={index}>{issue.message}</p>)}
    {entries.map(entry => <article key={entry.id} className="forecast-basis-entry stack">
      <span className={'basis-kind ' + entry.kind}>{kindLabel[entry.kind]}</span>
      <dl>{Object.entries(entry.values).filter(([field]) => !optionId || !field.startsWith('option:') || field.startsWith('option:' + optionId + ':')).map(([field, value]) =>
        <div key={field}><dt>{plainCopy(forecastFieldLabel(input, field))}</dt><dd>{display(field, value)}{issues.includes(field) && ' · needs review'}</dd></div>)}</dl>
      <p>{entry.explanation}</p>
      {entry.kind === 'estimated' && <p className="caption">This is Cookin’s estimate informed by the cited material, not a number directly reported by that material.</p>}
      {entry.assumptions.length > 0 && <ul>{entry.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul>}
      {Object.keys(entry.dependencies).length > 0 && <p className="caption">Uses {Object.entries(entry.dependencies).map(([field, value]) =>
        plainCopy(forecastFieldLabel(input, field)) + ': ' + display(field, value)).join(' · ')}</p>}
      {entry.userQuote && <details className="evidence-box"><summary>Supporting user statements</summary><blockquote>{entry.userQuote}</blockquote></details>}
      <Citations citations={entry.citations} evidence={evidence} />
      <small>{entry.producer} · {entry.createdAt.slice(0, 10)}</small>
    </article>)}
    {provenance.findings.filter(finding => finding.citations.every(citation => input.evidenceIds.includes(citation.evidenceId)) &&
      Object.entries(finding.dependencies).every(([field, value]) => values[field] === value && !issues.includes(field))).map(finding =>
      <article className="forecast-basis-entry stack" key={finding.id}>
        <span className="basis-kind">{finding.kind === 'reported' ? 'Source finding' : 'Model inference'}</span><p>{finding.text}</p>
        {finding.limit && <p className="caption">Forecast boundary · {input.options.find(option => option.id === finding.limit!.optionId)?.name ?? 'Business-as-usual path'}:
          {finding.limit.minimum !== null && ' minimum ' + metricValue(finding.limit.minimum, input.unit)}
          {finding.limit.maximum !== null && ' maximum ' + metricValue(finding.limit.maximum, input.unit)}.</p>}
        {Object.keys(finding.dependencies).length > 0 && <p className="caption">Based on {Object.keys(finding.dependencies).map(field => forecastFieldLabel(input, field)).join(', ')}.</p>}
        <Citations citations={finding.citations} evidence={evidence} />
      </article>)}
    {!compact && <details className="evidence-box"><summary>What does “{resultLabels.noChange.toLowerCase()}” mean?</summary>
      {input.options.filter(option => !optionId || option.id === optionId).map(option => <p key={option.id}>{riskExplanation(option.name, option.assumption, input.metric)}</p>)}
    </details>}
  </details>;
}
