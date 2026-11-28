'use client';

import { requestJSON, useTask } from '@/frontend/common/workspace-client';

/** Starts an anonymous 24-hour sample workspace and opens it (or a new decision in it). */
export function useDemoLaunch() {
  const { task, busy, error } = useTask();
  function launch(newDecision = false) {
    void task(async () => {
      const { destination } = await requestJSON<{ destination: string }>('/api/demo/session', {});
      const path = newDecision ? new URL('new', new URL(destination, window.location.origin)).pathname : destination;
      window.location.assign(path);
    });
  }
  return { launch, busy, error };
}
