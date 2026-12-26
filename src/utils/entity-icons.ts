/**
 * The icon of a route in a list, a search result or a picker, in the colour the
 * map draws its line with. Those of stops are web-common's `gtfs/stop-mark`.
 */

import { routeColor } from 'gtfs-zone-web-common/gtfs/route-colors';
import { routeMarker } from 'gtfs-zone-web-common/ui/search-controller';

type Row = Readonly<Record<string, unknown>>;

export function routeRowIcon(
  route_id: string,
  row: Row | null | undefined
): string {
  return routeMarker(
    routeColor(route_id, row?.route_color as string | undefined)
  );
}
