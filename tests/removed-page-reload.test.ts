/**
 * Diff mode: a reload on the URL of a row that only the diff reference has
 * keeps the page instead of falling back to home, for every page kind with a
 * removed page, so the page can show it once the reference opens. Without
 * `diff=1` a missing row still sends the page home.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { describe, expect, it } from 'vitest';
import type { PageLocation } from '../src/types/page-state';
import { keepRestoredPage, removedPageTarget } from '../src/utils/removed-page';

const PAGES: [PageLocation, string][] = [
  [{ type: 'agency', agency_id: 'A' }, 'agency'],
  [{ type: 'route', route_id: 'A' }, 'routes'],
  [{ type: 'stop', stop_id: 'A' }, 'stops'],
  [{ type: 'service', service_id: 'A' }, 'calendar'],
  [{ type: 'pathway', pathway_id: 'A' }, 'pathways'],
  [{ type: 'zone', location_id: 'A' }, 'locations.geojson'],
  [{ type: 'location_group', location_group_id: 'A' }, 'location_groups'],
  [{ type: 'shape', shape_id: 'A' }, 'shapes'],
];

describe('removed page on reload', () => {
  it.each(PAGES)('maps a %o page to its removed entry', (state, table) => {
    expect(removedPageTarget(state)).toEqual({ table, key: 'A' });
  });

  it.each(PAGES)(
    'keeps a missing %o page with diff mode asked for',
    (state) => {
      expect(keepRestoredPage(state, false, true)).toBe(true);
    }
  );

  it.each(PAGES)('sends a missing %o page home without diff mode', (state) => {
    expect(keepRestoredPage(state, false, false)).toBe(false);
  });

  it('keeps a page whose row is live', () => {
    expect(
      keepRestoredPage({ type: 'route', route_id: 'A' }, true, false)
    ).toBe(true);
  });

  it('has no removed page for home or a removed page', () => {
    expect(removedPageTarget({ type: 'home' })).toBeNull();
    expect(
      removedPageTarget({ type: 'removed', table: 'routes', key: 'A' })
    ).toBeNull();
  });
});
