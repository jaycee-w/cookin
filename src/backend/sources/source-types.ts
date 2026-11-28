import type { SourceFormat, SourceKind } from '../../shared/watch-schema';
import type { SourceCoverage } from '../../shared/source-health';
import type { PageFetcher } from '../infrastructure/source-network';

/** A `watches` row: one source the workspace follows. */
export type Watch = {
  id: string;
  workspace_id: string;
  connection_id: string | null;
  title: string;
  /** `sample` is the fictional demo feed. */
  kind: SourceKind | 'sample';
  format: SourceFormat;
  locator: string;
  topics: string[];
  cadence: 'daily' | 'weekly';
  active: boolean;
  analysis_allowed: boolean;
  status: string;
  last_error: string | null;
  failure_count: number;
  next_refresh_at: Date;
  last_checked_at: Date | null;
  last_success_at: Date | null;
  latest_item_at: Date | null;
  item_count: number;
  new_item_count: number;
  coverage: SourceCoverage | null;
};

/** What adapters may use to read the network. Tests pass a fake `fetchPage`. */
export type AdapterContext = {
  fetchPage: PageFetcher;
  /** Hosts this workspace admitted, on top of the global allowlist. */
  hosts: string[];
};
