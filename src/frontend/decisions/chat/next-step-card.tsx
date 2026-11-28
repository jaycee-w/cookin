'use client';

import type { ChatSession } from './use-chat-session';

/** Under the latest reply: what the checked draft still needs, and the one or two actions that move it forward. */
export function NextStepCard({ session, ready, busy, onPreview, onReview, onAttach }: {
  session: ChatSession; ready: boolean; busy: boolean;
  onPreview: () => void; onReview: () => void; onAttach: () => void;
}) {
  const { develop, gaps } = session;
  return <section className="next-step-card" aria-label="Next simulation step">
    <strong>{ready ? 'Ready to preview' : develop ? 'Forecast needs analysis' : 'Not ready to preview'}</strong>
    <p className="caption">{ready ? 'Your inputs passed the checks. Preview the simulation, or review the assumptions first.'
      : develop ? 'Some option effects, uncertainty or supporting information are still missing. Thinking can develop or check them from your data.'
      : 'Still needed: ' + gaps.filter(gap => gap.kind === 'input').map(gap => gap.message).slice(0, 3).join('; ') + '. Answer in chat or add a source.'}</p>
    <div className="actions">
      {ready && <button type="button" className="button primary small" disabled={busy} onClick={onPreview}>Preview simulation</button>}
      {!ready && develop && <button type="button" className="button primary small" disabled={busy} onClick={() => void session.submitTogether(true)}>Develop forecast · Thinking</button>}
      <button type="button" className="button outline small" disabled={busy} onClick={onReview}>Review assumptions</button>
      {!ready && !develop && <button type="button" className="button outline small" disabled={busy} onClick={onAttach}>Add company data</button>}
    </div>
  </section>;
}
