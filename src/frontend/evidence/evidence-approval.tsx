'use client';

import { useRouter } from 'next/navigation';
import { workspaceRequest, useTask } from '@/frontend/common/workspace-client';

export function SourceApproval({ workspace, id, allowed }: { workspace: string; id: string; allowed: boolean }) {
  const router = useRouter();
  const { task, busy, error } = useTask();
  return <div>
    <button className="plain" disabled={busy} onClick={() => void task(async () => {
      await workspaceRequest(workspace, { action: 'evidence-approval', id, allowed: !allowed });
      router.refresh();
    })}>{allowed ? 'Withdraw model approval' : 'Approve this excerpt for the workspace model'}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
