'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { ChatMode } from '@/shared/simulate-chat';
import type { ChatProgress } from '@/shared/chat-stream';
import { sampleDecision } from '@/shared/packaging-sample';
import { ArrowUpRight, CookinMark } from '@/frontend/common/icons';
import { plainCopy } from '@/frontend/common/result-copy';
import { ChatQuestionsCard } from '../chat-questions';
import type { ChatSession } from './use-chat-session';

/** The scrolling conversation: welcome, turns, the live reply, the question card and the next-step card. */
export function MessageList({ session, guided, showExample, busy, onAttach, onFollow, nextStep }: {
  session: ChatSession;
  /** The demo's guided flow (no model chat). */
  guided: boolean;
  showExample: boolean; busy: boolean; onAttach: () => void; onFollow: () => void;
  nextStep: ReactNode;
}) {
  const { turns, sending, questions, refs } = session;
  return <div className="chat-history" ref={refs.history} role="log" tabIndex={0} aria-label="Conversation history"
    onScroll={event => session.trackScroll(event.currentTarget)}>
    {session.opening && !sending ? <div className="chat-welcome">
      <p className="chat-welcome-title">What are you deciding?</p>
      <p>Describe a product decision in your own words. Cookin’ will help you define what to compare and how to measure it.</p>
      {showExample && <button type="button" className="chat-example" onClick={() => session.fillExample(sampleDecision.question)}>
        <small>Try the sample</small><strong>{sampleDecision.question}</strong><ArrowUpRight />
      </button>}
    </div> : <div className="chat-messages">
      {turns.map((turn, index) => <div className="chat-turn" key={index}>
        {index === 0 && turn.prompt && <p className="chat-prompt">{turn.prompt}</p>}
        <p className="chat-user"><span className="sr-only">You said </span>{turn.user}</p>
        {!!turn.sources?.length && <p className="caption chat-turn-sources">Sent together · {turn.sources.map(source => source.title).join(' · ')}</p>}
        {turn.assistant && <Assistant>
          {turn.mode && <ChatActivity mode={turn.mode} activity={turn.activity ?? []} durationMs={turn.durationMs} />}
          <ChatReply text={turn.assistant} />
          {turn.citations && turn.citations.length > 0 && <p className="caption">Sources · {turn.citations.map(source => source.title).join(' · ')}</p>}
        </Assistant>}
        {turn.accepted === false && <p className="chat-retry">Try the requested format or open the draft to edit the value.</p>}
        {turns[index + 1]?.prompt && <p className="chat-prompt">{turns[index + 1].prompt}</p>}
      </div>)}
      {sending && <div className="chat-turn">
        <p className="chat-user"><span className="sr-only">You said </span>{session.pendingUser}</p>
        <Assistant>
          <ChatActivity mode={session.mode} activity={session.activity} startedAt={session.startedAt} />
          {session.partialReply && <div aria-live="off"><p className="caption">Draft reply · checking before updating your decision</p><ChatReply text={session.partialReply} /></div>}
        </Assistant>
      </div>}
      <div hidden={sending}>{questions && <ChatQuestionsCard key={session.questionsKey} questions={questions} answers={session.questionAnswers}
        onAnswer={session.answerQuestion} disabled={busy || sending} canSubmit={session.canSend}
        submitLabel={session.hasSources ? 'Send answers & sources' : questions.kind === 'clarification' ? 'Confirm interpretation' : 'Send details'}
        onSubmit={() => session.submitTogether()} onDismiss={session.dismissQuestions} onAttach={onAttach} onFollow={onFollow} />}</div>
      {guided && <Assistant>
        <p className="chat-prompt">{session.step?.prompt ?? 'Your draft is ready for review. Check the assumptions and supporting evidence before running the forecast.'}</p>
      </Assistant>}
      {nextStep}
    </div>}
  </div>;
}

function Assistant({ children }: { children: ReactNode }) {
  return <div className="chat-assistant">
    <span className="chat-avatar" aria-hidden="true"><CookinMark size={14} /></span>
    <div><strong>Cookin’</strong>{children}</div>
  </div>;
}

/** "Thinking · 12s" with the latest progress line; the full list expands. */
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
  return <details className="chat-activity" data-live={startedAt ? 'true' : undefined} open={startedAt && mode === 'thinking' ? true : undefined}>
    <summary><span>{mode === 'thinking' ? 'Thinking' : 'Instant'} · <span aria-hidden="true">{startedAt ? seconds : Math.round(durationMs / 1000)}s</span></span>
      <span role={startedAt ? 'status' : undefined}>{current}</span></summary>
    <ol>{activity.map((step, index) => <li key={index}>
      <span>{step.message}</span>{step.items && step.items.length > 0 && <ul>{step.items.slice(0, 3).map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
        {step.items.length > 3 && <li>+{step.items.length - 3} more</li>}</ul>}
    </li>)}</ol>
  </details>;
}

/** Paragraphs, bullet lists and **bold** from the model's plain-text reply. */
function ChatReply({ text }: { text: string }) {
  const inline = (value: string) => plainCopy(value).split(/(\*\*[^*\n]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part);

  return <div className="chat-prose">{text.split(/\n\s*\n/).map((block, index) => {
    const lines = block.split('\n');
    if (lines.every(line => /^\s*[-*]\s+/.test(line))) {
      return <ul key={index}>{lines.map((line, item) => <li key={item}>{inline(line.replace(/^\s*[-*]\s+/, ''))}</li>)}</ul>;
    }
    return <p key={index}>{inline(block)}</p>;
  })}</div>;
}
