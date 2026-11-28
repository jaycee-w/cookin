import { AsyncWorkloadsClient } from '@netlify/async-workloads';
import { processJob, signedJob, type Job } from './signed-jobs';

export async function dispatch(type: Job['type'], id: string, workspace?: string) {
  const job = { type, id, workspace };
  if (process.env.COOKIN_LOCAL_DEV === '1') return processJob(job);
  if (process.env.AWL_API_KEY) {
    const client = new AsyncWorkloadsClient();
    const result = await client.send('cookin:' + type, { data: { id, workspace } });
    if (result.sendStatus !== 'succeeded') throw new Error('The background queue is unavailable.');
    return;
  }
  const origin = process.env.COOKIN_JOB_ORIGIN;
  if (!origin) throw new Error('Configure a background worker origin or install Netlify Async Workloads.');
  const response = await fetch(new URL('/.netlify/functions/decision-background', origin), {
    ...signedJob(job), method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (response.status !== 202) throw new Error('The background queue is unavailable.');
}
