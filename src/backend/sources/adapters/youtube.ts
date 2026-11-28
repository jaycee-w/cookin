/**
 * YouTube channels and playlists through the public RSS feed (no API key):
 * https://www.youtube.com/feeds/videos.xml?channel_id=…|playlist_id=…
 * Coverage is the video description. Captions are not scraped.
 * A workspace YouTube Data API connection, when configured, still works.
 */
import { XMLParser } from 'fast-xml-parser';
import type { EvidenceInput } from '../../../shared/decision-schema';
import { locators } from '../../../shared/source-health';
import { providerFetch } from '../../infrastructure/source-network';
import type { AdapterContext, Watch } from '../source-types';
import { sourceItem } from './item';

const FEED_BASE = 'https://www.youtube.com/feeds/videos.xml?';
const YOUTUBE_HOSTS = ['www.youtube.com', 'youtube.com', 'm.youtube.com'];
const parser = new XMLParser({ ignoreAttributes: false, processEntities: false, parseTagValue: false });

export const isYoutubeHost = (host: string) => YOUTUBE_HOSTS.includes(host.toLowerCase());

/** Normalizes a channel, handle, playlist or feed URL to `UC…`, `@handle` or a playlist ID. */
export function youtubeLocator(value: string) {
  let locator = value.trim();
  if (locator.startsWith('https://')) {
    const url = new URL(locator);
    if (!isYoutubeHost(url.hostname) || url.username || url.password || url.port) {
      throw new Error('Use a YouTube channel or playlist URL.');
    }
    const [type, channel] = url.pathname.split('/').filter(Boolean);
    locator = url.searchParams.get('list') || url.searchParams.get('playlist_id') || url.searchParams.get('channel_id') ||
      (type === 'channel' && channel?.startsWith('UC') ? channel : type?.startsWith('@') ? decodeURIComponent(type) : '');
  }
  if (!/^(?:@[\p{L}\p{M}\p{N}_.-]+|[a-zA-Z0-9_-]+)$/u.test(locator)) {
    throw new Error('Use a YouTube handle, channel ID, or playlist URL.');
  }
  return locator;
}

export function youtubeFeedUrl(locator: string) {
  if (locator.startsWith('@')) throw new Error('Resolve the YouTube handle to a channel first.');
  return FEED_BASE + new URLSearchParams(locator.startsWith('UC') ? { channel_id: locator } : { playlist_id: locator });
}

/**
 * A handle page names its channel in a canonical link near the top. Channel
 * pages exceed the normal size limit, so read only the first 1.2 MB.
 */
export async function resolveYoutubeHandle(handle: string, context: AdapterContext) {
  const page = await context.fetchPage('https://www.youtube.com/' + encodeURIComponent(handle).replace('%40', '@'),
    { hosts: context.hosts, maxBytes: 1_200_000, partial: true });
  const match = /<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/.exec(page.body)
    ?? /<meta itemprop="identifier" content="(UC[\w-]{22})"/.exec(page.body);
  if (!match) throw new Error('This YouTube handle could not be resolved to a channel.');
  return match[1];
}

/** Feed URL for any accepted locator, resolving a handle when needed. */
export async function youtubeFeedFor(value: string, context: AdapterContext) {
  const locator = youtubeLocator(value);
  return youtubeFeedUrl(locator.startsWith('@') ? await resolveYoutubeHandle(locator, context) : locator);
}

const text = (value: unknown) => typeof value === 'string' ? value : String((value as Record<string, unknown> | undefined)?.['#text'] ?? '');

export function youtubeFeedTitle(xml: string) {
  return text(parser.parse(xml).feed?.title).slice(0, 120);
}

export function youtubeFeedItems(watch: Pick<Watch, 'id' | 'title'>, xml: string): EvidenceInput[] {
  const feed = parser.parse(xml).feed;
  if (!feed) throw new Error('YouTube did not return a channel or playlist feed.');
  const entries = [feed.entry ?? []].flat() as Record<string, unknown>[];
  return entries.slice(0, 15).map(entry => {
    const videoId = text(entry['yt:videoId']);
    const media = (entry['media:group'] ?? {}) as Record<string, unknown>;
    return sourceItem(watch, videoId, text(entry.title), 'https://www.youtube.com/watch?v=' + videoId,
      text(media['media:description']), entry.published, locators.videoDescription);
  }).filter(item => item.origin.length > 'https://www.youtube.com/watch?v='.length);
}

export async function youtubeItems(watch: Watch, context: AdapterContext) {
  const url = watch.locator.startsWith(FEED_BASE) ? watch.locator : await youtubeFeedFor(watch.locator, context);
  const page = await context.fetchPage(url, { hosts: context.hosts });
  return youtubeFeedItems(watch, page.body);
}

/** YouTube Data API path for workspaces that configured a key. Titles only; items expire after 7 days. */
export async function youtubeApiItems(watch: Watch, token: string) {
  const base = 'https://www.googleapis.com/youtube/v3/';
  let locator = youtubeLocator(watch.locator);
  const params = new URLSearchParams({ key: token, part: 'contentDetails' });
  if (locator.startsWith('UC') || locator.startsWith('@')) {
    params.set(locator.startsWith('@') ? 'forHandle' : 'id', locator);
    const channel = await providerFetch<{ items: { contentDetails: { relatedPlaylists: { uploads: string } } }[] }>(base + 'channels?' + params);
    locator = channel.items[0]?.contentDetails.relatedPlaylists.uploads ?? '';
  }
  if (!locator || !/^[a-zA-Z0-9_-]+$/.test(locator)) throw new Error('YouTube channel or playlist could not be resolved.');
  const result = await providerFetch<{ items: { snippet: { title: string }; contentDetails: { videoId: string; videoPublishedAt?: string } }[] }>(
    base + 'playlistItems?' + new URLSearchParams({ key: token, playlistId: locator, part: 'snippet,contentDetails', maxResults: '15' }),
  );
  return result.items.map(({ snippet, contentDetails }) => sourceItem(watch, contentDetails.videoId, snippet.title,
    'https://www.youtube.com/watch?v=' + contentDetails.videoId, '', contentDetails.videoPublishedAt));
}
