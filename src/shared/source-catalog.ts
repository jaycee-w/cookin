/**
 * Curated public sources for SaaS product teams. Every URL was checked on
 * November 27, 2026. Their hosts join the global allowlist, so any member can
 * follow them without admin host admission.
 */
import type { SourceFormat, SourceKind } from './watch-schema';

export type CatalogSource = {
  id: string;
  title: string;
  kind: SourceKind;
  format: SourceFormat;
  locator: string;
  description: string;
  topics: string[];
};

export type CatalogBundle = {
  id: string;
  title: string;
  description: string;
  startsOn: string;
  endsOn: string;
  sources: CatalogSource[];
};

const youtubeFeed = (channel: string) => 'https://www.youtube.com/feeds/videos.xml?channel_id=' + channel;

export const catalogSources: CatalogSource[] = [
  {
    id: 'lennys-newsletter', title: "Lenny's Newsletter", kind: 'feed', format: 'news',
    locator: 'https://www.lennysnewsletter.com/feed',
    description: 'Product, growth and pricing essays, plus podcast episode notes.', topics: [],
  },
  {
    id: 'saastr', title: 'SaaStr', kind: 'feed', format: 'news',
    locator: 'https://www.saastr.com/feed/',
    description: 'B2B SaaS go-to-market, pricing and metrics.', topics: [],
  },
  {
    id: 'product-talk', title: 'Product Talk', kind: 'feed', format: 'news',
    locator: 'https://www.producttalk.org/rss/',
    description: 'Continuous discovery and product decision practice.', topics: [],
  },
  {
    id: 'pragmatic-engineer', title: 'The Pragmatic Engineer', kind: 'feed', format: 'news',
    locator: 'https://newsletter.pragmaticengineer.com/feed',
    description: 'Engineering organizations, AI tooling and the tech market.', topics: [],
  },
  {
    id: 'acquired', title: 'Acquired (podcast)', kind: 'feed', format: 'podcast',
    locator: 'https://feeds.transistor.fm/acquired',
    description: 'Company strategy deep dives. Some episodes publish transcripts.', topics: [],
  },
  {
    id: 'lennys-podcast-youtube', title: "Lenny's Podcast on YouTube", kind: 'youtube', format: 'video',
    locator: youtubeFeed('UC6t1O76G0jYXOAoYCm153dA'),
    description: 'Interviews with product leaders. Video descriptions only.', topics: [],
  },
  {
    id: 'y-combinator-youtube', title: 'Y Combinator on YouTube', kind: 'youtube', format: 'video',
    locator: youtubeFeed('UCcefcZRL2oaA_uBNeo5UOWg'),
    description: 'Startup and AI product talks. Video descriptions only.', topics: [],
  },
];

export const catalogBundles: CatalogBundle[] = [
  {
    id: 'aws-reinvent-2026', title: 'AWS re:Invent 2026',
    description: 'Launch announcements, the AWS News Blog and session videos from the AWS Events channel.',
    startsOn: '2026-12-01', endsOn: '2026-12-05',
    sources: [
      {
        id: 'aws-news-blog', title: 'AWS News Blog', kind: 'feed', format: 'news',
        locator: 'https://aws.amazon.com/blogs/aws/feed/', description: 'Launch posts.', topics: [],
      },
      {
        id: 'aws-whats-new', title: "AWS What's New", kind: 'feed', format: 'news',
        locator: 'https://aws.amazon.com/about-aws/whats-new/recent/feed/', description: 'Every service announcement.', topics: [],
      },
      {
        id: 'aws-events-youtube', title: 'AWS Events on YouTube', kind: 'youtube', format: 'video',
        locator: youtubeFeed('UCdoadna9HFHsxXWhafhNvKw'), description: 'Keynotes and session recordings.', topics: [],
      },
    ],
  },
];

/** Hosts the catalog reads, including where its podcasts publish transcripts. */
export const catalogHosts = [...new Set([
  ...[...catalogSources, ...catalogBundles.flatMap(bundle => bundle.sources)].map(source => new URL(source.locator).hostname),
  'share.transistor.fm',
])];
