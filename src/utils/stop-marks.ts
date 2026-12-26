/**
 * What kind of mark a row of `stops.txt` has, for the marks the editor draws
 * itself: the diff, a stop being moved, a stop being created. How it looks is in
 * web-common's `gtfs/stop-mark` and `marks/`.
 */

import {
  StopMarkerKeys,
  type StopKind,
} from 'gtfs-zone-web-common/gtfs/stop-markers';

const keys = new StopMarkerKeys([]);

/** Without the lines of a stop, so an interchange is a station. */
export function stopKind(row: Readonly<Record<string, unknown>>): StopKind {
  return keys.marker(Number(row.location_type) || 0, !!row.parent_station).kind;
}
