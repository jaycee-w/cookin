import type { Source, SourceSet } from '@/backend/sources/source-library';
import type { Update } from '@/backend/sources/update-inbox';
import type { DecisionCheck } from '@/backend/sources/source-refresh';
import type { Connection } from '@/backend/integrations/provider-connections';
import type { PendingWatch, SourceFormat, WatchDraft } from '@/shared/watch-schema';

export type { DecisionCheck, Source, SourceSet, Update };
export type ConnectionOption = Pick<Connection, 'id' | 'label' | 'provider'>;
export type DecisionOption = { id: string; title: string };

/**
 * A follow staged before the decision is saved. `save-preview` applies the
 * plan: link an existing source, follow a collection, or create a new source.
 */
export type StagedWatch = Pick<WatchDraft, 'title' | 'locator' | 'cadence' | 'topics' | 'active'> & {
  key: string;
  plan: PendingWatch;
  sourceKind: Source['kind'] | 'set';
};

export const formatLabels: Record<SourceFormat, string> = {
  news: 'News', podcast: 'Podcast', video: 'YouTube', event: 'Event', social: 'Social', data: 'Data feed',
};

export const shortDate = (value: Date | string | null | undefined) =>
  value ? new Date(value).toISOString().slice(0, 10) : '';

export const dateTime = (value: Date | string | null | undefined) =>
  value ? new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '';

export const topicList = (value: string) => value.split(',').map(topic => topic.trim()).filter(Boolean).slice(0, 10);
