import { processJob, verifyJob } from '../../src/backend/infrastructure/signed-jobs';

export const config = { background: true };

export default async function run(request: Request) {
  if (request.method !== 'POST') return;
  const job = await verifyJob(request);
  if (job) await processJob(job);
}
