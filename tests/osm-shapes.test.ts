/**
 * OSM shapes under an open station: nothing is asked for while they are off, the
 * switch is remembered, they follow the rows of the station that is open and of
 * no other, and a load that fails leaves the station as it is with one notice.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0003-osm-shapes.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OsmCells } from 'gtfs-zone-web-common/gtfs/station/osm-cells';
import type { StationRows } from 'gtfs-zone-web-common/gtfs/station/station-rows';
import { OsmShapes } from '../src/modules/osm-shapes';

const LON = 7.43;
const LAT = 46.95;

/** A station with one platform, `east` degrees from the first cell's middle. */
function rows(
  stop: Partial<{ east: number; level_id: string; stop_id: string }> = {}
): StationRows {
  const { east = 0, level_id = 'low', stop_id = 'P1' } = stop;
  const station = {
    stop_id: 'S',
    location_type: '1',
    stop_lat: String(LAT),
    stop_lon: String(LON),
  };
  return {
    station,
    stops: [
      station,
      {
        stop_id,
        location_type: '0',
        parent_station: 'S',
        level_id,
        stop_lat: String(LAT),
        stop_lon: String(LON + east),
      },
    ],
    levels: [
      { level_id: 'low', level_index: '-1' },
      { level_id: 'deep', level_index: '-2' },
    ],
    pathways: [],
  } as unknown as StationRows;
}

/** An invented platform for `P1`, in the cell that is `east` cells further. */
const platform = (east: number) => {
  const lon = LON + east * 0.02;
  return {
    id: `way/${east}`,
    geometry: {
      type: 'LineString',
      coordinates: [
        [lon, LAT],
        [lon + 0.0001, LAT],
      ],
    },
    properties: { railway: 'platform', ref: 'P1' },
  };
};
const CELLS: Record<string, object> = {
  'index.json': { regions: { here: ['371_2347', '372_2347'] } },
  'here/371_2347.json': { features: [platform(0)] },
  'here/372_2347.json': { features: [platform(1)] },
};

/** Files that answer at once, unless `held`, and fail while `isDown`. */
function server() {
  const asked: string[] = [];
  const held: Array<() => void> = [];
  const state = { isDown: false, isHeld: false };
  const cells = new OsmCells('https://cells.test/', async (url) => {
    const path = String(url).split('osm-cells/')[1];
    asked.push(path);
    if (state.isHeld) {
      await new Promise<void>((resolve) => held.push(resolve));
    }
    return state.isDown
      ? new Response('', { status: 503 })
      : new Response(JSON.stringify({ schemaVersion: 1, ...CELLS[path] }));
  });
  return { asked, held, state, cells };
}

function open(cells: OsmCells) {
  const hooks = { onChange: vi.fn(), onFailed: vi.fn() };
  return { osm: new OsmShapes(cells, hooks), ...hooks };
}

/** Every answer that is not held has come. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

const drawn = (osm: OsmShapes, key: number, at: StationRows) =>
  osm.at(key, at)?.shapes.map(({ id, levels }) => [id, ...levels]);

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the switch', () => {
  it('is off at first, and nothing is asked for until it is on', async () => {
    const { asked, cells } = server();
    const { osm } = open(cells);
    expect(osm.isOn).toBe(false);
    expect(osm.at(1, rows())).toBeNull();
    expect(osm.at(2, rows())).toBeNull();
    await settled();
    expect(asked).toEqual([]);

    osm.setOn(true);
    osm.at(2, rows());
    await settled();
    expect(asked).toEqual(['index.json', 'here/371_2347.json']);

    osm.setOn(false);
    const other = rows({ east: 0.02 });
    expect(osm.at(2, other)).toBeNull();
    await settled();
    expect(asked).toHaveLength(2);
  });

  it('is remembered, on and off', () => {
    const { cells } = server();
    for (const on of [true, false]) {
      open(cells).osm.setOn(on);
      expect(open(cells).osm.isOn).toBe(on);
    }
  });

  it('works for as long as the page is open without storage', () => {
    vi.stubGlobal('localStorage', undefined);
    const { osm } = open(server().cells);
    expect(osm.isOn).toBe(false);
    osm.setOn(true);
    expect(osm.isOn).toBe(true);
  });
});

describe('the shapes', () => {
  it('follow a changed level, a moved and a renamed stop', async () => {
    const { asked, cells } = server();
    const { osm, onChange } = open(cells);
    osm.setOn(true);
    const steps: Array<[StationRows, unknown[]]> = [
      [rows(), [['way/0', -1]]],
      [rows({ level_id: 'deep' }), [['way/0', -2]]],
      [rows({ stop_id: 'other' }), [['way/0']]],
      // The station's own point does not count beside a placed stop.
      [rows({ east: 0.02 }), [['way/1', -1]]],
      [rows(), [['way/0', -1]]],
    ];
    for (const [at, expected] of steps) {
      osm.at(1, at);
      await settled();
      expect(drawn(osm, 1, at)).toEqual(expected);
    }
    expect(onChange).toHaveBeenCalledTimes(steps.length);
    expect(asked).toEqual([
      'index.json',
      'here/371_2347.json',
      'here/372_2347.json',
    ]);
  });

  it('stay while what an edit needs is on its way', async () => {
    const { held, state, cells } = server();
    const { osm } = open(cells);
    osm.setOn(true);
    osm.at(1, rows());
    await settled();
    state.isHeld = true;
    const moved = rows({ east: 0.02 });
    expect(drawn(osm, 1, moved)).toEqual([['way/0', -1]]);
    await settled();
    held.forEach((go) => go());
    await settled();
    expect(drawn(osm, 1, moved)).toEqual([['way/1', -1]]);
  });

  it('of a station that was left are never drawn', async () => {
    const { held, state, cells } = server();
    const { osm, onChange, onFailed } = open(cells);
    osm.setOn(true);
    state.isHeld = true;
    osm.at(1, rows());
    await settled();
    expect(osm.at(2, rows({ east: 5 }))).toBeNull();
    osm.at(2, null);
    held.forEach((go) => go());
    await settled();
    expect(onChange).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });
});

describe('a load that fails', () => {
  it('says so once, and is tried again with the next station', async () => {
    const { state, cells } = server();
    const { osm, onChange, onFailed } = open(cells);
    osm.setOn(true);
    state.isDown = true;
    for (const key of [1, 2, 3]) {
      expect(osm.at(key, rows())).toBeNull();
      await settled();
    }
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();

    state.isDown = false;
    const at = rows();
    osm.at(4, at);
    await settled();
    expect(drawn(osm, 4, at)).toEqual([['way/0', -1]]);
  });

  it('keeps what is there up to date with the rows', async () => {
    const { state, cells } = server();
    const { osm, onFailed } = open(cells);
    osm.setOn(true);
    osm.at(1, rows());
    await settled();
    state.isDown = true;
    const far = rows({ east: 0.02 });
    osm.at(1, far);
    await settled();
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(drawn(osm, 1, far)).toEqual([]);
  });
});
