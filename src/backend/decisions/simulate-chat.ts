import { missingChatFields } from '../../shared/chat-questions';
import { z } from 'zod';
import type { ChatTurnRequest, ChatTurnResponse } from '../../shared/simulate-chat';
import type { EvidenceInput } from '../../shared/decision-schema';
import type { Evidence } from '../../shared/decision-schema';
import { basisIssues, forecastLimitIssues } from '../../shared/forecast-provenance';
import { chatQuestionDraftKey } from '../../shared/chat-questions';
import type { Workspace } from '../workspaces/workspace-access';
import { CookinError } from '../infrastructure/http-error';
import { rows, transaction } from '../infrastructure/postgres';
import { providerFetch, ProviderResponseError } from '../infrastructure/source-network';
import { chatCompletionStream } from '../infrastructure/chat-completion-stream';
import type { ChatStreamEvent } from '../../shared/chat-stream';
import { toEvidence, storeEvidence } from '../evidence/evidence-store';
import { findDecision } from './decision-records';
import { approvedModel } from './model-connection';
import { chatModelOutput, chatOutputSchema, chatPatches, chatPromptVersion, chatSystemPrompt } from './simulate-chat-prompt';
import { applyChatTurn } from './simulate-chat-draft';
import { applyForecastBasis, modelSafeInput } from './forecast-basis';
import { searchPublicEvidence } from './public-research';
import { modelCatalog } from '../../shared/model-catalog';
import { simulationGaps } from '../../shared/simulation-flow';

export function simulateChatEnabled(workspace: Pick<Workspace, 'id' | 'demo'>) {
  const allowed = (process.env.COOKIN_SIMULATE_CHAT_WORKSPACES ?? '').split(',').map(value => value.trim()).filter(Boolean);
  return !workspace.demo && process.env.COOKIN_SIMULATE_CHAT === '1' &&
    (process.env.COOKIN_LOCAL_DEV === '1' || !allowed.length || allowed.includes(workspace.id));
}

type EvidenceRow = { id: string; item: EvidenceInput; imported_at: Date | string; reviewed: boolean };
type Source = Evidence;

const reviewed = "EXISTS (SELECT 1 FROM decision_signals s JOIN decisions d ON d.id=s.decision_id WHERE s.evidence_id=e.id AND d.workspace_id=$1 AND ($3::uuid IS NULL OR s.decision_id=$3) AND s.status IN ('reviewed','attached'))";
const reviewedInWorkspace = "EXISTS (SELECT 1 FROM decision_signals s JOIN decisions d ON d.id=s.decision_id WHERE s.evidence_id=e.id AND d.workspace_id=$1 AND s.status IN ('reviewed','attached'))";
const newForDecision = "EXISTS (SELECT 1 FROM decision_signals s WHERE s.evidence_id=e.id AND s.decision_id=$3 AND s.status='new')";
const currentEvidence = 'e.workspace_id=$1 AND (e.expires_at IS NULL OR e.expires_at>now())';

export async function chatSources(workspace: string, input: ChatTurnRequest, read: typeof rows = rows): Promise<Source[]> {
  const evidenceIds = [...new Set(input.draft.evidenceIds)];
  const watchIds = [...new Set(input.watchIds ?? [])];
  const decision = input.decision ?? null;
  const [attached, watches] = await Promise.all([
    evidenceIds.length ? read<EvidenceRow>(
      'SELECT e.id,e.item,e.imported_at,(e.watch_id IS NULL OR (' + reviewedInWorkspace + ' AND NOT ' + newForDecision + ')) AS reviewed FROM evidence_versions e ' +
      'WHERE ' + currentEvidence + ' AND e.id=ANY($2::uuid[])', [workspace, evidenceIds, decision],
    ) : [],
    watchIds.length ? read<{ id: string }>(
      'SELECT id FROM watches w WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND ($3::uuid IS NULL OR EXISTS ' +
      '(SELECT 1 FROM watch_targets t WHERE t.watch_id=w.id AND t.decision_id=$3))', [workspace, watchIds, decision],
    ) : [],
  ]);
  if (attached.length !== evidenceIds.length) throw new CookinError('One of the selected evidence items is unavailable.', 404);
  if (watches.length !== watchIds.length) throw new CookinError('One of the selected watches is unavailable for this decision.', 404);
  const watchEvidence = watchIds.length ? await read<EvidenceRow>(
    'SELECT e.id,e.item,e.imported_at,true AS reviewed FROM evidence_versions e WHERE ' + currentEvidence +
    " AND e.watch_id=ANY($2::uuid[]) AND e.item->>'modelAllowed'='true' " +
    "AND e.item->>'coverage'<>'metadata' AND " + reviewed + ' ORDER BY e.imported_at DESC LIMIT 12', [workspace, watchIds, decision],
  ) : [];
  const selected = new Map<string, Source>();
  for (const [kind, candidates] of [['attachment', attached], ['watch', watchEvidence]] as const) {
    let remaining = kind === 'attachment' ? 60000 : 12000;
    for (const row of candidates) {
      const item = toEvidence(row);
      if (selected.has(item.id) || !row.reviewed || !item.modelAllowed || item.coverage === 'metadata') continue;
      const excerpts: Source['excerpts'] = [];
      for (const excerpt of item.excerpts) {
        if (excerpt.text.length > remaining && kind === 'attachment') {
          throw new CookinError('Select a smaller set of excerpts to use these attachments in chat.', 413);
        }
        if (remaining <= 0) break;
        const text = excerpt.text.slice(0, remaining);
        remaining -= text.length;
        if (text.trim()) excerpts.push({ locator: excerpt.locator, text });
      }
      if (excerpts.length) selected.set(item.id, { ...item, excerpts });
    }
  }
  return [...selected.values()];
}

const responseSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }), finish_reason: z.string().nullish() })).min(1),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).optional(),
});

const budgets = new Map<string, { started: number; turns: number; active: boolean }>();
function reserveTurn(workspace: string) {
  const now = Date.now();
  for (const [id, budget] of budgets) if (now - budget.started >= 60000 && !budget.active) budgets.delete(id);
  const entry = budgets.get(workspace) ?? { started: now, turns: 0, active: false };
  if (entry.active || entry.turns >= 15) throw new CookinError('There are too many requests for this workspace. Try again shortly.', 429);
  entry.turns++;
  entry.active = true;
  budgets.set(workspace, entry);
  return () => { entry.active = false; };
}

export async function simulateChat(workspace: Workspace, input: ChatTurnRequest, requestSignal?: AbortSignal,
  onEvent: (event: ChatStreamEvent) => void = () => {}): Promise<ChatTurnResponse> {
  if (!simulateChatEnabled(workspace)) throw new CookinError('Natural-language Simulate is unavailable in this workspace.', 403);
  if (input.decision && !await findDecision(workspace.id, input.decision)) throw new CookinError('Decision not found.', 404);
  const model = await approvedModel(workspace);
  if (!model) throw new CookinError('Connect a workspace model in Settings to use natural-language Simulate.', 503);
  let evidence = await chatSources(workspace.id, input);
  onEvent({ type: 'progress', stage: 'sources', message: evidence.length
    ? `${evidence.length} approved sources selected` : 'Using your conversation and current draft', items: evidence.map(source => source.title) });
  const providerDraft = modelSafeInput({ ...input.draft, evidenceIds: input.draft.evidenceIds.filter(id => evidence.some(item => item.id === id)) }, evidence.map(item => item.id));
  const release = reserveTurn(workspace.id);
  const started = Date.now();
  const mode = input.mode ?? 'instant';
  const timeLimit = AbortSignal.timeout(mode === 'thinking' ? 180000 : 60000);
  const signal = requestSignal ? AbortSignal.any([timeLimit, requestSignal]) : timeLimit;
  const endpoint = model.provider === 'deepseek' ? 'https://api.deepseek.com/chat/completions' : 'https://api.groq.com/openai/v1/chat/completions';
  let usedModel: string = model.model;
  let outcome = 'unusable';
  let inputTokens = 0;
  let outputTokens = 0;
  let attempts = 0;
  let firstReplyMs: number | null = null;
  const emit = (event: ChatStreamEvent) => {
    if (event.type === 'reply' && event.text && firstReplyMs === null) firstReplyMs = Date.now() - started;
    onEvent(event);
  };
  let repair = '';
  let searched = false;
  let researchNote = '';
  let sourceLimits: z.infer<typeof chatModelOutput>['findings'] = [];
  const userMessages = [...input.history.filter(turn => turn.role === 'user').map(turn => turn.text), input.message];
  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      attempts++;
      let raw: unknown;
      try {
        const thinking = mode === 'thinking';
        usedModel = model.provider === 'deepseek' && !thinking ? 'deepseek-v4-pro' : model.model;
        const completion = model.provider === 'deepseek' ? {
          ...(thinking ? { max_tokens: 20000, thinking: { type: 'enabled' }, reasoning_effort: 'low' }
            : { max_tokens: 5500, thinking: { type: 'disabled' }, temperature: 0.3 }),
          response_format: { type: 'json_object' }, stream: true, stream_options: { include_usage: true },
        } : {
          max_completion_tokens: thinking ? 12000 : 7500, reasoning_effort: thinking ? 'medium' : 'low', include_reasoning: false, temperature: 0.4,
          response_format: { type: 'json_schema', json_schema: { name: 'simulate_chat', schema: chatOutputSchema, strict: true } },
        };
        emit({ type: 'progress', stage: 'waiting', message: thinking ? 'Waiting for the model to begin analysis' : 'Preparing a quick response' });
        const request: RequestInit = {
          method: 'POST', signal, headers: { Authorization: 'Bearer ' + model.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: usedModel, ...completion, messages: [
            { role: 'system', content: chatSystemPrompt + (thinking
              ? '\nThinking mode: use one concise evidence-and-calculation pass focused on the current request. Avoid exhaustive alternative plans or repeatedly planning the JSON format. Verify the necessary equations and source references, then answer. Keep the public reply under 150 words when possible. Basis records need final substituted equations and explicit assumptions, not a long narrative. Include only useful findings and necessary physical limits; leave unrelated records unchanged.'
              : '\nInstant mode: quick discussion, reading sources and capturing known facts only, usually under 120 words. This overrides the general instruction to develop option forecasts: leave new forecast estimates and calculated option effects unset in Instant. You may capture source-reported actuals, user-stated assumptions and simple conversions of user inputs, such as relative targets or monthly growth. Do not speculate about numerical future outcomes in the reply either. For a requested forecast, briefly explain what the supplied facts establish and invite the user to choose Thinking, or Analyze sources · Thinking when files are selected. Never ask the user to invent the forecast instead. Keep basis explanations concise, preserve all source requirements, and leave unchanged records alone.') +
              (model.provider === 'deepseek' ? '\nJSON format: ' + JSON.stringify(chatOutputSchema) : '') },
            { role: 'user', content: JSON.stringify({
              today: new Date().toISOString().slice(0, 10), draft: providerDraft,
              missingInputs: [...missingChatFields(input.draft), ...basisIssues(input.draft).map(field => 'source:' + field)],
              constraintViolations: forecastLimitIssues(input.draft).map(issue => issue.message),
              previewBlockers: simulationGaps(input.draft),
              history: input.history, latestMessage: input.message, userSources: userMessages.map((text, index) => ({ index, text })), evidence, sourceLimits,
              researchState: { sourceRequestShown: input.sourceRequestShown ?? false, alreadySearched: searched, note: researchNote },
              ...(repair ? { repair: 'Your previous JSON could not be applied: ' + repair + '. Correct its structure or ranges while preserving the conversational answer.' } : {}),
            }) },
          ] }),
        };
        // Groq Structured Outputs currently require a non-streaming provider response.
        raw = model.provider === 'deepseek' ? await chatCompletionStream(endpoint, request, emit) : await providerFetch(endpoint, request);
      } catch (error) {
        if (requestSignal?.aborted) { outcome = 'cancelled'; throw error; }
        console.info('Simulate chat provider request failed', { prompt: chatPromptVersion, model: usedModel,
          status: error instanceof ProviderResponseError ? error.status : null });
        if (error instanceof ProviderResponseError && error.status === 402) {
          outcome = 'insufficient-credit';
          throw new CookinError('The workspace model account has insufficient API credit. Ask your workspace admin to top up the account or choose another connected model in Settings. Your draft and message are kept.', 503);
        }
        if (error instanceof ProviderResponseError && error.status === 429) {
          outcome = 'rate-limited';
          throw new CookinError('The model is handling too many requests. Try again shortly.', 429);
        }
        if (!signal.aborted && attempt === 1 && (!(error instanceof ProviderResponseError) || error.status >= 500)) {
          emit({ type: 'reset' });
          emit({ type: 'progress', stage: 'retrying', message: 'Reconnecting to finish the response' });
          continue;
        }
        outcome = signal.aborted ? 'timeout' : 'unavailable';
        throw new CookinError(signal.aborted
          ? 'This response exceeded the time limit. Your draft is unchanged. Retry, or choose Instant for a quick discussion.'
          : 'Cookin’ couldn’t reach the model. Your message is available to retry.', signal.aborted ? 504 : 503);
      }
      try {
        const response = responseSchema.parse(raw);
        inputTokens += response.usage?.prompt_tokens ?? 0;
        outputTokens += response.usage?.completion_tokens ?? 0;
        if (response.choices[0].finish_reason === 'length') throw new Error('The response reached its output limit. Return a complete compact JSON object with concise explanations and only necessary findings.');
        if (!response.choices[0].message.content.trim()) throw new Error('The provider returned blank JSON output. Return one complete JSON object without surrounding prose.');
        const result = chatModelOutput.parse(JSON.parse(response.choices[0].message.content));
        const limitKey = (finding: typeof sourceLimits[number]) => finding.limit?.optionId ?? finding.limit?.optionName ?? 'status-quo';
        result.findings.push(...sourceLimits.filter(finding => !result.findings.some(next => next.limit && limitKey(next) === limitKey(finding))));
        sourceLimits = result.findings.filter(finding => finding.limit);
        if (result.research) {
          if (searched) throw new Error('Use the returned public sources or explain missing data. Do not search again this turn.');
          if (!userMessages[result.research.userMessage]) throw new Error('A research request must reference an existing userSources message index.');
          if (result.research.reason === 'provided_data_insufficient' && !input.sourceRequestShown && !evidence.length) {
            throw new Error('First explain the missing company information and request uploads or connected sources before public research.');
          }
          searched = true;
          emit({ type: 'reset' });
          emit({ type: 'progress', stage: 'searching', message: 'Searching public sources', items: result.research.queries });
          const searchModel = model.provider === 'deepseek' ? model : await approvedModel({ ...workspace, model_provider: 'deepseek', model_name: modelCatalog.deepseek.id });
          try {
            if (!searchModel) throw new Error('No search account is configured.');
            const found = await searchPublicEvidence(result.research.queries, searchModel.key, { signal,
              persist: item => transaction(client => storeEvidence(client, workspace.id, item)),
            });
            evidence = [...evidence, ...found.filter(item => !evidence.some(existing => existing.id === item.id))];
            emit({ type: 'progress', stage: 'sources', message: `${found.length} public source excerpts retrieved`, items: found.map(source => source.title) });
            researchNote = found.length ? 'Public page excerpts were retrieved. Evaluate applicability; company actuals remain unknown unless supplied.'
              : 'No citable page text was available. Do not invent source support or use search summaries as reported facts.';
          } catch {
            researchNote = 'Public research is unavailable for this request. Explain remaining data needs and avoid unsupported numerical forecasts.';
          }
          attempt--;
          continue;
        }
        emit({ type: 'progress', stage: 'validating', message: 'Checking draft values, source references and forecast limits' });
        const citedIds = [...result.citations, ...result.numbers.flatMap(entry => entry.citations.map(citation => citation.evidenceId)),
          ...result.findings.flatMap(finding => finding.citations.map(citation => citation.evidenceId))];
        const citations = [...new Set(citedIds)].map(id => {
          const item = evidence.find(candidate => candidate.id === id);
          if (!item) throw new Error('Invalid source citation.');
          return { id, title: item.title };
        });
        const turn = applyChatTurn(input.draft, chatPatches(result, mode));
        turn.draft.evidenceIds = [...new Set([...turn.draft.evidenceIds, ...citedIds])];
        const basis = result.numbers.map(group => ({ ...group, fields: group.values.filter(value => value.value !== null).map(value => value.field) })).filter(group => group.fields.length);
        turn.draft = applyForecastBasis(input.draft, turn.draft, basis, result.findings, {
          sources: evidence, userMessages, producer: model.provider + ' / ' + usedModel + ' / ' + chatPromptVersion + ' / ' + mode,
        });
        turn.changed = JSON.stringify(turn.draft) !== JSON.stringify(input.draft);
        if (turn.questions) turn.questions.draftKey = chatQuestionDraftKey(turn.draft);
        outcome = 'ready';
        return { ...turn, mode, citations, evidence: evidence.filter(item => turn.draft.evidenceIds.includes(item.id)), revision: input.revision };
      } catch (error) {
        repair = error instanceof Error ? error.message.slice(0, 1200) : 'Invalid structured turn';
        console.info('Simulate chat repair', { prompt: chatPromptVersion, attempt,
          issue: error instanceof z.ZodError ? JSON.stringify(error.issues.map(issue => ({ path: issue.path, code: issue.code })))
            : error instanceof SyntaxError ? 'Invalid JSON' : error instanceof Error ? error.message : 'Invalid turn' });
        if (signal.aborted) break;
        if (attempt === 1) {
          emit({ type: 'reset' });
          emit({ type: 'progress', stage: 'retrying', message: 'Rechecking a detail before updating the draft' });
        }
      }
    }
    throw new CookinError(mode === 'instant' ? 'The quick response did not pass the draft checks. Try Thinking or retry with the draft intact.'
      : 'Cookin’ could not finish checking the response. Retry with the draft intact.', 502);
  } finally {
    release();
    console.info('Simulate chat turn', { prompt: chatPromptVersion, model: usedModel, mode, outcome, durationMs: Date.now() - started, firstReplyMs, inputTokens, outputTokens, attempts });
  }
}
