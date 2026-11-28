import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import ipaddr from 'ipaddr.js';

const publisherHosts = [
  'www.anthropic.com', 'anthropic.com', 'techcrunch.com', 'www.technologyreview.com',
  'allin.com', 'www.allin.com', 'allinchamathjason.libsyn.com', 'rss.libsyn.com',
  'medium.com', 'www.nvidia.com', 'public.api.bsky.app',
];

export function allowedHosts() {
  return [...publisherHosts, ...(process.env.COOKIN_SOURCE_HOSTS ?? '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean)];
}

export async function publicAddress(host: string) {
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => ipaddr.process(address).range() !== 'unicast')) {
    throw new Error('The source must resolve to a public network address.');
  }
  return addresses.find(address => address.family === 4) ?? addresses[0];
}

export async function sourcePage(address: string, token?: string, redirects = 0): Promise<{ url: string; body: string }> {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowedHosts().includes(url.hostname)) {
    throw new Error('Use an HTTPS URL on an approved source host.');
  }
  const destination = await publicAddress(url.hostname);
  const payload = await new Promise<{ code: number; location?: string; body: string }>((resolve, reject) => {
    // Connect to the address we validated and verify TLS against the original hostname.
    const connection = request({
      hostname: destination.address,
      port: 443,
      servername: url.hostname,
      path: url.pathname + url.search,
      signal: AbortSignal.timeout(7000),
      headers: { Host: url.hostname, 'User-Agent': 'Cookin source reader', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    }, response => {
      let size = 0;
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 1_500_000) { connection.destroy(new Error('The source response exceeds the size limit.')); return; }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve({ code: response.statusCode ?? 0, location: response.headers.location, body: Buffer.concat(chunks).toString('utf8') }));
    });
    connection.on('error', reject);
    connection.end();
  });
  if (payload.code >= 300 && payload.code < 400 && payload.location && redirects < 2) {
    const target = new URL(payload.location, url);
    if (token && target.origin !== url.origin) throw new Error('Authenticated sources must stay on the configured host.');
    return sourcePage(target.href, token, redirects + 1);
  }
  if (payload.code < 200 || payload.code >= 300) throw new Error('The publisher returned HTTP ' + payload.code + '.');
  return { url: url.href, body: payload.body };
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
