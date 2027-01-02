/**
 * A click with the marks of diff mode on the map (docs/architecture.md, Clicks
 * on the map): of two directions it means the changed one, a removed row is a
 * choice beside the one still there, and a changed shape line keeps its click.
 * What a click means without them is held by web-common's station-click test.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#clicks-on-the-map
 */

import { describe, expect, it } from 'vitest';
import { Point, type Map as MapLibreMap } from 'maplibre-gl';
import { clickTargetsAt } from '../src/modules/map-click-chooser';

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

describe('what a click in diff mode means', () => {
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
