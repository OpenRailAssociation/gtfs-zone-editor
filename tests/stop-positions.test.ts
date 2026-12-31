/**
 * The places of stops without coordinates are worked out again for every edit
 * that can move one, and only for those.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#cost-of-an-edit
 */

import { buildStopCoordResolver } from 'gtfs-zone-web-common/gtfs/stop-coords';
import { describe, expect, it } from 'vitest';
import {
  batch,
  deleteOp,
  insertOp,
  patchTargets,
  updateOp,
} from '../src/feed/patch-build';
import type { FeedPatch, SingleGTFSPatch } from '../src/types/patch';
import { movesStops } from '../src/utils/stop-positions';

const stop = {
  stop_id: 'A',
  stop_name: 'A',
  stop_lat: '1',
  stop_lon: '2',
  parent_station: 'S',
};
const pathway = {
  pathway_id: 'P',
  from_stop_id: 'A',
  to_stop_id: 'B',
  traversal_time: '10',
};

function moves(...ops: (SingleGTFSPatch | null)[]): boolean {
  const patch = batch(ops) as FeedPatch;
  return movesStops({ ...patchTargets(patch), patch });
}

describe('movesStops', () => {
  it('skips what no position depends on', () => {
    expect(moves(updateOp('stops', stop, { stop_name: 'B' }))).toBe(false);
    expect(moves(updateOp('pathways', pathway, { traversal_time: '9' }))).toBe(
      false
    );
    expect(moves(insertOp('routes', { route_id: 'R' }))).toBe(false);
  });

  it('counts coordinates, parents, IDs, pathway ends and whole rows', () => {
    expect(moves(updateOp('stops', stop, { stop_lat: '3' }))).toBe(true);
    expect(moves(updateOp('stops', stop, { parent_station: '' }))).toBe(true);
    expect(moves(updateOp('stops', stop, { stop_id: 'C' }))).toBe(true);
    expect(moves(updateOp('pathways', pathway, { to_stop_id: 'C' }))).toBe(
      true
    );
    expect(moves(insertOp('stops', stop))).toBe(true);
    expect(moves(deleteOp('pathways', pathway))).toBe(true);
    expect(movesStops({ tables: ['stops'] })).toBe(true);
  });

  it('knows every column the placement reads', () => {
    const read = { stops: new Set<string>(), pathways: new Set<string>() };
    const spy = (row: Record<string, string>, seen: Set<string>) =>
      new Proxy(row, {
        get: (target, col) => {
          seen.add(String(col));
          return target[String(col)];
        },
      });
    buildStopCoordResolver(
      [
        { stop_id: 'S', stop_lat: '1', stop_lon: '2', parent_station: '' },
        stop,
        { stop_id: 'B', stop_lat: '', stop_lon: '', parent_station: 'S' },
      ].map((row) => spy(row, read.stops)),
      [spy(pathway, read.pathways)]
    )('B');
    for (const col of read.stops) {
      expect(moves(updateOp('stops', stop, { [col]: 'new' }))).toBe(true);
    }
    for (const col of read.pathways) {
      expect(moves(updateOp('pathways', pathway, { [col]: 'new' }))).toBe(true);
    }
    expect(read.stops.size).toBe(4);
    expect(read.pathways.size).toBe(2);
  });
});
