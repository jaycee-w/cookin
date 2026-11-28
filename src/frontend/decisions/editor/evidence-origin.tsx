import type { Evidence } from '@/shared/decision-schema';
import { External } from '@/frontend/common/icons';

/** A link to the original for web evidence; otherwise the stated origin. */
export const evidenceOrigin = (item: Evidence) => item.origin.startsWith('https://')
  ? <a href={item.origin} target="_blank" rel="noreferrer">Open original <External size={12} /></a> : <span>{item.origin}</span>;

export const runDate = (value: Date | string) => new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
