/**
 * The route index is built again for every edit that can change which stops,
 * zones and location groups a route's trips name, and only for those: an
 * update that writes none of the columns the build reads is skipped, undone
 * and redone alike.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#cost-of-an-edit
 */

import { describe, expect, it } from 'vitest';
import {
  batch,
  deleteOp,
  insertOp,
  patchTargets,
  updateOp,
} from '../src/feed/patch-build';
import { changesRouteRefs } from '../src/feed/route-refs';
import type { FeedPatch, SingleGTFSPatch } from '../src/types/patch';

const time = {
  trip_id: 'T',
  stop_sequence: '1',
  stop_id: 'A',
  location_id: '',
  arrival_time: '08:00:00',
};
const trip = { trip_id: 'T', route_id: 'R', trip_headsign: '' };

function changes(...ops: (SingleGTFSPatch | null)[]): boolean {
  const patch = batch(ops) as FeedPatch;
  return changesRouteRefs({ ...patchTargets(patch), patch });
}

describe('changesRouteRefs', () => {
  it('skips updates of columns the index does not read', () => {
    expect(
      changes(updateOp('stop_times', time, { arrival_time: '08:01:00' }))
    ).toBe(false);
    expect(
      changes(
        updateOp('trips', trip, { trip_headsign: 'North' }),
        updateOp('stop_times', time, { stop_sequence: '2' }),
        updateOp('stops', { stop_id: 'A' }, { stop_name: 'A' })
      )
    ).toBe(false);
  });

  it('counts a stop, zone, trip or route written, and rows added or removed', () => {
    expect(changes(updateOp('stop_times', time, { stop_id: 'B' }))).toBe(true);
    expect(changes(updateOp('stop_times', time, { location_id: 'Z' }))).toBe(
      true
    );
    expect(changes(updateOp('trips', trip, { route_id: 'Q' }))).toBe(true);
    expect(changes(insertOp('stop_times', time))).toBe(true);
    expect(changes(deleteOp('trips', trip))).toBe(true);
  });

  it('counts a move with no patch by its tables', () => {
    expect(changesRouteRefs({ tables: ['stop_times'] })).toBe(true);
    expect(changesRouteRefs({ tables: ['stops'] })).toBe(false);
  });
});
