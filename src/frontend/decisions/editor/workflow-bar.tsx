'use client';

import type { simulationStage } from '@/shared/simulation-flow';

type Stage = ReturnType<typeof simulationStage>;
const steps = ['Draft', 'Preview', 'Saved'] as const;

/** Where each stage sits on Draft → Preview → Saved, and what to tell the person. */
const stageCopy: Record<Stage, { step: number; title: string; detail: string }> = {
  collecting: { step: 0, title: 'Not ready to preview', detail: 'Keep chatting, or review what is still missing.' },
  analyzing: { step: 0, title: 'Analyzing your inputs', detail: 'Your details and selected sources are being read together. Progress is shown in chat.' },
  preparing: { step: 0, title: 'Preparing the simulation', detail: 'Calculating an unsaved preview from the checked assumptions.' },
  ready: { step: 0, title: 'Ready to preview', detail: 'This working version is not saved yet.' },
  previewing: { step: 1, title: 'Preview · Not saved', detail: 'Keep chatting or edit assumptions, then save this version.' },
  saved: { step: 2, title: 'Saved', detail: 'Export this version, or continue in chat to explore a new one.' },
};

export type WorkflowAction = { label: string; onClick: () => void; quiet?: boolean };

/** Draft → Preview → Saved, a one-line status and the single next action. */
export function WorkflowBar({ stage, started, reviewing, action, busy }: {
  stage: Stage;
  /** The draft has a question; before that the bar invites the person to start. */
  started: boolean;
  /** Suggested assumptions from a background estimate are loaded and need review. */
  reviewing: boolean;
  action?: WorkflowAction; busy: boolean;
}) {
  const copy = reviewing ? { step: 0, title: 'Review suggested assumptions', detail: 'Check the background estimate before confirming this version.' }
    : !started && stage === 'collecting' ? { step: 0, title: 'Describe your decision', detail: 'Start in chat, and add any sources that matter.' }
    : stageCopy[stage];
  return <section className="workflow-bar" aria-label="Simulation workflow">
    <ol className="workflow-steps">{steps.map((label, index) => <li key={label}
      aria-current={index === copy.step ? 'step' : undefined} data-state={index < copy.step ? 'done' : undefined}>
      <i aria-hidden="true" />{label}
    </li>)}</ol>
    <div className="workflow-status"><p role="status">{copy.title}</p><p className="caption">{copy.detail}</p></div>
    <div className="actions">
      {action && <button type="button" className={'button small ' + (action.quiet ? 'outline' : 'primary')} disabled={busy} onClick={action.onClick}>{action.label}</button>}
    </div>
  </section>;
}
