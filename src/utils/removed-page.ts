/**
 * Which pages fall back to an entity's removed page (ADR 0001) when their
 * row is not in the live feed. Kept free of the feed so the routing decision
 * can be tested alone.
 */

import type { PageLocation } from '../types/page-state';
import { GTFS_TABLES } from '../types/gtfs';

/** The store table and entry key a page shows as removed, or null. */
export function removedPageTarget(
  state: PageLocation
): { table: string; key: string } | null {
  switch (state.type) {
    case 'agency':
      return { table: 'agency', key: state.agency_id };
    case 'route':
      return { table: 'routes', key: state.route_id };
    case 'stop':
      return { table: 'stops', key: state.stop_id };
    case 'service':
      return { table: 'calendar', key: state.service_id };
    case 'pathway':
      return { table: 'pathways', key: state.pathway_id };
    case 'zone':
      return { table: GTFS_TABLES.LOCATIONS_GEOJSON, key: state.location_id };
    case 'location_group':
      return { table: 'location_groups', key: state.location_group_id };
    case 'shape':
      return { table: 'shapes', key: state.shape_id };
    case 'home':
    case 'removed':
      return null;
  }
}

/**
 * Whether a page restored from the hash is kept rather than sent home. With
 * diff mode asked for, a page whose row is missing may be one only the
 * reference has; the reference opens after this check, so the page is kept
 * and shows its removed page, or not found, once it does.
 */
export function keepRestoredPage(
  state: PageLocation,
  rowExists: boolean,
  diffAsked: boolean
): boolean {
  return rowExists || (diffAsked && removedPageTarget(state) !== null);
}
