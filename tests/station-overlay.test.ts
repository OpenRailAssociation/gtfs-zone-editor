/**
 * The diff marks of a station in its layers: the rule of the map
 * (`diff-station-marks.ts`) over places of each level. What is removed is drawn
 * where it was, on the plate of its level, and a click on it means the removed
 * row.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#station-views
 */

import { describe, expect, it } from 'vitest';
import type { StationRows } from 'gtfs-zone-web-common/gtfs/station/station-rows';
import { SPOT_ICONS } from 'gtfs-zone-web-common/marks/tokens';
import type { DiffEntry, DiffKind } from '../src/feed/feed-diff';
import {
  holdsRemoved,
  overlayOf,
  stationDiff,
} from '../src/utils/station-overlay';

const STOPS = [
  'S,47.0000,8.0000,1,,',
  'A,47.0010,8.0000,0,S,up',
  'B,47.0010,8.0010,0,S,up',
  'C,47.0010,8.0010,3,S,down',
  'D,47.0010,8.0010,3,S,down',
  'G,,,3,S,down',
];
const PATHWAYS = ['stairs,B,C,2', 'walk,A,B,1', 'gate,C,D,6', 'guess,D,G,1'];

function station(stops = STOPS, pathways = PATHWAYS): StationRows {
  const rows = stops.map((line) => {
    const [stop_id, stop_lat, stop_lon, location_type, parent, level_id] =
      line.split(',');
    return {
      stop_id,
      stop_name: stop_id,
      stop_lat,
      stop_lon,
      location_type,
      parent_station: parent,
      level_id,
    };
  });
  return {
    station: rows[0],
    stops: rows,
    levels: [
      { level_id: 'up', level_index: '0', level_name: 'Up' },
      { level_id: 'down', level_index: '-1', level_name: 'Down' },
      { level_id: 'deep', level_index: '-2', level_name: 'Deep' },
    ],
    pathways: pathways.map((line) => {
      const [pathway_id, from_stop_id, to_stop_id, pathway_mode] =
        line.split(',');
      return { pathway_id, from_stop_id, to_stop_id, pathway_mode };
    }),
  } as StationRows;
}

const entries = (
  of: Record<string, DiffKind>,
  changed: string[] = ['stop_name']
) =>
  new Map(
    Object.entries(of).map(([key, kind]): [string, DiffEntry] => [
      key,
      { kind, changed: kind === 'changed' ? changed : [], formatting: false },
    ])
  );
const without = (lines: string[], ...ids: string[]) =>
  lines.filter((line) => !ids.includes(line.split(',')[0]));

const stairs = entries({ stairs: 'removed' });

describe('the diff of a station in its layers', () => {
  it('is nothing without a difference', () => {
    const { stops, lines, stacks, extra } = stationDiff(station(), station(), {
      stops: null,
      pathways: null,
    });
    expect([stops, lines, stacks, extra.stops]).toEqual([[], [], [], []]);
  });

  it('draws a removed pathway between two levels, one spot on the map', () => {
    const diff = stationDiff(
      station(),
      station(STOPS, without(PATHWAYS, 'stairs')),
      { stops: null, pathways: stairs }
    );
    expect(diff.stacks).toEqual([]);
    expect(diff.lines).toHaveLength(1);
    const [{ sign, targets, from_stop_id, to_stop_id, mode }] = diff.lines;
    expect([sign, mode]).toEqual(['removed', '2']);
    expect(targets).toMatchObject([
      { key: 'stairs', removed: { table: 'pathways', state: 'removed' } },
    ]);
    const ends = [from_stop_id, to_stop_id].map((id) =>
      diff.extra.stops.find(({ stop_id }) => stop_id === id)
    );
    expect(ends.map((end) => end?.level_id)).toEqual(['up', 'down']);
    expect(holdsRemoved(diff, 'pathways', 'stairs')).toBe(true);
    expect(holdsRemoved(diff, 'pathways', 'walk')).toBe(false);
  });

  it('marks the icon of a gate on its level, and one that is gone beside it', () => {
    const { lines, spots, stacks } = stationDiff(station(), station(), {
      stops: null,
      pathways: entries({ gate: 'changed' }, ['length']),
    });
    expect(lines).toEqual([]);
    expect(stacks).toEqual([]);
    expect(spots).toMatchObject([
      {
        sign: 'changed',
        mode: '6',
        count: 1,
        offset: { x: 0, y: SPOT_ICONS.below.stop },
      },
    ]);
    expect(spots[0].targets).toEqual([{ table: 'pathways', key: 'gate' }]);
    const before = station(STOPS, [...PATHWAYS, 'exit,D,C,7']);
    const gone = stationDiff(before, station(), {
      stops: null,
      pathways: entries({ exit: 'removed' }),
    });
    expect(gone.spots).toMatchObject([
      {
        sign: 'removed',
        mode: '7',
        offset: { x: 25, y: SPOT_ICONS.below.stop },
      },
    ]);
    expect(holdsRemoved(gone, 'pathways', 'exit')).toBe(true);
  });

  it('has one elevator of two rows as one icon, and keeps its rows in reach', () => {
    const both = station(STOPS, [...PATHWAYS, 'up,C,D,5', 'down,D,C,5']);
    const spotsOf = (
      before: StationRows,
      now: StationRows,
      of: Record<string, DiffKind>
    ) =>
      stationDiff(before, now, {
        stops: null,
        pathways: entries(of, ['length']),
      }).spots.map(({ sign, count, targets }) => [
        sign,
        count,
        targets.map(({ key, removed }) => (removed ? `-${key}` : key)),
      ]);
    expect(spotsOf(both, both, { up: 'changed' })).toEqual([
      ['changed', 1, ['up']],
    ]);
    expect(spotsOf(station(), both, { up: 'added', down: 'added' })).toEqual([
      ['added', 1, ['down', 'up']],
    ]);
    expect(
      spotsOf(both, station(), { up: 'removed', down: 'removed' })
    ).toEqual([['removed', 1, ['-down', '-up']]]);
    const one = station(STOPS, [...PATHWAYS, 'up,C,D,5']);
    expect(spotsOf(both, one, { down: 'removed' })).toEqual([
      ['changed', 1, ['up', '-down']],
    ]);
  });

  it('keeps the plate of a level that is gone, and the place of a moved stop', () => {
    const before = station([
      ...STOPS.map((line) => line.replace('A,47.0010', 'A,47.0020')),
      'X,47.0010,8.0020,3,S,deep',
    ]);
    const now = station();
    now.levels = now.levels.slice(0, 2);
    const { stops, extra } = stationDiff(before, now, {
      stops: entries({ X: 'removed', A: 'changed' }, ['stop_lat']),
      pathways: null,
    });
    expect(
      stops.map(({ sign, stop_id, movedTo }) => [sign, stop_id, movedTo])
    ).toEqual([
      ['removed', 'reference:X', undefined],
      ['changed', 'A', undefined],
      ['changed', 'reference:A', 'A'],
    ]);
    expect(extra.levels.map(({ level_index }) => level_index)).toEqual(['-2']);
    const old = extra.stops.find(({ stop_id }) => stop_id === 'reference:A')!;
    expect(Number(old.stop_lat)).toBeCloseTo(47.002, 6);
    expect(old.level_id).toBe('up');
  });

  it('keeps an unchanged line unmarked when a guess beside it moves', () => {
    const { lines } = stationDiff(
      station([...STOPS, 'H,,,3,S,down'], [...PATHWAYS, 'h,G,H,1', 'h2,H,D,1']),
      station(),
      { stops: null, pathways: entries({ h: 'removed', h2: 'removed' }) }
    );
    expect(lines.map(({ sign, targets }) => [sign, targets[0].key])).toEqual([
      ['removed', 'h'],
      ['removed', 'h2'],
    ]);
  });

  it('has the colours of the theme, fades what is not open and names on demand', () => {
    const diff = stationDiff(station(), station(), {
      stops: entries({ A: 'changed' }),
      pathways: entries({ walk: 'changed', guess: 'changed' }),
    });
    const colors = { added: '#00ff00', changed: '#ffaa00', removed: '#ff0000' };
    const shown = (key: string, labels = false) =>
      overlayOf(diff, colors, { focus: { table: 'stops', key }, labels });
    const faded = (key: string) =>
      shown(key).lines.map(({ isFaded }) => isFaded);
    expect(faded('S')).toEqual([false, false]);
    expect(faded('A').sort()).toEqual([false, true]);
    expect(shown('S').stops[0]).toMatchObject({ color: '#ffaa00' });
    expect(shown('S').stops[0].label).toBeUndefined();
    expect(shown('S', true).stops[0].label).toBe('A');
  });
});
