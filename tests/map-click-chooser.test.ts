/**
 * A click that means several things (docs/architecture.md, Clicks on the
 * map): a badge gives all its stops and pathways, a merged line all its rows,
 * stops count together only when drawn on one spot, and a plain stop stays
 * alone. The list names each entry by kind, level and where it goes, keeps the
 * two directions of a connection together, and gets headings once it is long.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#clicks-on-the-map
 */

import { describe, expect, it } from 'vitest';
import { Point, type Map as MapLibreMap } from 'maplibre-gl';
import {
  choiceOptions,
  clickTargetsAt,
  type ChoiceLookup,
  type ClickTarget,
} from '../src/modules/map-click-chooser';

type Props = Record<string, unknown>;

/** A map whose coordinates are pixels, with these features at every click. */
function mapWith(layers: Record<string, [Props, number, number][]>) {
  return {
    getLayer: (id: string) => id in layers || undefined,
    project: ([x, y]: [number, number]) => new Point(x, y),
    queryRenderedFeatures: (_: Point, { layers: [id] }: { layers: string[] }) =>
      layers[id].map(([properties, x, y]) => ({
        properties,
        geometry: { type: 'Point', coordinates: [x, y] },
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
      'pathways-clickarea': [[{ pathway_ids: '["P"]' }, 0, 0]],
    });
    expect(keys(map)).toEqual(['stops:A', 'stops:B']);
  });

  it('is every row of a merged line', () => {
    const map = mapWith({
      'pathways-clickarea': [[{ pathway_ids: '["P1","P2"]' }, 0, 0]],
    });
    expect(keys(map)).toEqual(['pathways:P1', 'pathways:P2']);
  });

  it('is the line whose icon is hit beside a stop, not on it', () => {
    const at = (x: number) =>
      mapWith({
        'stops-clickarea': [[{ stop_id: 'A' }, x, 0]],
        'pathways-icons': [[{ pathway_ids: '["P1","P2"]' }, 0, 0]],
      });
    expect(keys(at(15))).toEqual(['pathways:P1', 'pathways:P2']);
    expect(keys(at(5))).toEqual(['stops:A']);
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
  a: way('T2', 'T10'),
  b: way('N1', 'N2'),
  c: way('T10', 'T2'),
  d: way('N1', 'N2', '4'),
};
const lookup: ChoiceLookup = {
  row: ({ table, key }) => (table === 'stops' ? STOPS : PATHWAYS)[key] ?? null,
  stop: (id) => STOPS[id] ?? null,
  levelName: (id) => ({ L0: 'Street', L1: 'Tracks' })[id] ?? id,
  modeIcon: () => '',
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

  it('puts the way back right after the way there', () => {
    const options = choiceOptions(
      targets('pathways', 'c', 'd', 'b', 'a'),
      lookup
    );
    expect(
      options.map(({ value, primary, continues }) => [
        value,
        primary,
        continues,
      ])
    ).toEqual([
      ['2', 'N1 → N2', false],
      ['3', 'Track 2 → Track 10', false],
      ['0', 'Track 10 → Track 2', true],
      ['1', 'N1 → N2', false],
    ]);
    expect(options[0].detail).toBe('b · Street → Tracks');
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
