import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import ipaddr from 'ipaddr.js';
import { catalogHosts } from '../../shared/source-catalog';

/** Hosts every workspace may read. Workspaces add their own through admin admission. */
const publisherHosts = [
  'www.anthropic.com', 'anthropic.com', 'techcrunch.com', 'www.technologyreview.com',
  'allin.com', 'www.allin.com', 'allinchamathjason.libsyn.com', 'rss.libsyn.com',
  'medium.com', 'www.nvidia.com', 'public.api.bsky.app', 'www.youtube.com',
];

/** Largest response body we read from a source. */
export const SOURCE_BYTE_LIMIT = 1_500_000;

export function allowedHosts() {
  const extra = (process.env.COOKIN_SOURCE_HOSTS ?? '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...publisherHosts, ...catalogHosts, ...extra])];
}

export function hostAllowed(host: string, workspaceHosts: readonly string[] = []) {
  const name = host.toLowerCase();
  return allowedHosts().includes(name) || workspaceHosts.includes(name);
}

export async function publicAddress(host: string) {
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => ipaddr.process(address).range() !== 'unicast')) {
    throw new Error('The source must resolve to a public network address.');
  }
  return addresses.find(address => address.family === 4) ?? addresses[0];
}

export type SourcePageOptions = {
  token?: string;
  /** Hosts this workspace admitted, in addition to the global allowlist. */
  hosts?: readonly string[];
  /** Stop reading at this many bytes (≤ SOURCE_BYTE_LIMIT). */
  maxBytes?: number;
  /** Return the first `maxBytes` instead of failing when a response is larger. */
  partial?: boolean;
};
export type SourcePageResult = { url: string; body: string; truncated: boolean };
export type PageFetcher = (address: string, options?: SourcePageOptions) => Promise<SourcePageResult>;

export const sourcePage: PageFetcher = (address, options = {}) => fetchSource(address, options, 0);

async function fetchSource(address: string, options: SourcePageOptions, redirects: number): Promise<SourcePageResult> {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hostAllowed(url.hostname, options.hosts)) {
    throw new Error('Use an HTTPS URL on an approved source host.');
  }
  const limit = Math.min(options.maxBytes ?? SOURCE_BYTE_LIMIT, SOURCE_BYTE_LIMIT);
  const destination = await publicAddress(url.hostname);
  const payload = await new Promise<{ code: number; location?: string; body: string; truncated: boolean }>((resolve, reject) => {
    // Connect to the address we validated and verify TLS against the original hostname.
    const connection = request({
      hostname: destination.address,
      port: 443,
      servername: url.hostname,
      path: url.pathname + url.search,
      signal: AbortSignal.timeout(7000),
      headers: { Host: url.hostname, 'User-Agent': 'Cookin source reader', ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}) },
    }, response => {
      let size = 0;
      let done = false;
      const chunks: Buffer[] = [];
      const finish = (truncated: boolean) => {
        if (done) return;
        done = true;
        resolve({ code: response.statusCode ?? 0, location: response.headers.location, body: Buffer.concat(chunks).toString('utf8'), truncated });
      };
      response.on('data', (chunk: Buffer) => {
        if (done) return;
        if (size + chunk.length > limit) {
          if (!options.partial) { done = true; connection.destroy(); reject(new Error('The source response exceeds the size limit.')); return; }
          chunks.push(chunk.subarray(0, limit - size));
          finish(true);
          connection.destroy();
          return;
        }
        size += chunk.length;
        chunks.push(chunk);
      });
      response.on('error', error => { if (!done) reject(error); });
      response.on('end', () => finish(false));
    });
    connection.on('error', error => reject(error));
    connection.end();
  });
  if (payload.code >= 300 && payload.code < 400 && payload.location && redirects < 2) {
    const target = new URL(payload.location, url);
    if (options.token && target.origin !== url.origin) throw new Error('Authenticated sources must stay on the configured host.');
    return fetchSource(target.href, options, redirects + 1);
  }
  if (payload.code < 200 || payload.code >= 300) throw new Error('The publisher returned HTTP ' + payload.code + '.');
  return { url: url.href, body: payload.body, truncated: payload.truncated };
}

export class ProviderResponseError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super('Provider returned HTTP ' + status + (retryAfter ? '. Retry after ' + retryAfter + '.' : '.'));
  }
}

export async function providerFetch<T>(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(24000), redirect: 'error' });
  if (!response.ok) throw new ProviderResponseError(response.status, response.headers.get('retry-after'));
  return await response.json() as T;
}
