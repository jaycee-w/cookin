import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkOfficeZip, textExcerpts, transcriptExcerpts } from '../../src/shared/text-excerpts';
import { parseWebEvidence, toEvidence } from '../../src/backend/evidence/evidence-store';
import { feedItems } from '../../src/backend/sources/adapters/feed';
import { youtubeLocator } from '../../src/backend/sources/adapters/youtube';
import { matchUpdate } from '../../src/backend/sources/source-match';

test('SRT and VTT preserve timestamp locators', () => {
  const content = 'WEBVTT\n\n00:00:02.090 --> 00:00:04.100\nWe launched reporting.\n\n2\n00:00:05,230 --> 00:00:09,000\nExports remain enterprise.';
  assert.deepEqual(transcriptExcerpts(content), [
    { locator: '00:00:02.090', text: 'We launched reporting.' },
    { locator: '00:00:05,230', text: 'Exports remain enterprise.' },
  ]);
});

test('text import retains the section locator and bounds excerpt size', () => {
  const chunks = textExcerpts('A'.repeat(3000), 'Release notes');
  assert.deepEqual(chunks.map(item => [item.locator, item.text.length]), [['Release notes', 2200], ['Release notes · part 2', 800]]);
  assert.throws(() => checkOfficeZip(new ArrayBuffer(3)), /Office document/);
});

test('web import preserves an explicit publication time', () => {
  const url = 'https://example.org/announcement';
  const article = '<article><p>The publisher released a pilot for reporting and collected feedback on its new export workflow.</p></article>';
  const metadata = '<meta property="article:published_time" content="2026-05-13T09:30:00+02:00">';
  const updated = '<meta property="article:modified_time" content="2026-10-15T00:03:16Z">';
  const preview = parseWebEvidence('<head>' + metadata + updated + '</head>' + article, url);
  assert.equal(preview.origin, url);
  assert.equal(preview.publishedAt, '2026-05-13T07:30:00.000Z');
  assert.equal(parseWebEvidence('<head>' + updated + '</head>' + article, url).publishedAt, undefined);
  assert.equal(parseWebEvidence('<head>' + metadata.replace('2026-05-13T09:30:00+02:00', 'unknown') + '</head>' + article, url).publishedAt, undefined);
});

test('RSS and Atom retain the canonical article links and searchable text', () => {
  const watch = { id: 'watch-test', title: 'Test news' } as Parameters<typeof feedItems>[0];
  const rss = feedItems(watch,
    '<rss><channel><item><guid>a</guid><title>Reporting arrives</title><link>https://example.org/alpha</link><description><![CDATA[<p>Advanced reports landed.</p>]]></description></item></channel></rss>',
    'https://example.org/feed');
  const atom = feedItems(watch,
    '<feed><entry><id>b</id><title>Mid-tier options</title><link rel="alternate" href="https://example.org/beta"/><updated>2026-11-19T12:00:00Z</updated><summary>The release improves exports.</summary></entry></feed>',
    'https://example.org/feed');
  assert.equal(rss[0].origin, 'https://example.org/alpha');
  assert.equal(rss[0].sourceKey, 'watch-test:a');
  assert.equal(atom[0].publishedAt, '2026-11-19T12:00:00.000Z');
  assert.equal(atom[0].origin, 'https://example.org/beta');
  assert.ok(matchUpdate(rss[0], ['advanced reports'], []).matched);
  assert.ok(!matchUpdate(atom[0], ['billing'], []).matched);
  assert.throws(() => feedItems(watch, '<html></html>', 'https://example.org'), /RSS or Atom/);
});

test('podcast discovery keeps publisher transcript links separate from citable excerpts', () => {
  const watch = { id: 'podcast-test', title: 'Test podcast' } as Parameters<typeof feedItems>[0];
  const [episode] = feedItems(watch, `
    <rss xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><item>
      <guid>episode-1</guid><title>Reporting changes</title><link>https://example.org/episode</link>
      <pubDate>Tue, 24 Nov 2026 10:00:00 GMT</pubDate><podcast:transcript url="/episode.vtt" type="text/vtt"/>
    </item></channel></rss>`, 'https://example.org/feed');
  assert.equal(episode.coverage, 'metadata');
  assert.deepEqual(episode.excerpts, []);
  assert.equal(episode.origin, 'https://example.org/episode');
  assert.equal(episode.publishedAt, '2026-11-24T10:00:00.000Z');
  assert.equal(episode.transcriptUrl, 'https://example.org/episode.vtt');

  const transcript = parseWebEvidence('WEBVTT\n\n00:04:02.500 --> 00:04:05.000\nReporting stays in Pro.', episode.transcriptUrl!);
  assert.equal(transcript.coverage, 'transcript');
  assert.equal(transcript.excerpts[0].locator, '00:04:02.500');

  const legacy = toEvidence({ id: 'old-version', imported_at: episode.publishedAt!, item: {
    ...episode, coverage: 'excerpt', transcriptUrl: undefined,
    excerpts: [{ locator: 'Publisher transcript link', text: episode.transcriptUrl! }],
  } });
  assert.equal(legacy.coverage, 'metadata');
  assert.deepEqual(legacy.excerpts, []);
  assert.equal(legacy.transcriptUrl, episode.transcriptUrl);
});

test('YouTube watches resolve channel tabs and explicit playlists', () => {
  assert.equal(youtubeLocator('https://www.youtube.com/@Publisher/videos'), '@Publisher');
  assert.equal(youtubeLocator('https://www.youtube.com/channel/UC_x/videos'), 'UC_x');
  assert.equal(youtubeLocator('https://www.youtube.com/watch?v=abc&list=PL_xyz'), 'PL_xyz');
  assert.throws(() => youtubeLocator('https://www.youtube.com/watch?v=abc'), /YouTube handle/);
});

test('validation errors name fields, not schema paths', async () => {
  const { validationMessage } = await import('../../src/backend/workspaces/validation-message');
  const { decisionInput } = await import('../../src/shared/decision-schema');
  const { sampleDecision } = await import('../../src/shared/packaging-sample');
  const bad = structuredClone(sampleDecision);
  bad.options[1].assumption.risk = 140;
  const parsed = decisionInput.safeParse(bad);
  assert.equal(parsed.success, false);
  const message = validationMessage({ ...parsed.error!.issues[0], path: ['input', ...parsed.error!.issues[0].path] });
  assert.match(message, /^Option 2 · Chance it changes nothing · /);
  assert.doesNotMatch(message, /options\.|assumption|input/);
});
