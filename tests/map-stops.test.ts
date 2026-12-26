/**
 * Stops on the map: a station's tile feature carries the lines of everything
 * inside it and the station it belongs to, with names and badges only in the
 * tiles that draw them. The stops are indexed again when an edit changes which
 * routes stop where, and not when it only retimes a trip.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#map-stops
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorFeed, FeedEditEvent } from '../src/feed/editor-feed';
import type { RouteRefs } from '../src/feed/feed-worker-api';
import { MapTiles } from '../src/feed/map-tiles';
import { RouteRefsIndex } from '../src/feed/route-refs';
import { importZip, zipCsvs } from './feed-io';

const LON = 8.54;
const LAT = 47.385;

function tileAt(z: number): [number, number, number] {
  const n = 2 ** z;
  const lat = (LAT * Math.PI) / 180;
  return [
    z,
    Math.floor(((LON + 180) / 360) * n),
    Math.floor(((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * n),
  ];
}

describe('stop tiles', () => {
  const tiles = new MapTiles();
  /** The strings of the tile at `z`, which MVT stores as plain UTF-8. */
  const text = (z: number) =>
    new TextDecoder().decode(tiles.tile('stops', ...tileAt(z))!);

  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { store } = await importZip(
      zipCsvs({
        stops: `stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\nST,Central,${LAT},${LON},1,\nP1,Track 1,${LAT},${LON},0,ST\n`,
        routes:
          'route_id,route_short_name,route_type,route_color,route_text_color\nR1,Red,1,DA291C,FFFFFF\nR2,Blue,1,003DA5,FFFFFF\n',
        trips: 'route_id,service_id,trip_id\nR1,WD,T1\nR2,WD,T2\n',
        stop_times:
          'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,P1,1\nT2,08:00:00,08:00:00,P1,1\n',
      })
    );
    tiles.buildStops(store);
  });

  it('gives a station the colours of the lines at its platforms', () => {
    expect(text(10)).toContain('003DA5-DA291C');
    expect(text(10)).toContain('station_id');
  });

  it('leaves names and badges out of the tiles that do not draw them', () => {
    expect(text(10)).not.toContain('Central');
    expect(text(12)).toContain('Central');
    expect(text(12)).not.toContain('Blue~003DA5');
    expect(text(14)).toContain('Blue~003DA5|Red~DA291C');
  });
});

describe('RouteRefsIndex.onServiceChange', () => {
  async function setup() {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let refs: Record<string, RouteRefs> = {};
    let replaced = () => {};
    let edited = (_e: FeedEditEvent) => {};
    const index = new RouteRefsIndex({
      isOpen: true,
      onFeedReplaced: (fn: () => void) => (replaced = fn),
      onEdit: (fn: typeof edited) => (edited = fn),
      routeRefs: () => Promise.resolve(refs),
    } as unknown as EditorFeed);
    const fired = vi.fn();
    index.onServiceChange(fired);
    const serve = (stops: string[]) => {
      refs = { R1: { stops, zones: [], groups: [] } };
    };
    const edit = async (kind: string) => {
      edited({ kind, tables: ['stop_times'] } as unknown as FeedEditEvent);
      await index.whenReady();
    };
    serve(['A', 'B']);
    replaced();
    await index.whenReady();
    return { fired, serve, edit };
  }

  it('is silent for a new feed and for a retimed trip', async () => {
    const { fired, serve, edit } = await setup();
    serve(['B', 'A']);
    await edit('change');
    expect(fired).not.toHaveBeenCalled();
  });

  it('fires when a route gains a stop', async () => {
    const { fired, serve, edit } = await setup();
    serve(['A', 'B', 'C']);
    await edit('change');
    expect(fired).toHaveBeenCalledTimes(1);
  });
});
