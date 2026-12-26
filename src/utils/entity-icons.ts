/**
 * The icon of an entity in a list, a search result or a picker: the mark the
 * map draws it with. They come from web-common's `marks/svg`.
 */

import { hasValidCoords } from 'gtfs-zone-web-common/gtfs/stop-coords';
import { routeColor } from 'gtfs-zone-web-common/gtfs/route-colors';
import { stopIcon } from 'gtfs-zone-web-common/marks/svg';
import { routeMarker } from 'gtfs-zone-web-common/ui/search-controller';

type Row = Readonly<Record<string, unknown>>;

/** A feed has far more stops than kinds of them. */
const stopIcons = new Map<string, string>();

export function stopRowIcon(row: Row): string {
  const type = String(row.location_type || '0');
  const located = hasValidCoords(row);
  const key = `${type}|${located}`;
  let icon = stopIcons.get(key);
  if (icon === undefined) {
    icon = stopIcon(type, { located });
    stopIcons.set(key, icon);
  }
  return icon;
}

export function routeRowIcon(
  route_id: string,
  row: Row | null | undefined
): string {
  return routeMarker(
    routeColor(route_id, row?.route_color as string | undefined)
  );
}
