'use client';

import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';
import { AI_PERMISSION } from '@/frontend/common/result-copy';

/** The per-item AI permission ("Allow AI to read") as a checkbox, saved immediately. */
export function SourceApproval({ workspace, id, allowed }: { workspace: string; id: string; allowed: boolean }) {
  const router = useRouter();
  const { task, busy, error } = useTask();
  return <div>
    <label className="checkbox"><input type="checkbox" checked={allowed} disabled={busy} onChange={() => void task(async () => {
      await workspaceRequest(workspace, { action: 'evidence-approval', id, allowed: !allowed });
      router.refresh();
    })} />{AI_PERMISSION}</label>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
