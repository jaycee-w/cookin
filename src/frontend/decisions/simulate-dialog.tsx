'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

export function SimulateDialog({ title, onDismiss, busy, children }: {
  title: string; onDismiss: () => void; busy?: boolean; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="simulate-dialog" aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    if (!busy) onDismiss();
  }}>
    <header>
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="simulate-icon-button" disabled={busy} onClick={onDismiss} aria-label={'Close ' + title.toLowerCase()}>×</button>
    </header>
    <div className="simulate-dialog-body">{children}</div>
  </dialog>;
}
