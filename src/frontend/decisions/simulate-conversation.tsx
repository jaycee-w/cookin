'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { nextDecisionStep } from '@/shared/simulate-conversation';
import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import { boundedChatHistory, chatHistoryLimit, chatMessageLimit, type ChatMode, type ChatTurnResponse } from '@/shared/simulate-chat';
import type { ChatProgress, ChatStreamEvent } from '@/shared/chat-stream';
import { currentChatQuestions } from '@/shared/chat-questions';
import { ChatQuestionsCard } from './chat-questions';
import { sampleDecision } from '@/shared/packaging-sample';
import { ModelDataUseNotice } from '@/frontend/evidence/data-use';
import { ChatRequestError, chatSubmissionMessage, chatTurnsForEvidence } from './simulate-chat-client';
import { canDevelopForecast, simulationGaps } from '@/shared/simulation-flow';

type Turn = { user: string; contextKey?: string; assistant?: string; questions?: ChatTurnResponse['questions']; citations?: ChatTurnResponse['citations']; prompt?: string; accepted?: boolean;
  mode?: ChatMode; durationMs?: number; activity?: ChatProgress[]; sources?: { id: string; title: string }[] };
export type ChatMessage = { role: 'user' | 'assistant'; text: string };
export type ChatRequestContext = {
  sourceRequestShown: boolean; mode: ChatMode; signal: AbortSignal; onEvent: (event: ChatStreamEvent) => void;
  /** New for every intentional send, including Retry and a mode switch, so the server never treats it as a duplicate. */
  clientRequestId: string;
};
/** A message placed in the composer for the user to read and send, such as "Review impact". */
export type ChatPrefill = { key: string; text: string; mode: ChatMode };

/** User-facing copy for a failed turn; adds the local reset time when the server gives one. */
function chatErrorMessage(error: unknown) {
  if (!(error instanceof Error)) return 'Cookin’ could not send this message.';
  if (error instanceof ChatRequestError && error.retry === 'retry_after' && error.retryAt) {
    const at = new Date(error.retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return error.message + ' Try again after ' + at + '.';
  }
  return error.message;
}

export function SimulateConversation({ input, demo, onPatch, attached, hasWatchSources = false, onAttach, onFollow, onReview, onPreview, onDraft, busy, ready, contextKey, onChat, aiNote, prefill }: {
  /** One-line AI availability/allowance note shown under the composer. */
  aiNote?: string | null;
  prefill?: ChatPrefill;
  input: DecisionInput; demo: boolean; onPatch: (patch: Partial<DecisionInput>) => void;
  attached: Evidence[]; hasWatchSources?: boolean; onAttach: () => void; onFollow: () => void;
  onReview: () => void; onPreview: () => void; onDraft: () => void; busy: boolean; ready: boolean; contextKey: string;
  onChat?: (message: string, history: ChatMessage[], context: ChatRequestContext) => Promise<Pick<ChatTurnResponse, 'reply' | 'citations' | 'questions' | 'mode' | 'evidence'>>;
}) {
  const [answer, setAnswer] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [dismissedQuestions, setDismissedQuestions] = useState(-1);
  const [chatError, setChatError] = useState('');
  const [failedRequest, setFailedRequest] = useState<{ message: string; fromComposer: boolean } | null>(null);
  const [restartRequest, setRestartRequest] = useState<{ message: string; fromComposer: boolean } | null>(null);
  const [questionDraft, setQuestionDraft] = useState<{ key: string; values: Record<string, string> }>({ key: '', values: {} });
  const [sending, setSending] = useState(false);
  const [mode, setMode] = useState<ChatMode>('instant');
  const [pendingUser, setPendingUser] = useState('');
  const [partialReply, setPartialReply] = useState('');
  const [activity, setActivity] = useState<ChatProgress[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  const [chatNotice, setChatNotice] = useState('');
  const abort = useRef<AbortController | null>(null);
  const activeRequest = useRef<{ message: string; fromComposer: boolean } | null>(null);
  const sendingRef = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const followOutput = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);
  const step = !onChat ? nextDecisionStep(input, () => crypto.randomUUID()) : null;
  const canReply = Boolean(onChat || step);
  const opening = !input.question.trim() && !turns.length;
  const questions = onChat && !ready && dismissedQuestions !== turns.length
    ? currentChatQuestions(input, turns.at(-1)?.questions) : null;
  const questionsKey = JSON.stringify([turns.length, questions]);
  const questionAnswers = questionDraft.key === questionsKey ? questionDraft.values : {};
  const hasAnswers = Boolean(questions?.fields.some(field => questionAnswers[field.id]?.trim()));
  const hasSources = attached.some(item => item.modelAllowed) || hasWatchSources;
  const canSend = Boolean(answer.trim() || (onChat && (hasAnswers || hasSources)));
  const hasRetry = Boolean(chatError && failedRequest);
  const combined = Boolean(questions && (hasAnswers || hasSources));
  const sourcePermissions = JSON.stringify(attached.map(item => [item.id, item.modelAllowed]));
  const gaps = simulationGaps(input);
  const develop = canDevelopForecast(input);

  useEffect(() => { setChatError(''); setFailedRequest(null); }, [contextKey, sourcePermissions]);

  useEffect(() => {
    if (sending || busy || !restartRequest) return;
    setRestartRequest(null);
    void submitMessage(restartRequest.message, restartRequest.fromComposer, 'instant');
  }, [sending, busy, restartRequest]);

  useEffect(() => {
    if ((!turns.length && !sending) || !history.current) return;
    if (!followOutput.current) return;
    const questionCard = history.current.querySelector('.chat-questions');
    if (questionCard && !sending && questions) {
      history.current.scrollTop += questionCard.getBoundingClientRect().top - history.current.getBoundingClientRect().top - 12;
    } else history.current.scrollTop = history.current.scrollHeight;
  }, [turns, step?.prompt, sending, dismissedQuestions, partialReply, activity]);

  useEffect(() => () => abort.current?.abort(), []);

  // A new prefill replaces the composer text and mode; nothing is sent until the user sends it.
  useEffect(() => {
    if (!prefill || !onChat) return;
    setAnswer(prefill.text);
    setMode(prefill.mode);
    composer.current?.focus();
  }, [prefill?.key]);

  useEffect(() => {
    if (composer.current) {
      composer.current.style.height = 'auto';
      composer.current.style.height = Math.min(composer.current.scrollHeight, 164) + 'px';
    }
  }, [answer, canReply, sending]);

  async function submitMessage(reply: string, fromComposer = false, requestMode = mode) {
    if (!reply.trim() || busy || sendingRef.current) return;
    if (!onChat) {
      if (!step) return;
      const patch = step.apply(reply);
      setTurns(previous => [...previous, { prompt: step.prompt, user: reply, accepted: Boolean(patch) }].slice(-24));
      if (patch) onPatch(patch);
      setAnswer('');
      composer.current?.focus();
      return;
    }

    sendingRef.current = true;
    setMode(requestMode);
    followOutput.current = true;
    setSending(true);
    activeRequest.current = { message: reply, fromComposer };
    setChatError('');
    setFailedRequest(null);
    setChatNotice('');
    setPendingUser(reply);
    setPartialReply('');
    setActivity([]);
    const start = Date.now();
    setStartedAt(start);
    const controller = new AbortController();
    abort.current = controller;
    const activities: ChatProgress[] = [];
    try {
      const history: ChatMessage[] = boundedChatHistory(chatTurnsForEvidence(turns, attached).slice(-chatHistoryLimit / 2).flatMap(turn => turn.assistant
        ? [{ role: 'user' as const, text: turn.user.slice(0, 2000) }, { role: 'assistant' as const, text: (turn.assistant +
            (turn.questions ? '\nQuestions shown: ' + turn.questions.fields.map(field => field.label +
              (field.choices?.length ? ' Choices: ' + field.choices.map(choice => choice.label + ' — ' + choice.description).join('; ') : '')).join(' | ') : '')).slice(0, 2000) }]
        : []));
      const result = await onChat(reply, history, { mode: requestMode, signal: controller.signal, clientRequestId: crypto.randomUUID(),
        onEvent: event => {
          if (controller.signal.aborted) return;
          if (event.type === 'reply') setPartialReply(event.text);
          if (event.type === 'reset') setPartialReply('');
          if (event.type === 'progress') { activities.push(event); setActivity(activities.slice(-12)); }
        }, sourceRequestShown: turns.some(turn => (turn.questions && turn.questions.kind !== 'clarification') ||
        turn.questions?.fields.some(field => field.action === 'attach_evidence' || field.action === 'follow_source')) });
      setTurns(previous => [...previous, { user: reply, contextKey, assistant: result.reply, citations: result.citations,
        questions: result.questions, mode: result.mode ?? requestMode, durationMs: Date.now() - start, activity: activities.slice(-12),
        sources: result.evidence?.map(({ id, title }) => ({ id, title })) }].slice(-24));
      setDismissedQuestions(-1);
      setQuestionDraft({ key: '', values: {} });
      if (fromComposer) setAnswer('');
    } catch (error) {
      if (controller.signal.aborted) setChatNotice('Stopped. Your draft has not changed.');
      else {
        const typed = error instanceof ChatRequestError ? error : null;
        // Access problems need a settings change, not a resend.
        setFailedRequest(typed?.code === 'AI_ACCESS_DISABLED' ? null : { message: reply, fromComposer });
        setChatError(chatErrorMessage(error));
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
      setPendingUser('');
      setPartialReply('');
      abort.current = null;
      activeRequest.current = null;
    }
  }

  async function submitTogether(analyze = false) {
    if (!canSend && !analyze) return;
    try {
      const message = onChat ? chatSubmissionMessage(answer, questions, questionAnswers, analyze) : answer.trim();
      await submitMessage(message, Boolean(answer.trim()), analyze ? 'thinking' : mode);
    } catch (error) {
      setFailedRequest(null);
      setChatError(error instanceof Error ? error.message : 'Could not prepare this message.');
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (chatError && failedRequest) void submitMessage(failedRequest.message, failedRequest.fromComposer);
    else void submitTogether();
  }

  function openSource(action: () => void) {
    setMenuOpen(false);
    addButton.current?.focus();
    action();
  }

  return <section className="simulate-chat" aria-label="Simulate conversation">
    <header className="simulate-chat-header">
      <h2>Simulate</h2>
      <div className="simulate-chat-controls">
        {onChat && <select className="simulate-mode-select" aria-label="Response mode" value={restartRequest ? 'instant' : mode}
          disabled={busy || Boolean(restartRequest) || (sending && mode === 'instant')}
          title={sending ? 'Switching to Instant stops this response and restarts it with the same submitted inputs.'
            : mode === 'instant' ? 'Shorter, faster replies for quick discussions' : 'More time to analyze evidence and calculations'}
          onChange={event => {
            const next = event.target.value as ChatMode;
            if (sending && next === 'instant' && activeRequest.current) {
              setRestartRequest(activeRequest.current);
              abort.current?.abort();
            } else if (!sending) setMode(next);
          }}>
          <option value="instant">Instant</option><option value="thinking">Thinking</option>
        </select>}
        <a className="button outline small simulate-context-jump" href="#decision-context">Context</a>
        <button className="button outline small" type="button" onClick={onDraft}>Open draft</button>
      </div>
    </header>
    <div className="simulate-history" ref={history} role="log" tabIndex={0} aria-label="Conversation history" onScroll={event => {
      const view = event.currentTarget;
      followOutput.current = view.scrollHeight - view.scrollTop - view.clientHeight < 80;
    }}>
      {opening && !sending ? <div className="simulate-welcome">
        <p className="simulate-welcome-title">What are you deciding?</p>
        <p>Describe a product decision in your own words. Cookin’ will help you define what to compare and how to measure it.</p>
        {(demo || onChat) && <button type="button" className="simulate-example" onClick={() => {
          setAnswer(sampleDecision.question);
          composer.current?.focus();
        }}>
          <small>Try the sample</small><strong>{sampleDecision.question}</strong><span aria-hidden="true">↗</span>
        </button>}
      </div> : <div className="simulate-messages">
        {turns.map((turn, index) => <div className="simulate-turn" key={index}>
          {index === 0 && turn.prompt && <p className="simulate-prompt">{turn.prompt}</p>}
          <p className="simulate-reply"><span className="simulate-sr-only">You said </span>{turn.user}</p>
          {!!turn.sources?.length && <p className="caption simulate-turn-sources">Sent together · {turn.sources.map(source => source.title).join(' · ')}</p>}
          {turn.assistant && <div className="simulate-next">
            <span className="simulate-avatar" aria-hidden="true">C</span>
            <div><strong>Cookin’</strong>
              {turn.mode && <ChatActivity mode={turn.mode} activity={turn.activity ?? []} durationMs={turn.durationMs} />}
              <ChatReply text={turn.assistant} />
              {turn.citations && turn.citations.length > 0 && <p className="caption">Sources · {turn.citations.map(source => source.title).join(' · ')}</p>}
            </div>
          </div>}
          {turn.accepted === false && <p className="simulate-retry">Try the requested format or open the draft to edit the value.</p>}
          {turns[index + 1]?.prompt && <p className="simulate-prompt">{turns[index + 1].prompt}</p>}
        </div>)}
        {sending && <div className="simulate-turn">
          <p className="simulate-reply"><span className="simulate-sr-only">You said </span>{pendingUser}</p>
          <div className="simulate-next"><span className="simulate-avatar" aria-hidden="true">C</span><div>
            <strong>Cookin’</strong><ChatActivity mode={mode} activity={activity} startedAt={startedAt} />
            {partialReply && <div aria-live="off"><p className="caption">Draft reply · checking before updating your decision</p><ChatReply text={partialReply} /></div>}
          </div></div>
        </div>}
        <div hidden={sending}>{questions && <ChatQuestionsCard key={questionsKey} questions={questions} answers={questionAnswers}
          onAnswer={(field, value) => {
            setQuestionDraft(previous => ({ key: questionsKey, values: { ...(previous.key === questionsKey ? previous.values : {}), [field]: value } }));
            setChatError(''); setFailedRequest(null);
          }} disabled={busy || sending} canSubmit={canSend}
          submitLabel={hasSources ? 'Send answers & sources' : questions.kind === 'clarification' ? 'Confirm interpretation' : 'Send details'}
          onSubmit={() => submitTogether()} onDismiss={() => setDismissedQuestions(turns.length)} onAttach={onAttach} onFollow={onFollow} />}</div>
        {!onChat && <div className="simulate-next">
          <span className="simulate-avatar" aria-hidden="true">C</span>
          <div><strong>Cookin’</strong><p className="simulate-prompt">{step?.prompt ?? 'Your draft is ready for review. Check the assumptions and supporting evidence before running the forecast.'}</p></div>
        </div>}
        {onChat && input.question.trim() && !sending && <section className="simulate-next-step" aria-label="Next simulation step">
      <strong>{ready ? 'Ready to preview' : develop ? 'Forecast needs analysis' : 'Not ready to preview'}</strong>
      <p className="caption">{ready ? 'Your simulation inputs have passed the checks. Open the preview, or review the assumptions first.'
        : develop ? 'Some option effects, uncertainty or supporting information are still missing. Use Thinking to develop or check them from your data.'
        : 'Still needed: ' + gaps.filter(gap => gap.kind === 'input').map(gap => gap.message).slice(0, 3).join('; ') + '. You can answer in chat or add a source.'}</p>
      <div className="actions">
        {ready && <button type="button" className="button primary small" disabled={busy} onClick={onPreview}>Preview simulation</button>}
        {!ready && develop && <button type="button" className="button primary small" disabled={busy} onClick={() => void submitTogether(true)}>Develop forecast · Thinking</button>}
        <button type="button" className="button outline small" disabled={busy} onClick={onReview}>Review assumptions</button>
        {!ready && !develop && <button type="button" className="button outline small" disabled={busy} onClick={onAttach}>Add company data</button>}
      </div>
        </section>}
      </div>}
    </div>
    <form className="simulate-composer" onSubmit={send}>
      {attached.length > 0 && <div className="simulate-chips" aria-label="Evidence attached to this decision">
        {attached.slice(0, 3).map(item => <span className="simulate-chip-group" key={item.id}>
          <button type="button" className="simulate-chip" onClick={onAttach} title={item.title}>
            <span aria-hidden="true">↗</span>{item.title}{!item.modelAllowed && ' · reference only'}
          </button>
          <button type="button" className="simulate-chip-remove" aria-label={'Remove ' + item.title} disabled={sending}
            onClick={() => onPatch({ evidenceIds: input.evidenceIds.filter(id => id !== item.id) })}>×</button>
        </span>)}
        {attached.length > 3 && <button type="button" className="simulate-chip" onClick={onAttach}>+{attached.length - 3} more</button>}
      </div>}
      {onChat && attached.length > 0 && <>
        <ModelDataUseNotice />
        {!sending && <p className="caption">{questions ? 'Answers, message and allowed sources are sent together.'
          : 'Files attached. Add a message or analyze the allowed files.'}
          {questions && <> <button type="button" className="simulate-text-button" onClick={() => {
            const card = history.current?.querySelector('.chat-questions');
            card?.scrollIntoView({ block: 'nearest' });
            card?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
          }}>Continue questions</button></>}
          {attached.some(item => !item.modelAllowed) && <> Reference-only files are excluded. <button type="button" className="simulate-text-button" onClick={onAttach}>Manage evidence</button></>}
        </p>}
      </>}
      {onChat && !attached.length && <p className="caption simulate-mode-hint">{mode === 'instant'
        ? 'Quick discussion and facts. Use Thinking to develop forecast assumptions.'
        : 'Analyze evidence and develop traceable forecast assumptions.'}</p>}
      {onChat && aiNote && <p className="caption simulate-ai-note" role="status">{aiNote}</p>}
      {chatError && <p className="simulate-retry" role="alert">{chatError}</p>}
      {chatNotice && <p className="caption" role="status">{chatNotice}</p>}
      {restartRequest && <p className="caption" role="status">Switching to Instant with the same submitted inputs…</p>}
      {canReply && <textarea ref={composer} aria-label="Message" rows={1} maxLength={onChat ? chatMessageLimit : 600} readOnly={sending}
        placeholder={opening ? 'Describe your decision…' : 'Reply to Cookin’…'} value={sending ? '' : answer}
        onChange={event => { setAnswer(event.target.value); setChatError(''); setFailedRequest(null); }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }} />}
      <div className="simulate-composer-actions">
        <div className="simulate-add" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
        }} onKeyDown={event => {
          if (event.key === 'Escape' && menuOpen) {
            setMenuOpen(false);
            addButton.current?.focus();
          }
        }}>
          <button type="button" className="simulate-icon-button simulate-add-button" ref={addButton}
            aria-label="Add context" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>+</button>
          {menuOpen && <div className="simulate-add-options">
            <button type="button" onClick={() => openSource(onAttach)}><strong>Attach evidence</strong><small>Choose workspace evidence or import an excerpt</small></button>
            <button type="button" onClick={() => openSource(onFollow)}><strong>Add sources</strong><small>Follow news, podcasts, YouTube or events</small></button>
          </div>}
        </div>
        {onChat && (attached.length > 0 || hasWatchSources) && !questions && !sending && <button type="button" className="button outline small" disabled={busy || !hasSources}
          onClick={() => void submitTogether(true)}>Analyze sources · Thinking</button>}
        {!onChat && ready && <button type="button" className="button outline small" disabled={busy || sending} onClick={onReview}>Review assumptions</button>}
        {canReply && <>
          {!ready && <span className="simulate-key-hint">Shift + Enter for a new line</span>}
          {sending ? <button type="button" className="button outline small" aria-label="Stop response" onClick={event => { event.preventDefault(); setRestartRequest(null); abort.current?.abort(); }}>Stop</button>
            : <button type="submit" className={hasRetry || combined ? 'button primary small' : 'button primary simulate-send'} aria-label={hasRetry ? 'Retry' : combined ? 'Send together' : 'Send'}
              disabled={(!canSend && !hasRetry) || busy}>{hasRetry ? 'Retry' : combined ? 'Send together' : '↑'}</button>}
        </>}
      </div>
    </form>
  </section>;
}

function ChatActivity({ mode, activity, startedAt, durationMs = 0 }: {
  mode: ChatMode; activity: ChatProgress[]; startedAt?: number; durationMs?: number;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  const current = startedAt ? activity.at(-1)?.message ?? 'Connecting to Cookin’' : 'Response ready';
  return <details className="simulate-activity" open={startedAt && mode === 'thinking' ? true : undefined}>
    <summary><span>{mode === 'thinking' ? 'Thinking' : 'Instant'} · <span aria-hidden="true">{startedAt ? seconds : Math.round(durationMs / 1000)}s</span></span>
      <span role={startedAt ? 'status' : undefined}>{current}</span></summary>
    <ol>{activity.map((step, index) => <li key={index}>
      <span>{step.message}</span>{step.items && step.items.length > 0 && <ul>{step.items.slice(0, 3).map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
        {step.items.length > 3 && <li>+{step.items.length - 3} more</li>}</ul>}
    </li>)}</ol>
  </details>;
}

function ChatReply({ text }: { text: string }) {
  const inline = (value: string) => value.split(/(\*\*[^*\n]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part);

  return <div className="simulate-prose">{text.split(/\n\s*\n/).map((block, index) => {
    const lines = block.split('\n');
    if (lines.every(line => /^\s*[-*]\s+/.test(line))) {
      return <ul key={index}>{lines.map((line, item) => <li key={item}>{inline(line.replace(/^\s*[-*]\s+/, ''))}</li>)}</ul>;
    }
    return <p key={index}>{inline(block)}</p>;
  })}</div>;
}
