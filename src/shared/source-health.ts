/**
 * Shared vocabulary for source status and coverage, used by the refresh job,
 * the Sources page and tests. Labels never claim more than was captured.
 */
import type { EvidenceInput } from './decision-schema';

/** Only items published this recently (or undated) become updates for a decision. */
export const UPDATE_WINDOW_DAYS = 60;

export type SourceCoverage = 'full_text' | 'transcript' | 'show_notes' | 'description' | 'headline';

export const coverageLabels: Record<SourceCoverage, string> = {
  full_text: 'Full text',
  transcript: 'Transcript',
  show_notes: 'Show notes',
  description: 'Description',
  headline: 'Headline only',
};

/** Excerpt locators written by the adapters; the coverage label is derived from them. */
export const locators = {
  articleText: 'Article text',
  showNotes: 'Episode show notes',
  videoDescription: 'Video description',
  feedExcerpt: 'Feed excerpt',
} as const;

const depth: SourceCoverage[] = ['headline', 'description', 'show_notes', 'transcript', 'full_text'];

/** How much of one captured item Cookin actually holds. */
export function itemCoverage(item: Pick<EvidenceInput, 'coverage' | 'excerpts'>): SourceCoverage {
  if (item.coverage === 'transcript') return 'transcript';
  if (item.coverage === 'metadata' || !item.excerpts.length) return 'headline';
  const first = item.excerpts[0].locator;
  if (first.startsWith(locators.articleText)) return 'full_text';
  if (first.startsWith(locators.showNotes)) return 'show_notes';
  return 'description';
}

/** The deepest coverage among a refresh's items; `null` when there were none. */
export function bestCoverage(items: Pick<EvidenceInput, 'coverage' | 'excerpts'>[]): SourceCoverage | null {
  if (!items.length) return null;
  return items.map(itemCoverage).reduce((best, next) => depth.indexOf(next) > depth.indexOf(best) ? next : best);
}

export type SourceHealth = 'healthy' | 'quiet' | 'failing' | 'stale' | 'paused' | 'pending';

export const healthLabels: Record<SourceHealth, string> = {
  healthy: 'Healthy',
  quiet: 'Quiet',
  failing: 'Failing',
  stale: 'Stale',
  paused: 'Paused',
  pending: 'Waiting for first check',
};

type HealthInput = {
  active: boolean; cadence: 'daily' | 'weekly'; failure_count: number;
  last_success_at: Date | string | null; latest_item_at: Date | string | null;
};

const HOUR = 3_600_000;

/**
 * One status per source, in priority order:
 * - Paused: not refreshed on schedule.
 * - Failing: the last attempt failed (it retries with backoff).
 * - Pending: never checked successfully yet.
 * - Stale: no successful check for two cadence periods, so scheduled refresh is not keeping up.
 * - Quiet: checks succeed, but nothing new was published recently.
 * - Healthy: checks succeed and items are recent.
 */
export function sourceHealth(source: HealthInput, now = new Date()): SourceHealth {
  if (!source.active) return 'paused';
  if (source.failure_count > 0) return 'failing';
  if (!source.last_success_at) return 'pending';
  const period = source.cadence === 'daily' ? 24 * HOUR : 7 * 24 * HOUR;
  if (now.getTime() - new Date(source.last_success_at).getTime() > 2 * period + HOUR) return 'stale';
  const quietAfter = source.cadence === 'daily' ? 14 * 24 * HOUR : 45 * 24 * HOUR;
  if (!source.latest_item_at || now.getTime() - new Date(source.latest_item_at).getTime() > quietAfter) return 'quiet';
  return 'healthy';
}
