/** Public Bluesky accounts through the public AppView API (no sign-in). */
import type { AdapterContext, Watch } from '../source-types';
import { sourceItem } from './item';

type AuthorFeed = { feed: { post: { uri: string; author: { handle: string }; record: { text: string; createdAt: string } } }[] };

export async function blueskyItems(watch: Watch, context: AdapterContext) {
  if (!/^(?:did:[a-z0-9:]+|[a-z0-9.-]+)$/i.test(watch.locator)) throw new Error('Enter a public Bluesky handle.');
  const page = await context.fetchPage('https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?' +
    new URLSearchParams({ actor: watch.locator, limit: '12', filter: 'posts_no_replies' }), { hosts: context.hosts });
  const result = JSON.parse(page.body) as AuthorFeed;
  return result.feed.slice(0, 12).map(({ post }) => sourceItem(watch, post.uri, post.record.text.slice(0, 90),
    'https://bsky.app/profile/' + post.author.handle + '/post/' + post.uri.split('/').at(-1),
    post.record.text, post.record.createdAt, 'Public Bluesky post'));
}
