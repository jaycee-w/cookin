/** Publisher and event pages: headlines from the page, full article text for new items. */
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import type { EvidenceInput } from '../../../shared/decision-schema';
import { locators } from '../../../shared/source-health';
import { textExcerpts } from '../../../shared/text-excerpts';
import { parsePublishedAt, reviewableText } from '../../evidence/evidence-store';
import { hostAllowed } from '../../infrastructure/source-network';
import type { AdapterContext, Watch } from '../source-types';
import { FULL_TEXT_CHARS } from './feed';
import { safeLink, sourceItem } from './item';

export function pageTitle(html: string, url: string) {
  const document = new JSDOM(html, { url }).window.document;
  return reviewableText(document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') || document.title).slice(0, 120);
}

/** Same-site article links under <main>, with a nearby <time> when the page has one. */
export function pageHeadlines(watch: Pick<Watch, 'id' | 'title'>, html: string, url: string): EvidenceInput[] {
  const document = new JSDOM(html, { url }).window.document;
  const host = new URL(url).hostname;
  const seen = new Set<string>();
  const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>('main a[href]'));
  return anchors.flatMap(anchor => {
    const origin = safeLink(anchor.getAttribute('href'), url);
    const title = reviewableText(anchor.querySelector('h2,h3,h4')?.textContent ?? anchor.textContent ?? '');
    if (new URL(origin).hostname !== host || origin === url || seen.has(origin) || title.length < 24) return [];
    seen.add(origin);
    const time = anchor.querySelector('time') ?? anchor.closest('article')?.querySelector('time');
    return [sourceItem(watch, origin, title, origin, '', time?.dateTime)];
  }).slice(0, 15);
}

/** Reads the article behind a new item. Keeps the original item when the page is not readable. */
export async function withArticleText(item: EvidenceInput, context: AdapterContext): Promise<EvidenceInput> {
  if (!URL.canParse(item.origin) || !hostAllowed(new URL(item.origin).hostname, context.hosts)) return item;
  try {
    const page = await context.fetchPage(item.origin, { hosts: context.hosts });
    const document = new JSDOM(page.body, { url: page.url }).window.document;
    const published = document.querySelector<HTMLMetaElement>('meta[property="article:published_time"]')?.content;
    const text = reviewableText(new Readability(document).parse()?.textContent ?? '');
    if (text.length < 400) return item;
    return {
      ...item, coverage: 'excerpt', publishedAt: item.publishedAt ?? parsePublishedAt(published),
      excerpts: textExcerpts(text.slice(0, FULL_TEXT_CHARS), locators.articleText),
    };
  } catch {
    return item;
  }
}
