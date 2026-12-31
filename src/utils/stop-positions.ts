import type { FeedEditEvent } from '../feed/editor-feed';
import { writesColumns, type ColumnSources } from '../feed/patch-build';

/** What web-common's `buildStopCoordResolver` reads. */
const SOURCES: ColumnSources = {
  stops: ['stop_id', 'stop_lat', 'stop_lon', 'parent_station'],
  pathways: ['from_stop_id', 'to_stop_id'],
};

/**
 * Whether an edit can change where a stop is drawn. Placing the stops without
 * coordinates takes a few hundred milliseconds on a feed with many stations.
 */
export function movesStops(
  e: Pick<FeedEditEvent, 'tables' | 'patch'>
): boolean {
  return writesColumns(e, SOURCES);
}
