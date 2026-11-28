'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Close } from '@/frontend/common/icons';

/** A modal dialog that opens on mount. Escape and the close button dismiss it unless it is busy. */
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

  return <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    if (!busy) onDismiss();
  }}>
    <header>
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="icon-button" disabled={busy} onClick={onDismiss} aria-label={'Close ' + title.toLowerCase()}><Close /></button>
    </header>
    <div className="dialog-body">{children}</div>
  </dialog>;
}
