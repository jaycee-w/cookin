/**
 * "Paste a link": works out what a URL is and how Cookin would follow it.
 *   1. YouTube channel, handle or playlist → its public RSS feed.
 *   2. RSS or Atom → a feed; the iTunes namespace or audio enclosures mean a podcast.
 *   3. HTML that advertises <link rel="alternate"> → that feed.
 *   4. Anything else → a page whose article links are followed.
 * Detection reads the network but saves nothing.
 */
import { JSDOM } from 'jsdom';
import type { EvidenceInput } from '../../shared/decision-schema';
import { bestCoverage, type SourceCoverage } from '../../shared/source-health';
import type { SourceFormat } from '../../shared/watch-schema';
import { CookinError } from '../infrastructure/http-error';
import { hostAllowed, sourcePage, type PageFetcher, type SourcePageResult } from '../infrastructure/source-network';
import { feedItems, feedTitle, isFeed, isPodcast, repairTruncatedFeed } from './adapters/feed';
import { safeLink } from './adapters/item';
import { pageHeadlines, pageTitle } from './adapters/page';
import { isYoutubeHost, youtubeFeedFor, youtubeFeedItems, youtubeFeedTitle } from './adapters/youtube';
import { sourceHost } from './source-library';

export type DetectedSource = {
  kind: 'feed' | 'publisher' | 'youtube';
  format: SourceFormat;
  title: string;
  /** What `save-watch` stores and refreshes. */
  locator: string;
  host: string;
  /** `admit`: saving this source admits its host for the workspace (admins only). */
  hostStatus: 'allowed' | 'admit';
  coverage: SourceCoverage;
  preview: { title: string; publishedAt: string | null }[];
};

type DetectOptions = { hosts: string[]; admin: boolean; fetchPage?: PageFetcher };

const placeholder = { id: 'detect', title: '' };
const previewOf = (items: EvidenceInput[]) => items.slice(0, 3).map(item => ({ title: item.title, publishedAt: item.publishedAt ?? null }));

export async function detectSource(raw: string, options: DetectOptions): Promise<DetectedSource> {
  const fetchPage = options.fetchPage ?? sourcePage;
  const address = raw.trim().replace(/^http:\/\//i, 'https://');
  if (!URL.canParse(address)) throw new CookinError('Paste a full link, such as https://example.com/feed.');
  const host = sourceHost(address);

  if (isYoutubeHost(host)) {
    const feed = await youtubeFeedFor(address, { fetchPage, hosts: options.hosts });
    const page = await fetchPage(feed, { hosts: options.hosts });
    const items = youtubeFeedItems(placeholder, page.body);
    return {
      kind: 'youtube', format: 'video', title: youtubeFeedTitle(page.body) || 'YouTube channel', locator: feed,
      host: 'www.youtube.com', hostStatus: 'allowed', coverage: bestCoverage(items) ?? 'headline', preview: previewOf(items),
    };
  }

  const status = (name: string): DetectedSource['hostStatus'] => hostAllowed(name, options.hosts) ? 'allowed' : 'admit';
  const reachable = (name: string) => {
    if (status(name) === 'allowed') return options.hosts;
    if (!options.admin) throw new CookinError(`Ask a workspace admin to add a source from ${name} first.`, 403);
    return [...options.hosts, name]; // an admin's preview may read a host that saving would admit
  };

  const page = await fetchPage(address, { hosts: reachable(host), partial: true });
  if (isFeed(page.body)) return fromFeed(page, host, status(host), '', options.hosts);

  const document = new JSDOM(page.body, { url: page.url }).window.document;
  const alternate = document.querySelector('link[rel="alternate"][type="application/rss+xml"], link[rel="alternate"][type="application/atom+xml"]');
  const feedUrl = alternate ? safeLink(alternate.getAttribute('href'), page.url) : '';
  if (feedUrl && feedUrl !== page.url) {
    const feedHost = sourceHost(feedUrl);
    if (status(feedHost) === 'allowed' || options.admin) {
      const feed = await fetchPage(feedUrl, { hosts: [...reachable(host), feedHost], partial: true });
      if (isFeed(feed.body)) return fromFeed(feed, feedHost, status(feedHost), pageTitle(page.body, page.url), options.hosts);
    }
  }

  const items = pageHeadlines(placeholder, page.body, page.url);
  if (!items.length) throw new CookinError('No feed or article links were found on this page. Try the site’s RSS feed or news page.');
  return {
    kind: 'publisher', format: 'news', title: pageTitle(page.body, page.url) || host, locator: page.url,
    host, hostStatus: status(host), coverage: 'headline', preview: previewOf(items),
  };
}

function fromFeed(page: SourcePageResult, host: string, hostStatus: DetectedSource['hostStatus'], fallbackTitle: string, hosts: string[]): DetectedSource {
  const xml = page.truncated ? repairTruncatedFeed(page.body) : page.body;
  const items = feedItems(placeholder, xml, page.url);
  const podcast = isPodcast(xml);
  // Transcripts are read only from allowed hosts, so only those count toward coverage.
  const readableTranscript = items.some(item => item.transcriptUrl && hostAllowed(new URL(item.transcriptUrl).hostname, [...hosts, host]));
  const coverage = podcast
    ? readableTranscript ? 'transcript' : 'show_notes'
    : bestCoverage(items) ?? 'headline';
  return {
    kind: 'feed', format: podcast ? 'podcast' : 'news', title: feedTitle(xml) || fallbackTitle || host,
    locator: page.url, host, hostStatus, coverage, preview: previewOf(items),
  };
}
