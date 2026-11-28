'use client';

import { useRef, useState } from 'react';
import type { DecisionInput, Evidence } from '@/shared/decision-schema';
import { chatMessageLimit } from '@/shared/simulate-chat';
import { ArrowUp, Close, Paperclip, Plus, Sources, Stop } from '@/frontend/common/icons';
import { ModelDataUseNotice } from '@/frontend/evidence/data-use';
import type { ChatSession } from './use-chat-session';

/** The message box: attached-evidence chips, status lines, the + menu, Analyze, and Send / Stop / Retry. */
export function Composer({ session, input, chat, ready, busy, attached, hasWatchSources, aiNote, onPatch, onAttach, onFollow, onReview }: {
  session: ChatSession; input: DecisionInput;
  /** Model chat is available (false in the guided demo). */
  chat: boolean;
  ready: boolean; busy: boolean; attached: Evidence[]; hasWatchSources: boolean; aiNote?: string | null;
  onPatch: (patch: Partial<DecisionInput>) => void; onAttach: () => void; onFollow: () => void; onReview: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const { sending, questions, mode, refs } = session;

  function openSource(action: () => void) {
    setMenuOpen(false);
    addButton.current?.focus();
    action();
  }

  return <form className="composer" onSubmit={event => { event.preventDefault(); session.send(); }}>
    {attached.length > 0 && <div className="composer-chips" aria-label="Evidence attached to this decision">
      {attached.slice(0, 3).map(item => <span className="chip-group" key={item.id}>
        <button type="button" className="chip" onClick={onAttach} title={item.title}>
          <Paperclip size={12} />{item.title}{!item.modelAllowed && ' · AI can’t read'}
        </button>
        <button type="button" className="chip-remove" aria-label={'Remove ' + item.title} disabled={sending}
          onClick={() => onPatch({ evidenceIds: input.evidenceIds.filter(id => id !== item.id) })}><Close size={12} /></button>
      </span>)}
      {attached.length > 3 && <button type="button" className="chip" onClick={onAttach}>+{attached.length - 3} more</button>}
    </div>}
    {chat && attached.length > 0 && <>
      <ModelDataUseNotice />
      {!sending && <p className="caption">{questions ? 'Answers, message and readable files are sent together.'
        : 'Files attached. Add a message, or analyze the files the AI may read.'}
        {questions && <> <button type="button" className="text-button" onClick={() => {
          const card = refs.history.current?.querySelector('.chat-questions');
          card?.scrollIntoView({ block: 'nearest' });
          card?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
        }}>Continue questions</button></>}
        {attached.some(item => !item.modelAllowed) && <> Files the AI can’t read are left out. <button type="button" className="text-button" onClick={onAttach}>Manage evidence</button></>}
      </p>}
    </>}
    {chat && !attached.length && <p className="caption">{mode === 'instant'
      ? 'Quick discussion and facts. Use Thinking to develop forecast assumptions.'
      : 'Analyze evidence and develop traceable forecast assumptions.'}</p>}
    {chat && aiNote && <p className="caption" role="status">{aiNote}</p>}
    {session.chatError && <p className="chat-retry" role="alert">{session.chatError}</p>}
    {session.chatNotice && <p className="caption" role="status">{session.chatNotice}</p>}
    {session.restartRequest && <p className="caption" role="status">Switching to Instant with the same submitted inputs…</p>}
    {session.canReply && <textarea ref={refs.composer} aria-label="Message" rows={1} maxLength={chat ? chatMessageLimit : 600} readOnly={sending}
      placeholder={session.opening ? 'Describe your decision…' : 'Reply to Cookin’…'} value={sending ? '' : session.answer}
      onChange={event => session.editAnswer(event.target.value)}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }} />}
    <div className="composer-actions">
      <div className="add-menu" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
      }} onKeyDown={event => {
        if (event.key === 'Escape' && menuOpen) {
          setMenuOpen(false);
          addButton.current?.focus();
        }
      }}>
        <button type="button" className="icon-button" ref={addButton}
          aria-label="Add context" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}><Plus /></button>
        {menuOpen && <div className="add-menu-options">
          <button type="button" onClick={() => openSource(onAttach)}><Paperclip /><strong>Attach evidence</strong><small>Choose workspace evidence or import an excerpt</small></button>
          <button type="button" onClick={() => openSource(onFollow)}><Sources /><strong>Add sources</strong><small>Follow news, podcasts, YouTube or events</small></button>
        </div>}
      </div>
      {chat && (attached.length > 0 || hasWatchSources) && !questions && !sending && <button type="button" className="button outline small" disabled={busy || !session.hasSources}
        onClick={() => void session.submitTogether(true)}>Analyze sources · Thinking</button>}
      {!chat && ready && <button type="button" className="button outline small" disabled={busy || sending} onClick={onReview}>Review assumptions</button>}
      {session.canReply && <>
        {!ready && <span className="key-hint">Shift + Enter for a new line</span>}
        {sending ? <button type="button" className="button outline small" aria-label="Stop response" onClick={event => { event.preventDefault(); session.stop(); }}><Stop size={14} />Stop</button>
          : <button type="submit" className={session.hasRetry || session.combined ? 'button primary small' : 'button primary send-button'}
            aria-label={session.hasRetry ? 'Retry' : session.combined ? 'Send together' : 'Send'}
            disabled={(!session.canSend && !session.hasRetry) || busy}>{session.hasRetry ? 'Retry' : session.combined ? 'Send together' : <ArrowUp />}</button>}
      </>}
    </div>
  </form>;
}
