import { isIP } from 'node:net';
import { z } from 'zod';
import type { Evidence, EvidenceInput } from '../../shared/decision-schema';
import { providerFetch } from '../infrastructure/source-network';
import { parsePublishedAt } from '../evidence/evidence-store';
import { providerHeaders, researchUrls } from '../models/model-transport';

const searchResponse = z.object({ results: z.array(z.object({
  title: z.string(), url: z.string(), content: z.string().nullish(), date: z.string().nullish(),
})) });

function publicUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(url.hostname) ||
        /(^|\.)(localhost|local|internal)$/.test(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}

/**
 * Public research fallback: at most two search queries, each with three results.
 * `onBilledCall` runs after every successful (billed) search or fetch call so the
 * caller can meter it against the same logical AI turn.
 */
export async function searchPublicEvidence(queries: string[], key: string, options: {
  signal?: AbortSignal; request?: typeof providerFetch; persist: (input: EvidenceInput) => Promise<Evidence>;
  onBilledCall?: (kind: 'search' | 'fetch') => void;
}) {
  const request = options.request ?? providerFetch;
  const evidence: Evidence[] = [];
  const seen = new Set<string>();
  for (const query of queries.slice(0, 2)) {
    const raw = await request(researchUrls.search, {
      method: 'POST', signal: options.signal,
      headers: providerHeaders(key),
      // Search receives a public research query, never the uploaded documents or chat payload.
      body: JSON.stringify({ query, count: 3, need_content: true }),
    });
    options.onBilledCall?.('search');
    for (const result of searchResponse.parse(raw).results.slice(0, 3)) {
      const url = publicUrl(result.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      let content = result.content?.trim() ?? '';
      if (content.length < 80 && evidence.length < 2) {
        try {
          const fetched = await request(researchUrls.fetch, {
            method: 'POST', signal: options.signal, headers: providerHeaders(key), body: JSON.stringify({ url }),
          });
          options.onBilledCall?.('fetch');
          const page = z.object({ content: z.string() }).parse(fetched);
          content = page.content.trim();
        } catch { /* An unavailable page remains discovery metadata and cannot support a forecast. */ }
      }
      if (content.length < 80) continue;
      evidence.push(await options.persist({
        title: result.title.slice(0, 240) || new URL(url).hostname, origin: url, sourceKey: 'public-research:' + url,
        kind: 'market', coverage: 'excerpt', modelAllowed: true,
        publishedAt: parsePublishedAt(result.date) ?? undefined,
        excerpts: [{ locator: 'Public page text · retrieved ' + new Date().toISOString().slice(0, 10), text: content.slice(0, 4500) }],
      }));
    }
  }
  return evidence;
}
