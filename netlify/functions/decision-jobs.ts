import { asyncWorkloadFn, type AsyncWorkloadConfig } from '@netlify/async-workloads';
import { processJob } from '../../src/backend/infrastructure/signed-jobs';

export default asyncWorkloadFn(async ({ eventName, eventData }) => {
  if (typeof eventData?.id !== 'string') return;
  if (eventName === 'cookin:estimate') await processJob({ type: 'estimate', id: eventData.id });
  if (eventName === 'cookin:watch') await processJob({ type: 'watch', id: eventData.id, workspace: eventData.workspace });
});

export const asyncWorkloadConfig: AsyncWorkloadConfig = { events: ['cookin:estimate', 'cookin:watch'] };
