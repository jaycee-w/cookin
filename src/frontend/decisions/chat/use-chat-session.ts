'use client';

import { useEffect, useRef, useState } from 'react';
import { nextDecisionStep } from '@/shared/simulate-conversation';
import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import { boundedChatHistory, chatHistoryLimit, type ChatMode, type ChatTurnResponse } from '@/shared/simulate-chat';
import type { ChatProgress, ChatStreamEvent } from '@/shared/chat-stream';
import { currentChatQuestions } from '@/shared/chat-questions';
import { canDevelopForecast, simulationGaps } from '@/shared/simulation-flow';
import { ChatRequestError, chatSubmissionMessage, chatTurnsForEvidence } from '../simulate-chat-client';

export type Turn = {
  user: string; contextKey?: string; assistant?: string; questions?: ChatTurnResponse['questions'];
  citations?: ChatTurnResponse['citations']; prompt?: string; accepted?: boolean;
  mode?: ChatMode; durationMs?: number; activity?: ChatProgress[]; sources?: { id: string; title: string }[];
};
export type ChatMessage = { role: 'user' | 'assistant'; text: string };
export type ChatRequestContext = {
  sourceRequestShown: boolean; mode: ChatMode; signal: AbortSignal; onEvent: (event: ChatStreamEvent) => void;
  /** New for every intentional send, including Retry and a mode switch, so the server never treats it as a duplicate. */
  clientRequestId: string;
};
/** A message placed in the composer for the user to read and send, such as "Review impact". */
export type ChatPrefill = { key: string; text: string; mode: ChatMode };
export type ChatHandler = (message: string, history: ChatMessage[], context: ChatRequestContext) =>
  Promise<Pick<ChatTurnResponse, 'reply' | 'citations' | 'questions' | 'mode' | 'evidence'>>;
type Request = { message: string; fromComposer: boolean };

/** User-facing copy for a failed turn; adds the local reset time when the server gives one. */
function chatErrorMessage(error: unknown) {
  if (!(error instanceof Error)) return 'Cookin’ could not send this message.';
  if (error instanceof ChatRequestError && error.retry === 'retry_after' && error.retryAt) {
    const at = new Date(error.retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return error.message + ' Try again after ' + at + '.';
  }
  return error.message;
}

/**
 * The state of one Simulate conversation: turns, the streaming reply, the
 * question card, retry and stop, the Instant/Thinking switch and prefill.
 * Without `onChat` (the demo) it walks the guided `nextDecisionStep` instead.
 */
export function useChatSession({ input, onPatch, attached, hasWatchSources, busy, ready, contextKey, onChat, prefill }: {
  input: DecisionInput; onPatch: (patch: Partial<DecisionInput>) => void; attached: Evidence[]; hasWatchSources: boolean;
  busy: boolean; ready: boolean; contextKey: string; onChat?: ChatHandler; prefill?: ChatPrefill;
}) {
  const [answer, setAnswer] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [dismissedQuestions, setDismissedQuestions] = useState(-1);
  const [chatError, setChatError] = useState('');
  const [failedRequest, setFailedRequest] = useState<Request | null>(null);
  const [restartRequest, setRestartRequest] = useState<Request | null>(null);
  const [questionDraft, setQuestionDraft] = useState<{ key: string; values: Record<string, string> }>({ key: '', values: {} });
  const [sending, setSending] = useState(false);
  const [mode, setMode] = useState<ChatMode>('instant');
  const [pendingUser, setPendingUser] = useState('');
  const [partialReply, setPartialReply] = useState('');
  const [activity, setActivity] = useState<ChatProgress[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  const [chatNotice, setChatNotice] = useState('');
  const abort = useRef<AbortController | null>(null);
  const activeRequest = useRef<Request | null>(null);
  const sendingRef = useRef(false);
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

  // Keep the newest output in view unless the reader scrolled up; a new question card scrolls to its top.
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
      const priorMessages: ChatMessage[] = boundedChatHistory(chatTurnsForEvidence(turns, attached).slice(-chatHistoryLimit / 2).flatMap(turn => turn.assistant
        ? [{ role: 'user' as const, text: turn.user.slice(0, 2000) }, { role: 'assistant' as const, text: (turn.assistant +
            (turn.questions ? '\nQuestions shown: ' + turn.questions.fields.map(field => field.label +
              (field.choices?.length ? ' Choices: ' + field.choices.map(choice => choice.label + ' — ' + choice.description).join('; ') : '')).join(' | ') : '')).slice(0, 2000) }]
        : []));
      const result = await onChat(reply, priorMessages, { mode: requestMode, signal: controller.signal, clientRequestId: crypto.randomUUID(),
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

  /** Composer submit: resend a failed message, or send the composer together with any answers and sources. */
  function send() {
    if (chatError && failedRequest) void submitMessage(failedRequest.message, failedRequest.fromComposer);
    else void submitTogether();
  }

  /** Instant/Thinking. Switching to Instant mid-reply stops it and restarts with the same submitted inputs. */
  function changeMode(next: ChatMode) {
    if (sending && next === 'instant' && activeRequest.current) {
      setRestartRequest(activeRequest.current);
      abort.current?.abort();
    } else if (!sending) setMode(next);
  }

  function stop() {
    setRestartRequest(null);
    abort.current?.abort();
  }

  function editAnswer(value: string) {
    setAnswer(value);
    setChatError('');
    setFailedRequest(null);
  }

  function answerQuestion(field: string, value: string) {
    setQuestionDraft(previous => ({ key: questionsKey, values: { ...(previous.key === questionsKey ? previous.values : {}), [field]: value } }));
    setChatError('');
    setFailedRequest(null);
  }

  function fillExample(text: string) {
    setAnswer(text);
    composer.current?.focus();
  }

  function trackScroll(view: HTMLElement) {
    followOutput.current = view.scrollHeight - view.scrollTop - view.clientHeight < 80;
  }

  return {
    refs: { history, composer },
    answer, turns, step, canReply, opening, questions, questionsKey, questionAnswers, hasSources, canSend, hasRetry, combined,
    gaps, develop, sending, mode, pendingUser, partialReply, activity, startedAt, chatError, chatNotice, restartRequest,
    send, submitTogether, changeMode, stop, editAnswer, answerQuestion, fillExample, trackScroll,
    dismissQuestions: () => setDismissedQuestions(turns.length),
  };
}

export type ChatSession = ReturnType<typeof useChatSession>;
