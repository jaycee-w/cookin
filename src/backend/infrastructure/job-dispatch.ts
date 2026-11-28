import { after } from 'next/server';
import { AsyncWorkloadsClient } from '@netlify/async-workloads';
import { processJob, signedJob, type Job } from './signed-jobs';

/**
 * Runs a background job. With a Netlify worker configured (Async Workloads or a
 * signed background function) the job is queued there. Otherwise it runs in
 * this process: a source refresh inline (bounded by fetch timeouts), and a
 * legacy estimate after the response is sent. Scheduled sweeps fail any
 * estimate that never finishes.
 *
 * Returns whether the job already finished when this call returns.
 */
export async function dispatch(type: Job['type'], id: string, workspace?: string): Promise<{ immediate: boolean }> {
  const job = { type, id, workspace };
  if (process.env.AWL_API_KEY) {
    const client = new AsyncWorkloadsClient();
    const result = await client.send('cookin:' + type, { data: { id, workspace } });
    if (result.sendStatus !== 'succeeded') throw new Error('The background queue is unavailable.');
    return { immediate: false };
  }
  const origin = process.env.COOKIN_JOB_ORIGIN;
  if (origin) {
    const response = await fetch(new URL('/.netlify/functions/decision-background', origin), {
      ...signedJob(job), method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    if (response.status !== 202) throw new Error('The background queue is unavailable.');
    return { immediate: false };
  }
  if (type === 'watch') {
    await processJob(job);
    return { immediate: true };
  }
  after(() => processJob(job));
  return { immediate: false };
}
