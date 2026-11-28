import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { estimateRun } from '../decisions/decision-records';
import { refreshWatch } from '../sources/source-refresh';

const jobSchema = z.object({
  type: z.enum(['estimate', 'watch']),
  id: z.uuid(),
  workspace: z.uuid().optional(),
});
export type Job = z.infer<typeof jobSchema>;

function signature(body: string, timestamp: string) {
  const key = process.env.COOKIN_ENCRYPTION_KEY;
  if (!key || key.length < 32) throw new Error('Configure the Cookin’ server secret before starting jobs.');
  return createHmac('sha256', key).update('cookin-jobs\n' + timestamp + '\n' + body).digest('hex');
}

export function signedJob(job: Job) {
  const body = JSON.stringify(job);
  const timestamp = String(Date.now());
  return {
    body, headers: {
      'Content-Type': 'application/json',
      'X-Cookin-Job-Timestamp': timestamp,
      'X-Cookin-Job-Signature': signature(body, timestamp),
    },
  };
}

export async function verifyJob(request: Request) {
  const time = request.headers.get('x-cookin-job-timestamp') ?? '';
  const mac = request.headers.get('x-cookin-job-signature') ?? '';
  if (!/^\d{13}$/.test(time) || Math.abs(Date.now() - Number(time)) >= 120000 || !/^[0-9a-f]{64}$/.test(mac)) return null;
  const body = await request.text();
  if (body.length > 600 || !timingSafeEqual(Buffer.from(mac), Buffer.from(signature(body, time)))) return null;
  try { return jobSchema.parse(JSON.parse(body)); }
  catch { return null; }
}

export async function processJob(job: Job) {
  if (job.type === 'estimate') return estimateRun(job.id);
  return refreshWatch(job.id, { workspace: job.workspace });
}
