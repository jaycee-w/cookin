import { runDueJobs } from '../../src/backend/jobs/run-due-jobs';

/** Legacy Netlify schedule; Railway runs the same work with `npm run jobs:run`. */
export default async function schedule() {
  return Response.json(await runDueJobs());
}
