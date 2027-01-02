import { routeSortKey } from 'gtfs-zone-web-common/gtfs/route-sort';
import { getRouteDisplay } from './entity-display';

type Row = Record<string, string>;

/**
 * Routes as the feed orders them: by `route_sort_order`, then for those
 * without one by mode and trip count, then by name.
 */
export function sortRoutes(
  routes: readonly Row[],
  tripCount: (route_id: string) => number
): Row[] {
  return routes
    .map((route) => {
      const raw = (route.route_sort_order ?? '').trim();
      const order = raw === '' ? NaN : Number(raw);
      return {
        route,
        order: Number.isFinite(order) ? order : Infinity,
        rank: routeSortKey(route.route_type, tripCount(route.route_id ?? '')),
        name: getRouteDisplay(route).primary,
      };
    })
    .sort(
      (a, b) =>
        (a.order === b.order ? 0 : a.order - b.order) ||
        b.rank - a.rank ||
        a.name.localeCompare(b.name, undefined, { numeric: true })
    )
    .map(({ route }) => route);
}
