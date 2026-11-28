/** RSS, Atom and podcast feeds, including bounded podcast transcripts (VTT/SRT). */
import { XMLParser } from 'fast-xml-parser';
import type { EvidenceInput } from '../../../shared/decision-schema';
import { locators } from '../../../shared/source-health';
import { textExcerpts, transcriptExcerpts } from '../../../shared/text-excerpts';
import { stripMarkup } from '../../evidence/evidence-store';
import type { AdapterContext, Watch } from '../source-types';
import { safeLink, sourceItem } from './item';

const MAX_FEED_ITEMS = 15;
/** Full article text kept per item, in ≤2,200-character excerpts. */
export const FULL_TEXT_CHARS = 8000;
/** Transcript text kept per episode; the full transcript stays one click away. */
export const TRANSCRIPT_CHARS = 16000;
const TRANSCRIPT_EXCERPT_CHARS = 1200;

type XmlNode = Record<string, unknown>;
const parser = new XMLParser({ ignoreAttributes: false, processEntities: false, parseTagValue: false });

const text = (value: unknown): string =>
  typeof value === 'string' ? value : value && typeof value === 'object' ? String((value as XmlNode)['#text'] ?? '') : '';

export function isFeed(xml: string) {
  const start = xml.trimStart().slice(0, 2000);
  return /<rss[\s>]/i.test(start) || /<feed[\s>]/i.test(start) || /<rdf:RDF[\s>]/i.test(start);
}

const AUDIO = /<enclosure[^>]+type=["']audio\//gi;

/**
 * A podcast feed is one where at least half the items carry audio. Newsletters
 * that publish an occasional episode (and declare the iTunes namespace) stay news.
 */
export function isPodcast(xml: string) {
  const audio = xml.match(AUDIO)?.length ?? 0;
  const items = xml.match(/<item[\s>]/gi)?.length ?? 0;
  return audio > 0 && audio * 2 >= items;
}

/** An episode has audio, a transcript or a duration. */
const isEpisode = (entry: XmlNode) => Boolean(entry['podcast:transcript'] || entry['itunes:duration'] ||
  ([entry.enclosure ?? []].flat() as XmlNode[]).some(file => /^audio\//i.test(String(file['@_type'] ?? ''))));

/**
 * Large podcast feeds carry their whole archive. When a read stops at the size
 * limit, keep the newest complete items and close the document.
 */
export function repairTruncatedFeed(xml: string) {
  const item = xml.lastIndexOf('</item>');
  if (item > 0 && /<rss[\s>]/i.test(xml)) return xml.slice(0, item + 7) + '</channel></rss>';
  const entry = xml.lastIndexOf('</entry>');
  if (entry > 0) return xml.slice(0, entry + 8) + '</feed>';
  return xml;
}

export function feedTitle(xml: string) {
  const data = parser.parse(xml);
  return stripMarkup(text(data.rss?.channel?.title ?? data.feed?.title)).slice(0, 120);
}

/** Prefers a timed transcript (VTT or SRT), which keeps timestamp locators. */
function transcriptLink(entry: XmlNode, base: string) {
  const links = [entry['podcast:transcript'] ?? []].flat() as XmlNode[];
  const timed = links.find(link => /vtt|subrip|srt/i.test(String(link['@_type'] ?? '')) || /\.(?:vtt|srt)(?:\?|$)/i.test(String(link['@_url'] ?? '')));
  const url = safeLink((timed ?? links[0])?.['@_url'], base);
  return url !== base && url.length <= 700 ? url : undefined;
}

export function feedItems(watch: Pick<Watch, 'id' | 'title'>, xml: string, url: string): EvidenceInput[] {
  const data = parser.parse(xml);
  if (!data.rss?.channel && !data.feed) throw new Error('The URL did not return an RSS or Atom feed.');
  const entries = [data.rss?.channel?.item ?? data.feed?.entry ?? []].flat() as XmlNode[];
  return entries.slice(0, MAX_FEED_ITEMS).map(entry => {
    const links = [entry.link ?? []].flat() as (XmlNode | string)[];
    const link = links.find(value => typeof value === 'object' && value['@_rel'] === 'alternate') ?? links[0];
    const origin = safeLink(typeof link === 'object' ? link['@_href'] ?? text(link) : link, url);
    const externalId = text(entry.guid) || text(entry.id) || origin;
    const title = stripMarkup(text(entry.title) || watch.title);
    const summary = stripMarkup(text(entry.description ?? entry.summary ?? entry['itunes:summary']));
    const episode = isEpisode(entry);
    const date = entry.pubDate ?? entry.published ?? entry.updated;
    const item = sourceItem(watch, externalId, title, origin, summary, date, episode ? locators.showNotes : locators.feedExcerpt);

    // Many newsletters publish the full article in content:encoded; podcasts put show notes there.
    const body = episode ? '' : stripMarkup(text(entry['content:encoded']));
    if (body.length > 600) {
      item.coverage = 'excerpt';
      item.excerpts = textExcerpts(body.slice(0, FULL_TEXT_CHARS), locators.articleText);
    }
    const transcript = transcriptLink(entry, url);
    if (transcript) item.transcriptUrl = transcript;
    return item;
  });
}

/** Groups timed cues into readable excerpts that keep their start timestamp. */
export function transcriptPassages(body: string) {
  const passages: EvidenceInput['excerpts'] = [];
  let total = 0;
  for (const cue of transcriptExcerpts(body)) {
    if (total + cue.text.length > TRANSCRIPT_CHARS) break;
    total += cue.text.length + 1;
    const last = passages.at(-1);
    if (last && last.text.length + cue.text.length < TRANSCRIPT_EXCERPT_CHARS) last.text += ' ' + cue.text;
    else passages.push({ locator: cue.locator, text: cue.text });
  }
  return passages;
}

/**
 * Reads a publisher transcript for a new episode. Only timed transcripts on an
 * allowed host are captured, at most TRANSCRIPT_CHARS of them; failures keep
 * the show notes.
 */
export async function withTranscript(item: EvidenceInput, context: AdapterContext): Promise<EvidenceInput> {
  if (!item.transcriptUrl) return item;
  try {
    const page = await context.fetchPage(item.transcriptUrl, { hosts: context.hosts, maxBytes: 400_000, partial: true });
    const timed = /\.(?:vtt|srt)$/i.test(new URL(page.url).pathname) || page.body.trimStart().startsWith('WEBVTT');
    const excerpts = timed ? transcriptPassages(page.body) : [];
    return excerpts.length ? { ...item, coverage: 'transcript', excerpts } : item;
  } catch {
    return item;
  }
}
