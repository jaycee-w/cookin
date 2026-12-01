/**
 * The only place that knows provider URLs and how credentials are attached.
 *
 * Every model caller (chat, public research, source triage, the offline
 * benchmark) builds its requests through these helpers. A future credential
 * broker can replace this module without touching business logic.
 */
import type { ModelProvider } from '../../shared/model-catalog';

const completionUrls: Record<ModelProvider, string> = {
  deepseek: 'https://api.deepseek.com/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
};

export const researchUrls = {
  search: 'https://api.deepseek.com/v1/tools/search',
  fetch: 'https://api.deepseek.com/v1/tools/fetch',
} as const;

export function completionUrl(provider: ModelProvider) {
  return completionUrls[provider];
}

/** JSON request headers carrying the provider key. Never log the result. */
export function providerHeaders(key: string): Record<string, string> {
  return { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
}
