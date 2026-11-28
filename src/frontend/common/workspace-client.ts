'use client';

import { useRef, useState } from 'react';

export async function requestJSON<T>(url: string, input: unknown): Promise<T> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), cache: 'no-store' });
  const output = await response.json() as T & { message?: string };
  if (!response.ok) throw new Error(output.message ?? 'Could not complete the request.');
  return output;
}

export const workspaceRequest = <T,>(workspace: string, data: unknown) =>
  requestJSON<T>('/api/workspaces/' + workspace, data);

export function useTask() {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function task(run: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await run(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The action did not finish.'); }
    finally { locked.current = false; setBusy(false); }
  }
  return { busy, error, notice, task, setNotice };
}
