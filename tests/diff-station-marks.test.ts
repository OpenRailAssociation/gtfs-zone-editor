/**
 * Diff marks inside a station: a pathway line, an icon in its place or a number
 * badge is marked when any row in it differs, in the row's own state when that is all of it and as
 * changed otherwise. Of two bowed lines each has its own mark. A removed row
 * marks what is still drawn where it was, and is drawn from the reference when
 * nothing is. A pathway with a new end gives
 * its old line too. Each mark lists its live rows and its removed ones, and
 * belongs to its pathways, their ends and the station.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffMergedProps } from '../src/feed/diff-station-marks';
import { FeedDiff } from '../src/feed/feed-diff';
import { buildStationInternals } from 'gtfs-zone-web-common/map/station-internals';
import { importZip, zipCsvs } from './feed-io';

const STOPS = [
  'ST,Hall,47.0000,8.0000,1,',
  'A,A,47.0010,8.0000,0,ST',
  'B,B,47.0010,8.0010,0,ST',
  'C,C,47.0010,8.0020,0,ST',
  'C2,C two,47.0010,8.0020,3,ST',
];
/** P1 and P2 are the two directions of one connection. */
const PATHWAYS = ['P1,A,B,1,0', 'P2,B,A,1,0', 'P3,A,B,2,1', 'IN,C,C2,5,1'];

async function feed(pathways: string[], stops = STOPS) {
  const zip = zipCsvs({
    agency:
      'agency_id,agency_name,agency_url,agency_timezone\nA,A,https://example.com,Europe/Zurich\n',
    stops: `stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n${stops.join('\n')}\n`,
    pathways: `pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\n${pathways.join('\n')}\n`,
  });
  return (await importZip(zip)).store;
}

async function marks(pathways: string[], stops = STOPS, before = PATHWAYS) {
  const live = await feed(pathways, stops);
  return FeedDiff.compute(await feed(before), live).geometry(live);
}

const row = (p: DiffMergedProps) => ({
  state: p.state,
  side: p.side,
  live: [
    ...(JSON.parse(p.stop_ids) as string[]),
    ...(JSON.parse(p.pathway_ids) as string[]),
  ],
  removed: (JSON.parse(p.removed) as { key: string }[]).map(({ key }) => key),
});
const without = (id: string) =>
  PATHWAYS.filter((line) => !line.startsWith(`${id},`));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('station marks', () => {
  it('has none without a difference', async () => {
    const g = await marks(PATHWAYS);
    expect(g.pathways.features).toEqual([]);
    expect(g.stacks.features).toEqual([]);
  });

  it('marks one of two bowed lines for a changed row, along its curve', async () => {
    const g = await marks(['P1,A,B,1,', ...without('P1')]);
    expect(g.pathways.features.map((f) => row(f.properties))).toEqual([
      { state: 'changed', side: 'live', live: ['P1', 'P2'], removed: [] },
    ]);
    const [{ properties, geometry }] = g.pathways.features;
    const drawn = buildStationInternals(
      STOPS.map((line) => {
        const [stop_id, , stop_lat, stop_lon, location_type, parent_station] =
          line.split(',');
        return { stop_id, stop_lat, stop_lon, location_type, parent_station };
      }),
      PATHWAYS.map((line) => {
        const [pathway_id, from_stop_id, to_stop_id, pathway_mode] =
          line.split(',');
        return { pathway_id, from_stop_id, to_stop_id, pathway_mode };
      })
    ).pathways.features;
    expect(drawn.map((f) => f.properties.pathway_id)).toEqual(['P1', 'P3']);
    expect(geometry).toEqual(drawn[0].geometry);
    expect([properties.count, properties.differing]).toEqual([1, 1]);
    expect(properties.twin_ids).toBe('["P3"]');
    expect([properties.key, properties.label]).toEqual(['P1', 'P1']);
    expect((JSON.parse(properties.owners!) as string[]).sort()).toEqual([
      'pathways:P1',
      'pathways:P2',
      'stops:A',
      'stops:B',
      'stops:ST',
    ]);
  });

  it('is added when all of the line is, changed when some of it is', async () => {
    const g = await marks([...PATHWAYS, 'N1,B,C,1,1', 'N2,A,B,2,1']);
    expect(g.pathways.features.map((f) => row(f.properties))).toEqual([
      {
        state: 'changed',
        side: 'live',
        live: ['N2', 'P1', 'P2', 'P3'],
        removed: [],
      },
      { state: 'added', side: 'live', live: ['N1'], removed: [] },
    ]);
  });

  it('puts a removed direction on the line still there', async () => {
    const g = await marks(without('P2'));
    expect(g.pathways.features.map((f) => row(f.properties))).toEqual([
      { state: 'changed', side: 'live', live: ['P1'], removed: ['P2'] },
    ]);
  });

  it('draws a removed line where the reference has it', async () => {
    const g = await marks(without('P3'));
    expect(g.pathways.features.map((f) => row(f.properties))).toEqual([
      { state: 'removed', side: 'reference', live: [], removed: ['P3'] },
    ]);
    const [{ geometry }] = g.pathways.features;
    expect(geometry.coordinates[0]).toEqual([8.0, 47.001]);
  });

  it('draws a removed one of two on its own curve, not on the one left', async () => {
    const g = await marks([...without('P3')]);
    const [{ geometry, properties }] = g.pathways.features;
    expect(geometry.coordinates.length).toBeGreaterThan(2);
    expect([properties.pathway_mode, properties.count]).toEqual([2, 1]);
  });

  it('puts one removed of several on the line they share', async () => {
    const more = [...PATHWAYS, 'P4,A,B,2,1', 'P5,A,B,5,1'];
    const g = await marks([...PATHWAYS, 'P5,A,B,5,1'], STOPS, more);
    const [{ properties }, ...others] = g.pathways.features;
    expect(others).toEqual([]);
    expect(row(properties)).toEqual({
      state: 'changed',
      side: 'live',
      live: ['P1', 'P2', 'P3', 'P5'],
      removed: ['P4'],
    });
    expect([properties.count, properties.is_mixed]).toEqual([3, true]);
  });

  it('shows a removed pathway under a new id as one changed line', async () => {
    const g = await marks([...without('P3'), 'P3b,A,B,2,0']);
    expect(g.pathways.features.map((f) => row(f.properties))).toEqual([
      { state: 'changed', side: 'live', live: ['P3b'], removed: ['P3'] },
    ]);
  });

  it('keeps the old line of a pathway with another end', async () => {
    const g = await marks([...without('P3'), 'P3,A,C,2,1']);
    expect(
      g.pathways.features.map(({ properties: p }) => [p.side, p.state, p.label])
    ).toEqual([
      ['reference', 'changed', undefined],
      ['live', 'changed', 'P3'],
    ]);
  });

  /** What each icon in its place is, and where it is in its row. */
  const icons = (g: Awaited<ReturnType<typeof marks>>) =>
    g.spots.features.map(({ properties }) => [
      properties.pathway_mode,
      properties.count,
      row(properties),
    ]);

  it('marks the icon of a pathway whose ends are at one place', async () => {
    const changed = await marks([...without('IN'), 'IN,C,C2,5,0']);
    expect(changed.pathways.features).toEqual([]);
    expect(icons(changed)).toEqual([
      [5, 1, { state: 'changed', side: 'live', live: ['IN'], removed: [] }],
    ]);
    const gone = await marks(without('IN'));
    expect(icons(gone)).toEqual([
      [
        5,
        1,
        { state: 'removed', side: 'reference', live: [], removed: ['IN'] },
      ],
    ]);
  });

  it('marks what is left of an icon for one of its rows that is gone', async () => {
    const both = [...PATHWAYS, 'UP,C2,C,5,0'];
    const g = await marks(PATHWAYS, STOPS, both);
    expect(icons(g)).toEqual([
      [5, 1, { state: 'changed', side: 'live', live: ['IN'], removed: ['UP'] }],
    ]);
  });

  it('counts both directions of an elevator as one, live or gone', async () => {
    const none = without('IN');
    const live = ['IN', 'UP'];
    const both = [...none, 'IN,C,C2,5,0', 'UP,C2,C,5,0'];
    const changed = [...none, 'IN,C,C2,5,0', 'UP,C2,C,5,'];
    expect(icons(await marks(changed, STOPS, both))).toEqual([
      [5, 1, { state: 'changed', side: 'live', live, removed: [] }],
    ]);
    expect(icons(await marks(both, STOPS, none))).toEqual([
      [5, 1, { state: 'added', side: 'live', live, removed: [] }],
    ]);
    expect(icons(await marks(none, STOPS, both))).toEqual([
      [5, 1, { state: 'removed', side: 'reference', live: [], removed: live }],
    ]);
  });

  it('has a removed gate beside the one that is left, and none that left', async () => {
    const gates = [...without('IN'), 'GATE,C,C2,6,0', 'EXIT,C2,C,7,0'];
    const [entry] = gates.slice(-2);
    const g = await marks([...without('IN'), entry], STOPS, gates);
    expect(icons(g)).toEqual([
      [
        7,
        1,
        { state: 'removed', side: 'reference', live: [], removed: ['EXIT'] },
      ],
    ]);
    // The one that is left is in the middle, and this one right of it.
    expect(g.spots.features[0].properties.x).toBe(25);
    const moved = await marks(
      [...without('IN'), entry, 'EXIT,C2,B,7,0'],
      STOPS,
      gates
    );
    expect(moved.spots.features).toEqual([]);
    expect(moved.pathways.features).toHaveLength(1);
  });

  it('marks a badge for a stop in it', async () => {
    const live = STOPS.map((line) => line.replace('C two', 'C 2'));
    const g = await marks(without('IN'), live, without('IN'));
    expect(g.stacks.features.map((f) => row(f.properties))).toEqual([
      { state: 'changed', side: 'live', live: ['C', 'C2'], removed: [] },
    ]);
    expect(g.stacks.features[0].properties.count).toBe(2);
  });
});
