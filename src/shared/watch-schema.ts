import { z } from 'zod';

export const watchDraft = z.object({
  title: z.string().trim().min(1).max(120),
  kind: z.enum(['feed', 'publisher', 'bluesky', 'youtube', 'json', 'postgres']),
  locator: z.string().trim().max(600),
  topics: z.array(z.string().trim().min(1).max(50)).max(10),
  cadence: z.enum(['daily', 'weekly']),
  active: z.boolean().default(true),
  connectionId: z.uuid().nullable(),
});

export const watchInput = watchDraft.extend({ decisionIds: z.array(z.uuid()).max(20) });

export const pendingWatch = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), watchId: z.uuid() }),
  z.object({ kind: z.literal('new'), input: watchDraft }),
]);

export type WatchDraft = z.infer<typeof watchDraft>;
export type PendingWatch = z.infer<typeof pendingWatch>;

export const MAX_PENDING_WATCHES = 12;
