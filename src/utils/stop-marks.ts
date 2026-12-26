/**
 * What kind of mark a row of `stops.txt` has and how large the map draws it,
 * for the marks the editor draws itself: the diff, a stop being moved, a stop
 * being created. The shapes and sizes are those of web-common's `marks/`.
 */

import {
  STOP_KIND,
  StopMarkerKeys,
  type StopKind,
} from 'gtfs-zone-web-common/gtfs/stop-markers';
import type { NodeRole } from 'gtfs-zone-web-common/marks/glyphs';
import {
  INSIDE_PX,
  INTERCHANGE_PX,
  NODE,
  STOP_SHARE,
  atZoom,
} from 'gtfs-zone-web-common/marks/tokens';

/** Less than this and the colour inside a mark cannot be told. */
const MARK_MIN_PX = 14;

const keys = new StopMarkerKeys([]);

/** Without the lines of a stop, so an interchange is a station. */
export function stopKind(row: Readonly<Record<string, unknown>>): StopKind {
  return keys.marker(Number(row.location_type) || 0, !!row.parent_station).kind;
}

export function stopRole(kind: StopKind): NodeRole {
  switch (kind) {
    case STOP_KIND.station:
    case STOP_KIND.interchange:
      return 'station';
    case STOP_KIND.entrance:
      return 'entrance';
    case STOP_KIND.node:
      return 'node';
    case STOP_KIND.boardingArea:
      return 'boarding';
    default:
      return 'stop';
  }
}

/**
 * Diameter in px across the edge. A station is as large as an interchange, so
 * that its mark covers what the map draws whichever of the two it is.
 */
export function stopMarkPx(kind: StopKind, zoom: number): number {
  const across = atZoom(INTERCHANGE_PX, zoom) * (NODE.edge / NODE.outline);
  const size = {
    stop: across * STOP_SHARE,
    station: across,
    entrance: atZoom(INSIDE_PX.entrance, zoom),
    node: atZoom(INSIDE_PX.node, zoom),
    boarding: atZoom(INSIDE_PX.platform, zoom),
    unlocated: atZoom(INSIDE_PX.platform, zoom),
  }[stopRole(kind)];
  return Math.max(
    MARK_MIN_PX,
    kind === STOP_KIND.platform ? atZoom(INSIDE_PX.platform, zoom) : size
  );
}
