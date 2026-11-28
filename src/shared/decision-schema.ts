import { z } from 'zod';
import { forecastProvenance } from './forecast-provenance';

export const id = z.uuid();
const label = z.string().trim().min(1).max(120);
const amount = z.number().finite().min(-1e12).max(1e12);
export const assumption = z.object({
  low: amount,
  likely: amount,
  high: amount,
  risk: z.number().min(0).max(100),
}).refine(a => a.low <= a.likely && a.likely <= a.high, {
  message: 'Use a low, most likely, and high value in ascending order.',
});
export const option = z.object({
  id,
  name: label,
  description: z.string().trim().max(1200),
  assumption,
});
export const decisionInput = z.object({
  question: z.string().trim().min(4).max(240),
  topic: z.string().trim().max(120),
  metric: label,
  unit: label,
  baseline: amount,
  monthlyTrend: amount,
  target: amount,
  direction: z.enum(['higher', 'lower']),
  horizon: z.number().int().min(1).max(24),
  options: z.array(option).min(2).max(4),
  evidenceIds: z.array(id).max(24),
  provenance: forecastProvenance.optional(),
}).refine(d => new Set(d.options.map(o => o.id)).size === d.options.length, {
  message: 'Each option must have a distinct identifier.',
});

export const modelOutput = z.object({
  options: z.array(z.object({
    optionId: id,
    assumption: assumption.nullable(),
    rationale: z.string().max(800),
    citations: z.array(id).max(6),
  })).min(2).max(4),
  gaps: z.array(z.string().max(300)).max(8),
});

export const evidenceInput = z.object({
  title: z.string().trim().min(1).max(240),
  origin: z.string().trim().max(700),
  sourceKey: z.string().max(700),
  kind: z.enum(['internal', 'market']),
  coverage: z.enum(['metadata', 'excerpt', 'transcript', 'rows']),
  publishedAt: z.iso.datetime().nullable().optional(),
  transcriptUrl: z.url({ protocol: /^https$/ }).max(700).optional(),
  excerpts: z.array(z.object({
    locator: z.string().max(240),
    text: z.string().trim().min(1).max(4500),
  })).max(80),
  modelAllowed: z.boolean().default(false),
});

export const chartPreset = z.object({
  title: z.string().trim().max(120),
  view: z.enum(['trend', 'comparison']),
  colors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).length(4),
  markers: z.array(z.enum(['circle', 'square', 'diamond', 'triangle-up'])).length(4),
});
export const defaultChart = {
  title: '',
  view: 'trend',
  colors: ['#1d7f80', '#c46a1b', '#5b4fc4', '#b0306a'], // the four data colors (tokens.css)
  markers: ['circle', 'diamond', 'square', 'triangle-up'],
} satisfies ChartPreset;

export type DecisionInput = z.infer<typeof decisionInput>;
export type Assumption = z.infer<typeof assumption>;
export type Assessment = z.infer<typeof modelOutput>;
export type EvidenceInput = z.infer<typeof evidenceInput>;
export type ChartPreset = z.infer<typeof chartPreset>;
export type Evidence = EvidenceInput & { id: string; imported_at: string };
