/**
 * Provider tariff used for spend estimates and reservations.
 *
 * Rates are USD per 1M tokens from DeepSeek's published pricing (checked
 * 2026-11-27). Off-peak is half of peak; peak is 01:00–04:00 and 06:00–10:00
 * UTC, Monday–Friday. Provider invoices remain the accounting reference: these
 * numbers drive Cookin's own allowance checks, not billing.
 */
export const tariffVersion = 'deepseek-2026-11-27';

type Rates = { input: number; cachedInput: number; output: number };

const peakRates: Record<string, Rates> = {
  'deepseek-v4-pro': { input: 1.32, cachedInput: 0.044, output: 3.96 },
  'deepseek-flash': { input: 0.30, cachedInput: 0.006, output: 1.20 },
  // Groq is only used with a workspace's own key; keep its flat estimate.
  'openai/gpt-oss-120b': { input: 0.15, cachedInput: 0.075, output: 0.60 },
};

/** Search and Fetch tools: USD 0.75 per 1,000 successful calls. */
export const toolCallUsd = 0.00075;

export function isPeak(at = new Date()) {
  const day = at.getUTCDay();
  const hour = at.getUTCHours();
  return day >= 1 && day <= 5 && ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

function ratesFor(model: string, at: Date, forcePeak = false) {
  const rates = peakRates[model] ?? peakRates['deepseek-v4-pro']; // Unknown models are priced conservatively.
  const factor = forcePeak || isPeak(at) || model === 'openai/gpt-oss-120b' ? 1 : 0.5;
  return { input: rates.input * factor, cachedInput: rates.cachedInput * factor, output: rates.output * factor };
}

export type TokenUsage = { inputTokens: number; cachedTokens: number; outputTokens: number };

/** Estimated USD cost of one completion's actual usage. */
export function completionUsd(model: string, usage: TokenUsage, at = new Date()) {
  const rates = ratesFor(model, at);
  const uncached = Math.max(0, usage.inputTokens - usage.cachedTokens);
  return (uncached * rates.input + usage.cachedTokens * rates.cachedInput + usage.outputTokens * rates.output) / 1e6;
}

/**
 * Conservative reservation for a logical turn, always at peak rates.
 * `promptChars` is the size of the bounded prompt; three characters per token
 * over-estimates typical English/JSON text, so the reservation errs high.
 */
export function reservationUsd(options: {
  model: string; promptChars: number; maxOutputTokens: number; completions: number; toolCalls: number;
}) {
  const rates = ratesFor(options.model, new Date(), true);
  const inputTokens = Math.ceil(options.promptChars / 3);
  const perCompletion = (inputTokens * rates.input + options.maxOutputTokens * rates.output) / 1e6;
  return perCompletion * options.completions + options.toolCalls * toolCallUsd;
}

export const microUsd = (usd: number) => Math.ceil(usd * 1e6);
