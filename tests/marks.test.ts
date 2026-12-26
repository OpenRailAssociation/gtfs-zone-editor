/**
 * One look for every mark (docs/architecture.md, Marks): a search result, a
 * list row and the click list show a stop with the mark the map draws, a stop
 * without coordinates dashed; and no module that draws on the map has a colour
 * of its own beside web-common's `marks/tokens`.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#marks
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STOP_KIND } from 'gtfs-zone-web-common/gtfs/stop-markers';
import { roleOf } from 'gtfs-zone-web-common/marks/glyphs';
import { stopIcon } from 'gtfs-zone-web-common/marks/svg';
import { routeRowIcon, stopRowIcon } from '../src/utils/entity-icons';
import { stopKind, stopMarkPx, stopRole } from '../src/utils/stop-marks';

const TYPES = ['0', '1', '2', '3', '4'];
const AT = { stop_lat: '47', stop_lon: '8' };

describe('the icon of a stop', () => {
  it('is the mark of its location_type, and another for each', () => {
    const icons = TYPES.map((location_type) =>
      stopRowIcon({ ...AT, location_type })
    );
    expect(icons).toEqual(TYPES.map((type) => stopIcon(type)));
    expect(new Set(icons).size).toBe(TYPES.length);
    expect(stopRowIcon({ ...AT, location_type: '' })).toBe(icons[0]);
  });

  it('is dashed without coordinates', () => {
    expect(stopRowIcon({ location_type: '3' })).toBe(
      stopIcon('3', { located: false })
    );
  });
});

describe('the icon of a route', () => {
  it('has the colour of its line on the map', () => {
    expect(routeRowIcon('R', { route_color: 'DA291C' })).toContain('#DA291C');
    expect(routeRowIcon('R', {})).not.toBe(routeRowIcon('S', {}));
  });
});

describe('the mark of a stop', () => {
  it('has the role that lists give its location_type', () => {
    for (const location_type of TYPES) {
      const kind = stopKind({ location_type, parent_station: 'ST' });
      expect(stopRole(kind)).toBe(roleOf(location_type));
    }
  });

  it('is a platform only inside a station, and smaller there', () => {
    expect(stopKind({ location_type: '0' })).toBe(STOP_KIND.stop);
    expect(stopKind({ parent_station: 'ST' })).toBe(STOP_KIND.platform);
    expect(stopMarkPx(STOP_KIND.platform, 17)).toBeLessThan(
      stopMarkPx(STOP_KIND.stop, 17)
    );
  });
});

describe('modules that draw on the map', () => {
  it.each([
    'modules/diff-layers.ts',
    'modules/interaction-handler.ts',
    'modules/layer-manager.ts',
    'modules/map-click-chooser.ts',
    'modules/route-renderer.ts',
    'modules/search-entries.ts',
    'modules/stop-move.ts',
    'utils/diff-map-style.ts',
    'utils/entity-references.ts',
  ])('%s has no colour of its own', (file) => {
    const code = readFileSync(`src/${file}`, 'utf8')
      // What a theme colour falls back to.
      .replace(/resolveThemeColor\([^)]*\)/g, '');
    expect(code.match(/#[0-9a-f]{6}\b|\b(?:stroke|fill)-white\b/gi)).toBeNull();
  });
});
