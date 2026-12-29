/**
 * Diff map geometry: only differing stops, shapes and shapeless stop lists
 * are returned; an added stop sits at its live position and a removed one
 * at its reference position; a moved stop gives both points and the line
 * between them, a formatting-only move gives one point; a changed shape
 * gives its live and reference lines; a trip without a shape whose stop
 * list changed gives both stop list lines; a redrawn zone gives its live
 * polygon and its old one. After an edit the geometry
 * equals a fresh diff's, and the edit's undo gives no geometry. Live and
 * removed features carry a name label (`old -> new` for a renamed stop);
 * a changed entity's old geometry and a move line carry none. Each names the
 * live routes or stations it is part of.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffFeature } from '../src/feed/diff-geometry';
import { FeedDiff } from '../src/feed/feed-diff';
import { applyPatch } from '../src/feed/patch-apply';
import { touchedKeys, updateOp } from '../src/feed/patch-build';
import { importZip, zipCsvs, type Csvs } from './feed-io';

const CSVS: Csvs = {
  agency:
    'agency_id,agency_name,agency_url,agency_timezone\nA,Agency,https://example.com,Europe/Zurich\n',
  stops:
    'stop_id,stop_name,stop_lat,stop_lon\nS1,One,47.0,8.0\nS2,Two,47.1,8.1\nS3,Three,47.2,8.2\n',
  routes: 'route_id,agency_id,route_short_name,route_type\nR1,A,1,3\n',
  calendar:
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\n',
  trips: 'route_id,service_id,trip_id,shape_id\nR1,WD,T1,SH1\nR1,WD,T2,\n',
  stop_times: [
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
    'T1,08:00:00,08:00:00,S1,1',
    'T1,08:10:00,08:10:00,S2,2',
    'T2,09:00:00,09:00:00,S1,1',
    'T2,09:10:00,09:10:00,S2,2',
    '',
  ].join('\n'),
  shapes: [
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
    'SH1,47.0,8.0,1',
    'SH1,47.1,8.1,2',
    '',
  ].join('\n'),
};

async function store(csvs: Csvs) {
  return (await importZip(zipCsvs(csvs))).store;
}

/** Features as comparable tuples, in a stable order. */
function view(features: DiffFeature[]) {
  return features
    .map((f) => ({
      key: f.properties.key,
      state: f.properties.state,
      side: f.properties.side,
      formatting: f.properties.formatting,
      coords: f.geometry.coordinates,
    }))
    .sort((a, b) => (`${a.key}${a.side}` < `${b.key}${b.side}` ? -1 : 1));
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('diff geometry', () => {
  it('is empty with no differences', async () => {
    const g = FeedDiff.compute(await store(CSVS), await store(CSVS)).geometry(
      await store(CSVS)
    );
    expect(g.stops.features).toEqual([]);
    expect(g.shapes.features).toEqual([]);
    expect(g.stopLists.features).toEqual([]);
  });

  it('places added, removed and moved stops', async () => {
    const live = await store({
      ...CSVS,
      stops:
        'stop_id,stop_name,stop_lat,stop_lon\nS1,One,47.05,8.0\nS2,Two,47.10,8.1\nS4,Four,47.4,8.4\n',
    });
    const g = FeedDiff.compute(await store(CSVS), live).geometry(live);
    expect(view(g.stops.features)).toEqual([
      {
        key: 'S1',
        state: 'changed',
        side: 'live',
        formatting: false,
        coords: [8.0, 47.05],
      },
      {
        key: 'S1',
        state: 'changed',
        side: 'move',
        formatting: false,
        coords: [
          [8.0, 47.0],
          [8.0, 47.05],
        ],
      },
      {
        key: 'S1',
        state: 'changed',
        side: 'reference',
        formatting: false,
        coords: [8.0, 47.0],
      },
      {
        key: 'S2',
        state: 'changed',
        side: 'live',
        formatting: true,
        coords: [8.1, 47.1],
      },
      {
        key: 'S3',
        state: 'removed',
        side: 'reference',
        formatting: false,
        coords: [8.2, 47.2],
      },
      {
        key: 'S4',
        state: 'added',
        side: 'live',
        formatting: false,
        coords: [8.4, 47.4],
      },
    ]);
  });

  it('gives a changed shape its live and reference lines', async () => {
    const live = await store({
      ...CSVS,
      shapes: CSVS.shapes.replace('SH1,47.1,8.1,2', 'SH1,47.15,8.1,2'),
    });
    const g = FeedDiff.compute(await store(CSVS), live).geometry(live);
    expect(view(g.shapes.features)).toEqual([
      {
        key: 'SH1',
        state: 'changed',
        side: 'live',
        formatting: false,
        coords: [
          [8.0, 47.0],
          [8.1, 47.15],
        ],
      },
      {
        key: 'SH1',
        state: 'changed',
        side: 'reference',
        formatting: false,
        coords: [
          [8.0, 47.0],
          [8.1, 47.1],
        ],
      },
    ]);
    expect(g.stopLists.features).toEqual([]);
  });

  it('draws the stop lists of a shapeless trip whose stops changed, not of one with a shape', async () => {
    const live = await store({
      ...CSVS,
      stop_times: CSVS.stop_times
        .replace('T2,09:10:00,09:10:00,S2,2', 'T2,09:10:00,09:10:00,S3,2')
        .replace('T1,08:10:00,08:10:00,S2,2', 'T1,08:10:00,08:10:00,S3,2'),
    });
    const g = FeedDiff.compute(await store(CSVS), live).geometry(live);
    expect(view(g.stopLists.features)).toEqual([
      {
        key: 'T2',
        state: 'changed',
        side: 'live',
        formatting: false,
        coords: [
          [8.0, 47.0],
          [8.2, 47.2],
        ],
      },
      {
        key: 'T2',
        state: 'changed',
        side: 'reference',
        formatting: false,
        coords: [
          [8.0, 47.0],
          [8.1, 47.1],
        ],
      },
    ]);
  });

  it('labels live and removed features by name, not old geometry', async () => {
    const live = await store({
      ...CSVS,
      stops:
        'stop_id,stop_name,stop_lat,stop_lon\nS1,Uno,47.05,8.0\nS2,Two,47.15,8.1\nS4,,47.4,8.4\n',
      shapes: CSVS.shapes.replace('SH1,47.1,8.1,2', 'SH1,47.15,8.1,2'),
    });
    const g = FeedDiff.compute(await store(CSVS), live).geometry(live);
    const labels = (features: DiffFeature[]) =>
      features
        .map(
          (f) =>
            `${f.properties.key}:${f.properties.side}:${f.properties.label ?? '-'}`
        )
        .sort();
    expect(labels(g.stops.features)).toEqual([
      'S1:live:One -> Uno',
      'S1:move:-',
      'S1:reference:-',
      'S2:live:Two',
      'S2:move:-',
      'S2:reference:-',
      'S3:reference:Three',
      'S4:live:S4',
    ]);
    expect(labels(g.shapes.features)).toEqual([
      'SH1:live:SH1',
      'SH1:reference:-',
    ]);
  });

  it('labels a stop list with its route name and trip_id', async () => {
    const changed = CSVS.stop_times.replace(
      'T2,09:10:00,09:10:00,S2,2',
      'T2,09:10:00,09:10:00,S3,2'
    );
    const ref = await store(CSVS);
    const live = await store({ ...CSVS, stop_times: changed });
    const g = FeedDiff.compute(ref, live).geometry(live);
    expect(
      g.stopLists.features.map((f) => [f.properties.side, f.properties.label])
    ).toEqual([
      ['live', '1 T2'],
      ['reference', undefined],
    ]);

    const gone = await store({
      ...CSVS,
      trips: 'route_id,service_id,trip_id,shape_id\nR1,WD,T1,SH1\n',
      stop_times: CSVS.stop_times
        .split('\n')
        .filter((l) => !l.startsWith('T2'))
        .join('\n'),
    });
    const removed = FeedDiff.compute(ref, gone).geometry(gone);
    expect(
      removed.stopLists.features.map((f) => [
        f.properties.state,
        f.properties.side,
        f.properties.label,
      ])
    ).toEqual([['removed', 'reference', '1 T2']]);
  });

  it('names the live routes and stations each mark is part of', async () => {
    const stops = (platform: string) =>
      `stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\nS1,One,47.0,8.0,,\nS2,Two,47.1,8.1,,\nS3,Three,47.2,8.2,,\nST,Hall,47.3,8.3,1,\nP,${platform},47.3,8.3,,ST\nGONE,Gone,47.3,8.3,,ST\n`;
    const routes = `${CSVS.routes}R2,A,2,3\n`;
    const trips = `${CSVS.trips}R2,WD,T3,\nR2,WD,T4,SH1\n`;
    const T3 = 'T3,10:00:00,10:00:00,S1,1\nT3,10:10:00,10:10:00,S2,2\n';
    const ref = await store({
      ...CSVS,
      stops: stops('Old'),
      routes,
      trips,
      stop_times: CSVS.stop_times + T3,
    });
    const live = await store({
      ...CSVS,
      stops: stops('New').replace(/GONE.*\n/, ''),
      routes: routes.replace('R1', 'R9'),
      trips: trips.replaceAll('R1', 'R9'),
      stop_times: (CSVS.stop_times + T3).replace(/(T[23],.*),S2,2/g, '$1,S3,2'),
      shapes: CSVS.shapes.replace('SH1,47.1,8.1,2', 'SH1,47.15,8.1,2'),
    });
    const g = FeedDiff.compute(ref, live).geometry(live);
    const owners = (features: DiffFeature[]) =>
      features.map(({ properties: { key, side, owners } }) => [
        key,
        side,
        (JSON.parse(owners!) as string[]).sort(),
      ]);
    expect(owners(g.stops.features)).toEqual([
      ['P', 'live', ['stops:ST']],
      ['GONE', 'reference', ['stops:ST']],
    ]);
    const both = ['routes:R2', 'routes:R9'];
    expect(owners(g.shapes.features)).toEqual([
      ['SH1', 'live', both],
      ['SH1', 'reference', both],
    ]);
    // T2 and T3 run the same line, so it is drawn once and is part of both.
    expect(owners(g.stopLists.features)).toEqual([
      ['T2', 'live', both],
      ['T2', 'reference', both],
    ]);
  });

  it('places zones, with the old outline of a redrawn one', async () => {
    const zone = (id: string, name: string, x: number) => ({
      type: 'Feature',
      id,
      properties: { stop_name: name },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x, 0],
            [x + 1, 0],
            [x, 1],
            [x, 0],
          ],
        ],
      },
    });
    const feed = async (...features: unknown[]) => {
      const zip = await zipCsvs(CSVS, {
        'locations.geojson': JSON.stringify({
          type: 'FeatureCollection',
          features,
        }),
      });
      return (await importZip(zip)).store;
    };
    const ref = await feed(
      zone('SAME', 'Same', 0),
      zone('NAME', 'Old', 1),
      zone('DRAWN', 'Drawn', 2),
      zone('GONE', 'Gone', 3)
    );
    const live = await feed(
      zone('SAME', 'Same', 0),
      zone('NAME', 'New', 1),
      zone('DRAWN', 'Drawn', 5),
      zone('ADD', '', 6)
    );
    const g = FeedDiff.compute(ref, live).geometry(live);
    expect(
      g.zones.features.map(({ properties: p, geometry }) => [
        p.key,
        p.state,
        p.side,
        p.label,
        (geometry.coordinates as number[][][])[0][0][0],
      ])
    ).toEqual([
      ['NAME', 'changed', 'live', 'New', 1],
      ['DRAWN', 'changed', 'reference', undefined, 2],
      ['DRAWN', 'changed', 'live', 'Drawn', 5],
      ['GONE', 'removed', 'reference', 'Gone', 3],
      ['ADD', 'added', 'live', 'ADD', 6],
    ]);
  });

  it('follows an edit, and is empty after its undo', async () => {
    const ref = await store(CSVS);
    const live = await store(CSVS);
    const diff = FeedDiff.compute(ref, live);
    const s1 = live.find('stops', 'stop_id', 'S1')[0].row;
    const op = updateOp('stops', s1, { ...s1, stop_lat: '46.9' })!;

    applyPatch(live, op, 'forward');
    diff.update(live, touchedKeys(op));
    const g = diff.geometry(live);
    expect(g).toEqual(FeedDiff.compute(ref, live).geometry(live));
    expect(g.stops.features.map((f) => f.properties.side).sort()).toEqual([
      'live',
      'move',
      'reference',
    ]);

    applyPatch(live, op, 'inverse');
    diff.update(live, touchedKeys(op));
    const after = diff.geometry(live);
    expect(after.stops.features).toEqual([]);
    expect(after.shapes.features).toEqual([]);
    expect(after.stopLists.features).toEqual([]);
  });
});
