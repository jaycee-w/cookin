import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { basisIssues, forecastLimitIssues, forecastValues, manualBasis, type ForecastProvenance, type SourceCitation, basisProposal, findingProposal } from '../../shared/forecast-provenance';
import { restoreChatDraft, type ChatDraft } from '../../shared/simulate-chat';
import type { DecisionInput, Evidence } from '../../shared/decision-schema';
import { CookinError } from '../infrastructure/http-error';

type CitationSource = Pick<Evidence, 'id' | 'kind' | 'excerpts'>;
const normalized = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim();

export function modelSafeInput<T extends ChatDraft | DecisionInput>(input: T, sourceIds: string[]): T {
  if (!input.provenance) return input;
  const selected = new Set(sourceIds);
  const values = forecastValues(input);
  const stale = new Set(basisIssues(input));
  return { ...input, provenance: { ...input.provenance,
    entries: input.provenance.entries.filter(entry => entry.citations.every(citation => selected.has(citation.evidenceId)) &&
      Object.entries(entry.values).every(([field, value]) => values[field] === value && !stale.has(field))),
    findings: input.provenance.findings.filter(finding => (!stale.size || finding.limit) &&
      finding.citations.every(citation => selected.has(citation.evidenceId)) && Object.entries(finding.dependencies).every(([field, value]) => values[field] === value)),
  } };
}

export function validateCitations(citations: SourceCitation[], sources: CitationSource[]) {
  for (const citation of citations) {
    const source = sources.find(source => source.id === citation.evidenceId);
    const prefix = 'A citation must quote an available selected excerpt: ';
    if (!source) throw new Error(prefix + 'unknown evidence ID ' + citation.evidenceId + '.');
    const excerpt = source.excerpts.find(excerpt => excerpt.locator === citation.locator);
    if (!excerpt) throw new Error(prefix + 'copy a locator exactly from evidence ' + source.id + ': ' + source.excerpts.map(excerpt => excerpt.locator).join('; '));
    if (!normalized(citation.quote) || !normalized(excerpt.text).includes(normalized(citation.quote))) {
      throw new Error(prefix + 'the quote for evidence ' + source.id + ' is not verbatim. Copy a short exact phrase from its excerpt at ' + excerpt.locator + ', without rewriting or combining sentences.');
    }
  }
}

export function validateForecastBasis(input: DecisionInput, sources: CitationSource[]) {
  if (!input.provenance) return;
  const limits = forecastLimitIssues(input);
  if (limits.length) throw new CookinError(limits.map(issue => issue.message).join(' '));
  const gaps = basisIssues(input);
  const values = forecastValues(input);
  const staleFindings = input.provenance.findings.some(finding => finding.citations.some(citation => !input.evidenceIds.includes(citation.evidenceId)) ||
    Object.entries(finding.dependencies).some(([field, value]) => values[field] !== value || gaps.includes(field)));
  if (gaps.length || staleFindings) throw new CookinError('Some forecast inputs have missing or outdated sources. Analyze the selected data or review manual assumptions before saving.');
  try {
    for (const entry of input.provenance.entries) validateCitations(entry.citations, sources);
    for (const finding of input.provenance.findings) validateCitations(finding.citations, sources);
  } catch { throw new CookinError('A saved source reference no longer matches its evidence excerpt. Review the sources before saving.'); }
}

export function applyForecastBasis(previous: ChatDraft, draft: ChatDraft,
  proposals: z.infer<typeof basisProposal>[], findings: z.infer<typeof findingProposal>[], context: {
    sources: CitationSource[]; userMessages: string[]; producer: string;
  }) {
  draft = structuredClone(draft);
  const zeroEffects = draft.options.filter(option => option.assumption.risk === null &&
    (['low', 'likely', 'high'] as const).every(field => option.assumption[field] === 0) &&
    proposals.some(proposal => (proposal.optionId === option.id || proposal.optionName === option.name) && proposal.fields.some(field => ['low', 'likely', 'high'].includes(field))));
  for (const option of zeroEffects) option.assumption.risk = 0;
  proposals = proposals.concat(zeroEffects.map<z.infer<typeof basisProposal>>(option => ({ fields: ['risk'], optionId: option.id, optionName: null,
    kind: 'calculated', explanation: 'All incremental effects are zero. The no-additional-impact branch therefore cannot change the result; the application uses 0% for this redundant parameter.',
    citations: [], userMessage: null, assumptions: [], inputs: ['low', 'likely', 'high'].map(field => 'option:' + option.id + ':' + field),
  })));
  const before = forecastValues(previous);
  const values = forecastValues(draft);
  const base = previous.provenance ?? manualBasis(undefined, restoreChatDraft(previous)).provenance!;
  const canonical = (field: string) => {
    if (Object.hasOwn(values, field)) return field;
    for (const option of draft.options) {
      for (const key of ['name', 'description', 'low', 'likely', 'high', 'risk']) {
        if (field === 'option:' + option.name + ':' + key) return 'option:' + option.id + ':' + key;
      }
    }
    throw new Error('A calculation references an unknown input: ' + field);
  };
  const dependencies = (fields: string[], optionId?: string) => Object.fromEntries(fields.map(field => {
    const key = canonical(optionId && ['low', 'likely', 'high', 'risk', 'name', 'description'].includes(field) ? 'option:' + optionId + ':' + field : field);
    return [key, values[key]];
  }));
  const newEntries: ForecastProvenance['entries'] = [];
  const citationsFor = (references: z.infer<typeof basisProposal>['citations']) => references.map(reference => {
    const source = context.sources.find(source => source.id === reference.evidenceId);
    const excerpt = source?.excerpts.find(excerpt => normalized(excerpt.locator) === normalized(reference.locator));
    if (!source || !excerpt) throw new Error('Reference a supplied evidence ID and a locator from that same source. The locator "' +
      reference.locator + '" does not belong to evidence ' + reference.evidenceId + '.');
    return { evidenceId: source.id, locator: excerpt.locator, quote: excerpt.text.slice(0, 800) };
  });
  for (const proposal of proposals) {
    const citations = citationsFor(proposal.citations);
    const userQuote = proposal.userMessage === null
      ? (proposal.kind === 'user' || (proposal.kind === 'calculated' && !proposal.citations.length && !proposal.inputs.length)
        ? context.userMessages.join('\n\n').slice(-6000) || null : null)
      : context.userMessages[proposal.userMessage];
    if (proposal.userMessage !== null && !userQuote) throw new Error('Reference an existing userSources message index.');
    if (proposal.kind === 'user' && !userQuote) throw new Error('User-provided values need their supporting user message index.');
    if (proposal.kind === 'reported' && !proposal.citations.length) throw new Error('Reported observations need a source excerpt. A figure the user stated in chat is kind="user" with its userSources index.');
    if (proposal.kind === 'calculated' && !proposal.citations.length && !userQuote && !proposal.inputs.length) {
      throw new Error('A calculation needs source excerpts, user information, or referenced inputs.');
    }
    const option = proposal.optionId || proposal.optionName ? draft.options.find(option => proposal.optionId
      ? option.id === proposal.optionId : option.name === proposal.optionName) : undefined;
    const fields = proposal.fields.map(field => {
      if (['low', 'likely', 'high', 'risk'].includes(field)) {
        if (!option) throw new Error('An option estimate needs a known option.');
        return 'option:' + option.id + ':' + field;
      }
      if (option) throw new Error('A decision-level source must not refer to an option.');
      return field;
    });
    if (fields.some(field => typeof values[field] !== 'number')) throw new Error('Sources can only be attached to supplied numeric values.');
    const futureRiskEstimate = proposal.kind === 'calculated' && fields.some(field => field.endsWith(':risk') && values[field] !== 0);
    const kind = futureRiskEstimate ? 'estimated' : proposal.kind;
    const assumptions = [...proposal.assumptions, ...(futureRiskEstimate
      ? ['Applying a historical or calculated rate to this future option is a modeling assumption, not an observed outcome.'] : [])];
    const inputDependencies = dependencies(proposal.inputs, option?.id);
    // Direct observations are graph roots. Option context guards are added separately below.
    if (kind === 'reported' || kind === 'user') for (const field of Object.keys(inputDependencies)) {
      if (['baseline', 'monthlyTrend', 'target', 'horizon'].includes(field) || /:(low|likely|high|risk)$/.test(field)) delete inputDependencies[field];
    }
    const inputFields = [...new Set([
      ...(option ? ['question', 'option:' + option.id + ':name', 'option:' + option.id + ':description',
        ...['baseline', 'monthlyTrend', 'horizon'].filter(field => typeof values[field] === 'number')] : []),
    ])];
    if (kind === 'estimated' && !citations.length && !userQuote && !proposal.inputs.length &&
      !inputFields.some(field => field === 'baseline' || field === 'monthlyTrend')) {
      throw new Error('A model estimate needs supporting sources or traced company actuals. Request missing data instead of inventing support.');
    }
    const record = { kind,
      metric: draft.metric, unit: draft.unit, explanation: proposal.explanation, citations,
      userQuote: userQuote ?? null, assumptions: kind === 'estimated' && !assumptions.length ? [proposal.explanation] : assumptions,
      dependencies: { ...inputDependencies, ...dependencies(inputFields, option?.id) },
      createdAt: new Date().toISOString(), producer: context.producer };
    // Split only groups that refer to one of their own values, preserving edges between different values.
    const groups = fields.some(field => Object.hasOwn(record.dependencies, field)) ? fields.map(field => [field]) : [fields];
    for (const group of groups) {
      const inputDependencies = { ...record.dependencies };
      for (const field of group) delete inputDependencies[field];
      newEntries.push({ ...record, id: randomUUID(), values: Object.fromEntries(group.map(field => [field, values[field]])), dependencies: inputDependencies });
    }
  }
  const replaced = new Set(newEntries.flatMap(entry => Object.keys(entry.values)));
  const entries = base.entries.map(entry => ({ ...entry,
    values: Object.fromEntries(Object.entries(entry.values).filter(([field]) => typeof values[field] === 'number' && !replaced.has(field))),
  })).filter(entry => Object.keys(entry.values).length).concat(newEntries.map((entry, index) => ({ ...entry,
    values: Object.fromEntries(Object.entries(entry.values).filter(([field]) => !newEntries.slice(index + 1).some(later => Object.hasOwn(later.values, field)))),
  })).filter(entry => Object.keys(entry.values).length));
  const missing = Object.keys(values).filter(field => typeof values[field] === 'number' && before[field] !== values[field] && !replaced.has(field));
  if (missing.length) throw new Error('Include a source or calculation basis for changed values: ' + missing.join(', '));
  const proposedFindings = findings.filter(finding => finding.citations.length || finding.inputs.length).map(finding => {
    const citations = citationsFor(finding.citations);
    const boundOption = finding.limit && (finding.limit.optionId || finding.limit.optionName) ? draft.options.find(option =>
      finding.limit!.optionId ? option.id === finding.limit!.optionId : option.name === finding.limit!.optionName) : undefined;
    if (finding.limit && (finding.limit.optionId || finding.limit.optionName) && !boundOption) throw new Error('A forecast boundary must refer to a known option.');
    return { id: randomUUID(), text: finding.text, kind: finding.kind === 'reported' && !citations.length ? 'inference' as const : finding.kind, citations, dependencies: dependencies([...new Set([
      ...finding.inputs.filter(field => !finding.limit || field !== 'monthlyTrend'), 'question', 'metric', 'unit',
      ...draft.options.flatMap(option => ['option:' + option.id + ':name', 'option:' + option.id + ':description']),
    ])], boundOption?.id), ...(finding.limit ? { limit: { optionId: boundOption?.id ?? null, minimum: finding.limit.minimumEndpoint, maximum: finding.limit.maximumEndpoint } } : {}) };
  });
  const combinedFindings = findings.length ? [...base.findings.filter(finding => finding.limit &&
    !proposedFindings.some(next => next.limit && next.limit.optionId === finding.limit!.optionId)), ...proposedFindings] : base.findings;
  const nextFindings = [...combinedFindings.filter(finding => finding.limit), ...combinedFindings.filter(finding => !finding.limit)].slice(0, 8);
  const cited = [...newEntries.flatMap(entry => entry.citations), ...proposedFindings.flatMap(finding => finding.citations)];
  const evidenceIds = [...new Set([...draft.evidenceIds, ...cited.map(citation => citation.evidenceId)])];
  if (evidenceIds.length > 24) throw new Error('Select a smaller set of evidence for this decision.');
  const provenance: ForecastProvenance = { version: 1,
    private: base.private || cited.some(citation => context.sources.find(source => source.id === citation.evidenceId)?.kind === 'internal'),
    entries, findings: nextFindings.filter(finding => finding.citations.every(citation => evidenceIds.includes(citation.evidenceId)) &&
      Object.entries(finding.dependencies).every(([field, value]) => values[field] === value)) };
  const next = { ...draft, evidenceIds, provenance };
  const limits = forecastLimitIssues(next);
  if (limits.length && (replaced.size || proposedFindings.some(finding => finding.limit))) throw new Error(limits.map(issue => issue.message).join(' '));
  const invalid = basisIssues(next).filter(field => replaced.has(field));
  if (invalid.length) throw new Error('New basis records have circular, missing or outdated input dependencies: ' + invalid.join(', '));
  return next;
}
