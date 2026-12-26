/** The lines at a stop as its marker shows them, on the map and in a drawing. */

import {
  routeColor,
  routeTextColor,
} from 'gtfs-zone-web-common/gtfs/route-colors';
import {
  ringColors,
  StopMarkerKeys,
  stopLine,
  type StopLine,
} from 'gtfs-zone-web-common/gtfs/stop-markers';

/** A route as a line, coloured as the map draws it. */
export function routeStopLine(
  route: Readonly<Record<string, string>>
): StopLine {
  const color = routeColor(route.route_id, route.route_color);
  return stopLine({
    id: route.route_id,
    short_name: route.route_short_name,
    long_name: route.route_long_name,
    color,
    text_color: routeTextColor(color, route.route_text_color),
    type: parseInt(route.route_type, 10),
    sort_order: route.route_sort_order,
  });
}

/** The colours of the ring of a station that these routes stop at. */
export function stationRing(
  routes: readonly Readonly<Record<string, string>>[]
): string[] {
  const markers = new StopMarkerKeys(
    routes.map((route) => [route.route_id, routeStopLine(route)] as const)
  );
  const route_ids = routes.map(({ route_id }) => route_id);
  return ringColors(markers.marker(1, false, route_ids));
}
