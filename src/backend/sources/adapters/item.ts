import type { EvidenceInput } from '../../../shared/decision-schema';
import { locators } from '../../../shared/source-health';
import { parsePublishedAt, reviewableText } from '../../evidence/evidence-store';
import type { Watch } from '../source-types';

/** Resolves a possibly relative link; anything that is not HTTPS falls back to `base`. */
export function safeLink(value: unknown, base: string) {
  if (typeof value !== 'string' || !value.trim()) return base;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' ? url.href : base;
  } catch { return base; }
}

/**
 * One captured item. The source key is scoped to the watch, so re-reading the
 * same feed finds the item again instead of creating a duplicate.
 */
export function sourceItem(
  watch: Pick<Watch, 'id' | 'title'>, externalId: string, title: string, url: string, text: string,
  date: unknown, locator: string = locators.feedExcerpt,
): EvidenceInput {
  const excerpt = reviewableText(text).slice(0, 1100);
  return {
    sourceKey: (watch.id + ':' + externalId).slice(0, 700),
    title: reviewableText(title).slice(0, 240) || watch.title,
    origin: url.slice(0, 700),
    kind: 'market',
    coverage: excerpt ? 'excerpt' : 'metadata',
    excerpts: excerpt ? [{ locator, text: excerpt }] : [],
    publishedAt: parsePublishedAt(date),
    modelAllowed: false,
  };
}
