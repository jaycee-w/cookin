/** Company data feeds: an HTTPS JSON endpoint or a read-only PostgreSQL view. */
import pg from 'pg';
import { z } from 'zod';
import { connectionSecret, type Connection } from '../../integrations/provider-connections';
import { publicAddress } from '../../infrastructure/source-network';
import type { AdapterContext, Watch } from '../source-types';
import { safeLink, sourceItem } from './item';

const externalItems = z.object({ items: z.array(z.object({
  id: z.union([z.string(), z.number()]), title: z.string(), url: z.string().optional(),
  text: z.string().optional(), publishedAt: z.string().optional(),
})).max(200) });

export async function jsonItems(watch: Watch, context: AdapterContext, connection?: Connection) {
  if (connection && new URL(watch.locator).hostname !== connection.configuration.host) {
    throw new Error('The selected token is restricted to its configured host.');
  }
  const token = connection ? connectionSecret(connection).token : undefined;
  const page = await context.fetchPage(watch.locator, { token, hosts: context.hosts });
  return externalItems.parse(JSON.parse(page.body)).items.slice(0, 15).map(entry =>
    sourceItem(watch, String(entry.id), entry.title, safeLink(entry.url, page.url), entry.text ?? '', entry.publishedAt));
}

export async function postgresItems(watch: Watch, connection: Connection) {
  const destination = new URL(connectionSecret(connection).token);
  const hosts = (process.env.COOKIN_POSTGRES_HOSTS ?? '').split(',').map(host => host.trim());
  const view = connection.configuration.view;
  if (!['postgresql:', 'postgres:'].includes(destination.protocol) || !hosts.includes(destination.hostname) ||
    !/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(view) || (destination.port && destination.port !== '5432')) {
    throw new Error('Configure an approved PostgreSQL host and schema-qualified view.');
  }
  const address = await publicAddress(destination.hostname);
  const client = new pg.Client({
    host: address.address, port: 5432, ssl: { rejectUnauthorized: true, servername: destination.hostname },
    database: decodeURIComponent(destination.pathname.slice(1)), user: decodeURIComponent(destination.username),
    password: decodeURIComponent(destination.password), connectionTimeoutMillis: 6000, statement_timeout: 6000,
  });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    // The identifier is constrained to schema.view and quoted. Values never become SQL text.
    const quoted = view.split('.').map(part => '"' + part + '"').join('.');
    const response = await client.query('SELECT id,title,url,text,published_at::text AS "publishedAt" FROM ' + quoted + ' ORDER BY published_at DESC LIMIT 15');
    const parsed = externalItems.parse({ items: response.rows.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null))) });
    return parsed.items.map(entry => sourceItem(watch, String(entry.id), entry.title, entry.url ? safeLink(entry.url, '') : '', entry.text ?? '', entry.publishedAt, view));
  } finally { await client.end(); }
}
