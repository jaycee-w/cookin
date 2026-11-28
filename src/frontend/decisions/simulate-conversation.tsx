'use client';

import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import type { ChatMode } from '@/shared/simulate-chat';
import { Composer } from './chat/composer';
import { MessageList } from './chat/message-list';
import { NextStepCard } from './chat/next-step-card';
import { useChatSession, type ChatHandler, type ChatPrefill } from './chat/use-chat-session';

export type { ChatMessage, ChatPrefill, ChatRequestContext } from './chat/use-chat-session';

const modes: { value: ChatMode; label: string; hint: string }[] = [
  { value: 'instant', label: 'Instant', hint: 'Shorter, faster replies for quick discussions' },
  { value: 'thinking', label: 'Thinking', hint: 'More time to analyze evidence and calculations' },
];

/** The Simulate chat panel: header with the response mode, the conversation and the composer. */
export function SimulateConversation({ input, demo, onPatch, attached, hasWatchSources = false, onAttach, onFollow, onReview, onPreview, onDraft, busy, ready, contextKey, onChat, aiNote, prefill }: {
  /** One-line AI availability/allowance note shown under the composer. */
  aiNote?: string | null;
  prefill?: ChatPrefill;
  input: DecisionInput; demo: boolean; onPatch: (patch: Partial<DecisionInput>) => void;
  attached: Evidence[]; hasWatchSources?: boolean; onAttach: () => void; onFollow: () => void;
  onReview: () => void; onPreview: () => void; onDraft: () => void; busy: boolean; ready: boolean; contextKey: string;
  onChat?: ChatHandler;
}) {
  const session = useChatSession({ input, onPatch, attached, hasWatchSources, busy, ready, contextKey, onChat, prefill });
  const { sending, mode, restartRequest } = session;
  const modeLocked = busy || Boolean(restartRequest);

  return <section className="chat" aria-label="Simulate conversation">
    <header className="chat-header">
      <h2>Simulate</h2>
      <div className="chat-controls">
        {onChat && <div className="segmented" role="group" aria-label="Response mode">
          {modes.map(option => {
            const current = (restartRequest ? 'instant' : mode) === option.value;
            // Mid-reply, only Thinking → Instant is allowed (it restarts the turn); the current mode stays legible.
            const blocked = modeLocked || (sending && (mode === 'instant' || option.value === 'thinking'));
            return <button key={option.value} type="button" aria-pressed={current} disabled={blocked && !current}
              title={sending && option.value === 'instant' ? 'Switching to Instant stops this response and restarts it with the same submitted inputs.' : option.hint}
              onClick={() => { if (!current) session.changeMode(option.value); }}>{option.label}</button>;
          })}
        </div>}
        <a className="button outline small rail-jump" href="#decision-context">Context</a>
        <button className="button outline small" type="button" onClick={onDraft}>Open draft</button>
      </div>
    </header>
    <MessageList session={session} guided={!onChat} showExample={demo || Boolean(onChat)} busy={busy} onAttach={onAttach} onFollow={onFollow}
      nextStep={onChat && input.question.trim() && !sending
        ? <NextStepCard session={session} ready={ready} busy={busy} onPreview={onPreview} onReview={onReview} onAttach={onAttach} /> : null} />
    <Composer session={session} input={input} chat={Boolean(onChat)} ready={ready} busy={busy} attached={attached} hasWatchSources={hasWatchSources}
      aiNote={aiNote} onPatch={onPatch} onAttach={onAttach} onFollow={onFollow} onReview={onReview} />
  </section>;
}
