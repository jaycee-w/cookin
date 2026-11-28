'use client';

import { useId } from 'react';
import type { ChatQuestions } from '@/shared/chat-questions';

export function ChatQuestionsCard({ questions, answers, onAnswer, disabled, canSubmit, submitLabel, onSubmit, onDismiss, onAttach, onFollow }: {
  questions: ChatQuestions; answers: Record<string, string>; onAnswer: (field: string, value: string) => void;
  disabled: boolean; canSubmit: boolean; submitLabel: string; onSubmit: () => Promise<void>; onDismiss: () => void;
  onAttach: () => void; onFollow: () => void;
}) {
  const id = useId();

  return <form className="chat-questions stack" aria-label="Key forecast details" onSubmit={event => {
    event.preventDefault();
    if (!canSubmit || disabled) return;
    void onSubmit();
  }}>
    <div className="simulate-context-row"><h3>{questions.title}</h3>
      <button className="simulate-text-button" type="button" disabled={disabled} onClick={onDismiss}>Keep chatting</button>
    </div>
    <p className="caption">{questions.description}</p>
    {questions.kind !== 'clarification' && <div className="actions">
      <button type="button" className="button outline small" disabled={disabled} onClick={onAttach}>Upload or choose evidence</button>
      <button type="button" className="button outline small" disabled={disabled} onClick={onFollow}>Connect a source</button>
    </div>}
    <div className="chat-question-fields">
      {questions.fields.map(field => field.choices?.length ? <fieldset key={field.id} disabled={disabled}>
        <legend>{field.label}</legend>
        {field.hint && <small>{field.hint}</small>}
        {field.choices.map(choice => <label className="chat-question-choice" key={choice.value}>
          <input type="radio" name={id + field.id} value={choice.value} checked={answers[field.id] === choice.value}
            onChange={() => onAnswer(field.id, choice.value)} />
          <span><strong>{choice.label}</strong><small>{choice.description}</small></span>
        </label>)}
      </fieldset> : <div key={field.id} className={field.action ? 'chat-data-request' : undefined}><label>
        {field.label}
        {field.hint && <small id={id + field.id}>{field.hint}</small>}
        {field.multiline ? <textarea
          rows={2} maxLength={900} placeholder={field.placeholder} aria-describedby={field.hint ? id + field.id : undefined}
          value={answers[field.id] ?? ''} disabled={disabled}
          onChange={event => onAnswer(field.id, event.target.value)} /> : <input
          type="text" maxLength={900} placeholder={field.placeholder} aria-describedby={field.hint ? id + field.id : undefined}
          value={answers[field.id] ?? ''} disabled={disabled}
          onChange={event => onAnswer(field.id, event.target.value)} />}
      </label>
        {field.action && questions.kind === 'clarification' && <button type="button" className="button outline small" disabled={disabled}
          onClick={field.action === 'attach_evidence' ? onAttach : onFollow}>
          {field.action === 'attach_evidence' ? 'Upload or choose evidence' : 'Connect a source'}
        </button>}
      </div>)}
    </div>
    <div><button className="button primary small" type="submit" disabled={disabled || !canSubmit}>
      {submitLabel}
    </button></div>
  </form>;
}
