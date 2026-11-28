import { z } from 'zod';

/** Adapter used to read a source. `youtube` without a connection reads the public channel RSS feed. */
export const sourceKinds = ['feed', 'publisher', 'bluesky', 'youtube', 'json', 'postgres'] as const;
/** What the source is, for people: drives icons, labels and podcast transcript handling. */
export const sourceFormats = ['news', 'podcast', 'video', 'event', 'social', 'data'] as const;
export type SourceKind = typeof sourceKinds[number];
export type SourceFormat = typeof sourceFormats[number];

export const watchDraft = z.object({
  title: z.string().trim().min(1).max(120),
  kind: z.enum(sourceKinds),
  format: z.enum(sourceFormats).optional(),
  locator: z.string().trim().max(600),
  topics: z.array(z.string().trim().min(1).max(50)).max(10),
  cadence: z.enum(['daily', 'weekly']),
  active: z.boolean().default(true),
  connectionId: z.uuid().nullable(),
  /** "Let Cookin AI read updates from this source": new items arrive with model analysis allowed. */
  analysisAllowed: z.boolean().default(false),
});

export const watchInput = watchDraft.extend({
  decisionIds: z.array(z.uuid()).max(20),
  setIds: z.array(z.uuid()).max(20).default([]),
});

/** A follow staged in the browser before a decision is saved; `save-preview` applies it. */
export const pendingWatch = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), watchId: z.uuid() }),
  z.object({ kind: z.literal('new'), input: watchDraft }),
  z.object({ kind: z.literal('set'), setId: z.uuid() }),
]);

export const sourceSetInput = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['collection', 'event']),
  description: z.string().trim().max(600).default(''),
  startsOn: z.iso.date().nullable().default(null),
  endsOn: z.iso.date().nullable().default(null),
  watchIds: z.array(z.uuid()).max(40),
  decisionIds: z.array(z.uuid()).max(20),
}).refine(set => !set.startsOn || !set.endsOn || set.startsOn <= set.endsOn, { message: 'End the event on or after its start date.' });

export const companyContextInput = z.object({
  companyBrief: z.string().trim().max(2000),
  instructions: z.string().trim().max(2000),
});

export type WatchDraft = z.infer<typeof watchDraft>;
export type WatchInput = z.infer<typeof watchInput>;
export type PendingWatch = z.infer<typeof pendingWatch>;
export type SourceSetInput = z.infer<typeof sourceSetInput>;

export const MAX_PENDING_WATCHES = 12;

/** Format implied by an adapter when the caller does not choose one. */
export function defaultFormat(kind: SourceKind): SourceFormat {
  return kind === 'youtube' ? 'video' : kind === 'bluesky' ? 'social' : kind === 'json' || kind === 'postgres' ? 'data' : 'news';
}
