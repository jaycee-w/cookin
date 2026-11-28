'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AiStatus } from '@/backend/models/model-access';

/** Loads `/api/workspaces/:id/ai-status`; call `refresh()` after each AI turn. */
export function useAiStatus(workspaceId: string, enabled: boolean) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/workspaces/' + workspaceId + '/ai-status', { cache: 'no-store' });
      if (response.ok) setStatus(await response.json());
    } catch {
      // The status line is informational; a failed check leaves the previous value.
    }
  }, [workspaceId]);
  useEffect(() => { if (enabled) void refresh(); }, [enabled, refresh]);
  return { status, refresh };
}

const resetTime = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'tomorrow';

/** One plain-language sentence describing who provides AI and what is left today. */
export function aiStatusLine(status: AiStatus | null): string | null {
  if (!status) return null;
  if (status.source === 'cookin') {
    return status.available
      ? `AI provided by Cookin · ${status.remaining} of ${status.limit} replies left today`
      : `You’ve reached today’s AI allowance. It resets at ${resetTime(status.resetsAt)}.`;
  }
  if (status.source === 'workspace') return 'AI uses this workspace’s own model key.';
  if (status.reason === 'own_key_missing') return 'This workspace uses its own model key. Add one in Settings to use AI.';
  if (status.reason === 'unconfigured') return 'Cookin AI is temporarily unavailable. You can continue with manual assumptions.';
  return 'AI access is not enabled for this workspace yet. You can continue with manual assumptions.';
}
