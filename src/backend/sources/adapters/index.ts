import type { EvidenceInput } from '../../../shared/decision-schema';
import { sampleEvidence } from '../../../shared/packaging-sample';
import { first } from '../../infrastructure/postgres';
import { connectionSecret, type Connection } from '../../integrations/provider-connections';
import type { AdapterContext, Watch } from '../source-types';
import { jsonItems, postgresItems } from './data';
import { feedItems, repairTruncatedFeed } from './feed';
import { pageHeadlines } from './page';
import { blueskyItems } from './social';
import { youtubeApiItems, youtubeItems } from './youtube';

/** Reads the newest items of one source through its adapter. */
export async function fetchSourceItems(watch: Watch, context: AdapterContext): Promise<EvidenceInput[]> {
  if (watch.kind === 'sample') return [sampleEvidence[2]];
  const connection = watch.connection_id ? await first<Connection>(
    'SELECT * FROM connections WHERE id=$1 AND workspace_id=$2 AND provider=$3',
    [watch.connection_id, watch.workspace_id, watch.kind],
  ) : undefined;
  if (watch.connection_id && !connection) throw new Error('Reconnect this source in Settings.');

  switch (watch.kind) {
    case 'feed': {
      const page = await context.fetchPage(watch.locator, { hosts: context.hosts, partial: true });
      return feedItems(watch, page.truncated ? repairTruncatedFeed(page.body) : page.body, page.url);
    }
    case 'publisher': {
      const page = await context.fetchPage(watch.locator, { hosts: context.hosts });
      return pageHeadlines(watch, page.body, page.url);
    }
    case 'youtube':
      return connection ? youtubeApiItems(watch, connectionSecret(connection).token) : youtubeItems(watch, context);
    case 'bluesky':
      return blueskyItems(watch, context);
    case 'json':
      return jsonItems(watch, context, connection);
    case 'postgres':
      if (!connection) throw new Error('Reconnect this source in Settings.');
      return postgresItems(watch, connection);
  }
}
