import { dueWatches } from '../../src/backend/evidence/source-watches';
import { dispatch } from '../../src/backend/infrastructure/job-dispatch';
import { rows } from '../../src/backend/infrastructure/postgres';
import { deleteExpiredDemos } from '../../src/backend/workspaces/demo-sessions';

export default async function schedule() {
  await deleteExpiredDemos();
  await rows("UPDATE runs SET status='failed',error='The assessment timed out. Retry or enter assumptions manually.',updated_at=now() WHERE status IN ('queued','estimating') AND updated_at<now()-interval '10 minutes'");
  const due = await dueWatches();
  await Promise.all(due.map(watch => dispatch('watch', watch.id)));
  return Response.json({ queued: due.length });
}
