/**
 * One look for every mark (docs/architecture.md, Marks): a search result, a
 * list row and the click list show a stop with the mark the map draws, a stop
 * without coordinates dashed; a station's drawing has the ring of its marker;
 * the route spotlight and what an open stop touches dim together; and no module that draws on the map has a colour
 * of its own beside web-common's `marks/tokens`.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#marks
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ringColors, STOP_KIND } from 'gtfs-zone-web-common/gtfs/stop-markers';
import { roleOf } from 'gtfs-zone-web-common/marks/glyphs';
import { stopIcon } from 'gtfs-zone-web-common/marks/svg';
import { stopRowIcon } from 'gtfs-zone-web-common/gtfs/stop-mark';
import { routeRowIcon } from '../src/utils/entity-icons';
import { stationMarker } from '../src/utils/stop-lines';
import { stopSpotlight } from '../src/utils/stop-spotlight';
import { stopMarkPx, stopRole } from 'gtfs-zone-web-common/gtfs/stop-mark';
import { stopKind } from '../src/utils/stop-marks';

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

describe('the marker of a station in its drawing', () => {
  const route = (route_id: string, route_color: string, route_type = '1') => ({
    route_id,
    route_color,
    route_type,
  });

  it('is that of the map: each colour once, no buses beside trains', () => {
    const marker = stationMarker([
      route('R', 'DA291C'),
      route('R2', 'DA291C'),
      route('B', '003DA5'),
      route('BUS', 'FFC72C', '3'),
    ]);
    expect(ringColors(marker)).toEqual(['#003DA5', '#DA291C']);
    expect(marker.badges).toBe('B~003DA5|R~DA291C|R2~DA291C|BUS~FFC72C');
    expect(ringColors(stationMarker([]))).toEqual([]);
  });
});

describe('what is dimmed', () => {
  const input = {
    routeStops: ['P1', 'P2', 'FAR'],
    members: ['ST', 'P1', 'P2', 'E'],
    always: ['T'],
  };

  it('is what no spotlit line serves, but nothing of the open station', () => {
    expect(stopSpotlight({ ...input, touched: null })).toEqual({
      kept: ['ST', 'P1', 'P2', 'E', 'T'],
      spotlit: ['P1', 'P2', 'FAR'],
    });
    expect(
      stopSpotlight({ ...input, routeStops: [], touched: null }).spotlit
    ).toBeNull();
  });

  it('is what the open stop does not touch, inside its station only', () => {
    expect(stopSpotlight({ ...input, touched: ['P1', 'E'] })).toEqual({
      kept: ['P1', 'E', 'T'],
      spotlit: ['P1', 'E', 'FAR'],
    });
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
