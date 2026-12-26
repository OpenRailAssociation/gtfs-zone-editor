/**
 * A click that means several things (docs/architecture.md, Clicks on the
 * map): a badge gives all its stops and pathways, a shared line all its rows, a
 * line of one pathway that pathway, and of several lines the nearest counts. A
 * stop wins over a line only where its marker is hit, stops count together only
 * when drawn on one spot, and a plain stop stays alone. The list names each entry by kind, level and where it goes, has one entry
 * for both directions of a connection, and gets headings once it is long.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#clicks-on-the-map
 */

import { describe, expect, it } from 'vitest';
import { Point, type Map as MapLibreMap } from 'maplibre-gl';
import { STOP_KIND } from 'gtfs-zone-web-common/gtfs/stop-markers';
import {
  choiceOptions,
  chooseTarget,
  clickTargetsAt,
  type ChoiceLookup,
  type ClickTarget,
} from '../src/modules/map-click-chooser';

import type { EditorFeed } from '../src/feed/editor-feed';

type Props = Record<string, unknown>;

type At = [Props, number, number] | [Props, [number, number][]];

/** A map whose coordinates are pixels, with these features at every click. */
function mapWith(layers: Record<string, At[]>) {
  return {
    getZoom: () => 17,
    getLayer: (id: string) => id in layers || undefined,
    project: ([x, y]: [number, number]) => new Point(x, y),
    queryRenderedFeatures: (_: Point, { layers: [id] }: { layers: string[] }) =>
      layers[id].map(([properties, x, y]) => ({
        properties,
        geometry: Array.isArray(x)
          ? { type: 'LineString', coordinates: x }
          : { type: 'Point', coordinates: [x, y] },
      })),
  } as unknown as MapLibreMap;
}

const click = new Point(0, 0);
const keys = (map: MapLibreMap) =>
  clickTargetsAt(map, click).map(({ table, key }) => `${table}:${key}`);
const diffStop = (key: string, state: string) => ({
  table: 'stops',
  key,
  state,
  side: state === 'removed' ? 'reference' : 'live',
  formatting: false,
});

describe('what a click means', () => {
  it('is all a badge holds, before the stops under it', () => {
    const map = mapWith({
      'station-stacks': [
        [{ stop_ids: '["A","B"]', pathway_ids: '["P"]' }, 0, 0],
      ],
      'stops-clickarea': [[{ stop_id: 'A' }, 0, 0]],
    });
    expect(keys(map)).toEqual(['stops:A', 'stops:B', 'pathways:P']);
  });

  it('is every stop on the spot of the topmost, once, and no neighbour', () => {
    const map = mapWith({
      'stops-clickarea': [
        [{ stop_id: 'A' }, 10, 10],
        [{ stop_id: 'B' }, 11, 10],
        [{ stop_id: 'A' }, 10, 10],
        [{ stop_id: 'NEAR' }, 14, 10],
      ],
    });
    expect(keys(map)).toEqual(['stops:A', 'stops:B']);
  });

  /** A line of these pathways, `y` px below the click. */
  const line = (ids: string[], y: number, more: Props = {}): At => [
    {
      pathway_ids: JSON.stringify(ids),
      stop_ids: '["END1","END2"]',
      count: 1,
      ...more,
    },
    [
      [-30, y],
      [50, y],
    ],
  ];
  const lines = (...features: At[]) =>
    mapWith({ 'pathways-clickarea': features });

  it('is the one pathway of a line', () => {
    expect(keys(lines(line(['P'], 3)))).toEqual(['pathways:P']);
  });

  it.each(['pathways-icons', 'pathways-arrows'])(
    'is the pathway of a mark, whatever line is nearer: %s',
    (layer) => {
      const map = mapWith({
        [layer]: [line(['P'], 6)],
        'pathways-clickarea': [line(['NEARER'], 1), line(['P'], 6)],
      });
      expect(keys(map)).toEqual(['pathways:P']);
    }
  );

  it('is the direction that leaves from the nearer end', () => {
    const map = lines(line(['THERE', 'BACK'], 0));
    const at = (x: number) =>
      clickTargetsAt(map, new Point(x, 0)).map(({ key }) => key);
    expect(at(-20)).toEqual(['THERE']);
    expect(at(40)).toEqual(['BACK']);
  });

  it('is every row of a line that several pathways share', () => {
    expect(keys(lines(line(['P1', 'P2', 'P3'], 0, { count: 3 })))).toEqual([
      'pathways:P1',
      'pathways:P2',
      'pathways:P3',
    ]);
  });

  it('is the nearer of two bowed lines, or both where they are too close', () => {
    const pair = (y1: number, y2: number) =>
      lines(
        line(['P1'], y1, {
          twin_ids: '["P2"]',
          twin_gap_m: (y2 - y1) * 110540,
        }),
        line(['P2'], y2, { twin_ids: '["P1"]', twin_gap_m: (y2 - y1) * 110540 })
      );
    expect(keys(pair(-13, 3))).toEqual(['pathways:P2']);
    expect(keys(pair(-1, 15))).toEqual(['pathways:P1']);
    expect(keys(pair(-3, 3))).toEqual(['pathways:P1', 'pathways:P2']);
    expect(keys(pair(0, 6))).toEqual(['pathways:P1', 'pathways:P2']);
  });

  it('is the nearest of the lines that cross, or all at the crossing', () => {
    expect(keys(lines(line(['P1'], 6), line(['P2'], 1)))).toEqual([
      'pathways:P2',
    ]);
    expect(keys(lines(line(['P1'], 1), line(['P2'], 0)))).toEqual([
      'pathways:P1',
      'pathways:P2',
    ]);
  });

  it('is a stop at the end of a line only on its marker', () => {
    const at = (x: number, kind = 7) =>
      mapWith({
        'stops-clickarea': [[{ stop_id: 'A', kind }, x, 0]],
        'pathways-clickarea': [line(['P'], 2)],
      });
    expect(keys(at(12))).toEqual(['pathways:P']);
    expect(keys(at(5))).toEqual(['stops:A']);
    expect(keys(at(12, STOP_KIND.station))).toEqual(['stops:A']);
  });

  it('is the line whose icon is hit beside a stop, not on it', () => {
    const at = (x: number) =>
      mapWith({
        'stops-clickarea': [[{ stop_id: 'A' }, x, 0]],
        'pathways-icons': [line(['P'], 0)],
        'pathways-clickarea': [line(['P'], 0), line(['OTHER'], 0)],
      });
    expect(keys(at(15))).toEqual(['pathways:P']);
    expect(keys(at(5))).toEqual(['stops:A']);
  });

  it('is the changed one of two directions, and a removed one to choose', () => {
    const mark = (more: Props) =>
      mapWith({
        'diff-pathways-clickarea': [line(['THERE', 'BACK'], 0, more)],
        'pathways-clickarea': [line(['THERE', 'BACK'], 0)],
      });
    expect(keys(mark({ key: 'BACK', differing: 1 }))).toEqual([
      'pathways:BACK',
    ]);
    expect(keys(mark({ key: 'THERE', differing: 2 }))).toEqual([
      'pathways:THERE',
    ]);
    const gone = JSON.stringify([{ table: 'pathways', key: 'GONE' }]);
    expect(
      keys(
        mapWith({
          'diff-pathways-clickarea': [
            line(['P'], 0, { removed: gone, key: 'GONE', differing: 1 }),
          ],
          'pathways-clickarea': [line(['P'], 0)],
        })
      )
    ).toEqual(['pathways:P', 'pathways:GONE']);
  });

  it('counts a changed stop once and a removed one beside it', () => {
    const map = mapWith({
      'diff-stops-clickarea': [
        [diffStop('A', 'changed'), 0, 0],
        [diffStop('OLD', 'removed'), 0, 0],
      ],
      'stops-clickarea': [[{ stop_id: 'A' }, 0, 0]],
    });
    expect(
      clickTargetsAt(map, click).map(({ key, removed }) => [
        key,
        removed?.state,
      ])
    ).toEqual([
      ['A', undefined],
      ['OLD', 'removed'],
    ]);
  });

  it('leaves a changed shape line to the diff', () => {
    const map = mapWith({
      'diff-lines-clickarea': [[{}, 0, 0]],
      'stops-clickarea': [
        [{ stop_id: 'A' }, 0, 0],
        [{ stop_id: 'B' }, 0, 0],
      ],
    });
    expect(keys(map)).toEqual([]);
  });
});

const STOPS: Record<string, Record<string, string>> = {
  ST: { stop_name: 'Main', location_type: '1' },
  T2: { stop_name: 'Track 2', parent_station: 'ST', level_id: 'L1' },
  T10: { stop_name: 'Track 10', parent_station: 'ST', level_id: 'L1' },
  N1: { stop_name: 'Main', location_type: '3', level_id: 'L0' },
  N2: { stop_name: 'Main', location_type: '3', level_id: 'L1' },
  BUS: { stop_name: 'Bus' },
};
const way = (from_stop_id: string, to_stop_id: string, pathway_mode = '1') => ({
  from_stop_id,
  to_stop_id,
  pathway_mode,
  is_bidirectional: '0',
});
const PATHWAYS: Record<string, Record<string, string>> = {
  up: way('N1', 'N2', '4'),
  down: way('N2', 'N1', '4'),
  a: way('T2', 'T10'),
  b: way('N1', 'N2'),
  c: way('T10', 'T2'),
  d: way('N1', 'N2', '4'),
};
const lookup: ChoiceLookup = {
  row: ({ table, key }) => (table === 'stops' ? STOPS : PATHWAYS)[key] ?? null,
  stop: (id) => STOPS[id] ?? null,
  levelName: (id) => ({ L0: 'Street', L1: 'Tracks' })[id] ?? id,
  mark: () => '',
};
const targets = (table: ClickTarget['table'], ...ids: string[]) =>
  ids.map((key) => ({ table, key }));

describe('the list', () => {
  it('names the kind and level of a stop, stations first', () => {
    const options = choiceOptions(
      targets('stops', 'BUS', 'N1', 'T10', 'T2', 'ST'),
      lookup
    );
    expect(
      options.map(({ primary, secondary, detail }) => [
        primary,
        secondary,
        detail,
      ])
    ).toEqual([
      ['Main', 'Station', 'ST'],
      ['Bus', 'Stop', 'BUS'],
      ['Track 2', 'Platform', 'T2 · Tracks'],
      ['Track 10', 'Platform', 'T10 · Tracks'],
      ['Main', 'Node', 'N1 · Street'],
    ]);
  });

  it('has one entry per connection, for the row that differs if one does', () => {
    const list = (...differing: string[]) =>
      choiceOptions(targets('pathways', 'c', 'd', 'b', 'a'), {
        ...lookup,
        mark: ({ key }) => (differing.includes(key) ? '*' : ''),
      }).map(({ value, primary, detail }) => [value, primary, detail]);
    const others = [
      ['2', 'N1 → N2', 'b · Street → Tracks'],
      ['1', 'N1 → N2', 'd · Street → Tracks'],
    ];
    const there = ['3', 'Track 2 ↔ Track 10', 'a, c · Tracks'];
    expect(list()).toEqual([others[0], there, others[1]]);
    expect(list('a', 'c')).toEqual([others[0], there, others[1]]);
    expect(list('c')).toEqual([
      others[0],
      ['0', 'Track 10 ↔ Track 2', 'a, c · Tracks'],
      others[1],
    ]);
  });

  it('has an entry for each of two opposite escalators', () => {
    const options = choiceOptions(targets('pathways', 'up', 'down'), lookup);
    expect(options.map(({ value }) => value).sort()).toEqual(['0', '1']);
  });

  it('keeps a removed direction apart from the one still there', () => {
    const [a, c] = targets('pathways', 'a', 'c');
    const removed = {
      table: 'pathways' as const,
      key: 'c',
      state: 'removed' as const,
      side: 'reference' as const,
      formatting: false,
    };
    expect(choiceOptions([a, { ...c, removed }], lookup)).toHaveLength(2);
  });

  it('opens the only entry without asking', async () => {
    const feed = {
      byKey: (table: string, key: string) =>
        (table === 'pathways' ? PATHWAYS : STOPS)[key] ?? null,
    } as unknown as EditorFeed;
    expect(await chooseTarget(feed, targets('pathways', 'c', 'a'))).toEqual({
      table: 'pathways',
      key: 'a',
    });
  });

  it('gets headings only when it is long', () => {
    const many = targets(
      'pathways',
      ...Array.from({ length: 12 }, (_, i) => `x${i}`)
    );
    expect(choiceOptions(many, lookup)[0].group).toBe('Walkway');
    expect(choiceOptions(many.slice(0, 2), lookup)[0].group).toBeUndefined();
  });

  it('still lists a row that is gone', () => {
    const [option] = choiceOptions(targets('stops', 'GONE'), lookup);
    expect(option.primary).toBe('GONE');
  });
});
