/**
 * Diff revert of a renamed id: the revert's ops and the rename back with its
 * cascade (`renamePlan` / `renameOps`) go out as one patch. After it the
 * entry is gone and the diff updated from the patch equals a fresh full
 * diff; undoing that one patch gives the diff from before. This holds for a
 * renamed id alone, for a renamed row with other fields reverted in the same
 * step, for a service defined in calendar_dates only and for a shape, whose
 * rename the worker writes itself.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { describe, expect, it } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { FeedDiff } from '../src/feed/feed-diff';
import type { RevertRequest } from '../src/feed/diff-revert';
import type { Cond } from '../src/feed/feed-worker-api';
import { applyPatch } from '../src/feed/patch-apply';
import { batch, touchedKeys } from '../src/feed/patch-build';
import type { SingleGTFSPatch } from '../src/types/patch';
import { generateCompositeKeyFromRecord } from '../src/utils/gtfs-primary-keys';
import {
  renameOps,
  renamePlan,
  type RenameReader,
} from '../src/utils/rename-entity';
import { importZip, zipCsvs, type Csvs } from './feed-io';

const REF: Csvs = {
  agency:
    'agency_id,agency_name,agency_url,agency_timezone\nA,Agency,https://example.com,Europe/Zurich\n',
  stops:
    'stop_id,stop_name,stop_lat,stop_lon,stop_desc\nS1,One,47.0,8.0,\nS2,Two,47.1,8.1,old\n',
  routes:
    'route_id,agency_id,route_short_name,route_type\nR1,A,1,3\nR2,A,2,3\n',
  calendar:
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\n',
  calendar_dates:
    'service_id,date,exception_type\nWD,20260704,2\nHOL,20261225,1\nHOL,20261226,1\n',
  trips: 'route_id,service_id,trip_id,shape_id\nR1,WD,T1,SH1\nR2,HOL,T2,SH1\n',
  stop_times:
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S1,1\nT1,08:10:00,08:10:00,S2,2\nT2,09:00:00,09:00:00,S2,1\nT2,09:10:00,09:10:00,S1,2\n',
  shapes:
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nSH1,47.0,8.0,1\nSH1,47.1,8.1,2\n',
};

interface Pair {
  ref: FeedStore;
  live: FeedStore;
  diff: FeedDiff;
}

async function pair(live: Csvs): Promise<Pair> {
  const r = (await importZip(zipCsvs(REF))).store;
  const l = (await importZip(zipCsvs({ ...REF, ...live }))).store;
  return { ref: r, live: l, diff: FeedDiff.compute(r, l) };
}

/** `RenameReader` over a store, as the editor feed answers it. */
function reader(store: FeedStore): RenameReader {
  const rows = (table: string): Record<string, string>[] => {
    if (table === 'stop_times') {
      return store
        .tripsWithStopTimes()
        .flatMap((trip) => store.stopTimesForTrip(trip))
        .map((row) => ({ ...row }));
    }
    return store.hasTable(table)
      ? store.rows(table).map(({ row }) => ({ ...row }))
      : [];
  };
  return {
    byKeys: (table: string, keys: string[]) =>
      Promise.resolve(
        keys.map(
          (k) =>
            rows(table).find(
              (r) => generateCompositeKeyFromRecord(table, r) === k
            ) ?? null
        )
      ),
    where: (table: string, conds: Cond[]) =>
      Promise.resolve(
        rows(table).filter((r) => conds.every((c) => (r[c.col] ?? '') === c.eq))
      ),
  } as RenameReader;
}

function snapshot(diff: FeedDiff) {
  const summary = diff.summary();
  return {
    summary,
    lists: Object.fromEntries(
      Object.keys(summary).map((t) => [
        t,
        diff
          .list(t, 0, 10_000)
          .sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)),
      ])
    ),
  };
}

/**
 * Revert `req` the way the revert button does, as one patch; check the diff
 * against a fresh one, and that one undo gives the diff from before.
 */
async function revert(p: Pair, req: RevertRequest) {
  const before = snapshot(p.diff);
  const result = p.diff.revert(p.live, req);
  expect(result?.rename).toBeDefined();
  const { rename } = result!;
  let ops: SingleGTFSPatch[] = result!.ops;
  if (!result!.renameInOps) {
    const plan = await renamePlan(
      reader(p.live),
      rename!.table,
      rename!.from,
      rename!.to
    );
    ops = [...ops, ...renameOps(plan, ops)];
  }
  const patch = batch(ops, result!.label, rename);
  expect(patch?.op).toBe('batch');

  applyPatch(p.live, patch!, 'forward');
  p.diff.update(p.live, touchedKeys(patch!));
  const after = snapshot(p.diff);
  expect(after).toEqual(snapshot(FeedDiff.compute(p.ref, p.live)));

  applyPatch(p.live, patch!, 'inverse');
  p.diff.update(p.live, touchedKeys(patch!));
  expect(snapshot(p.diff)).toEqual(before);

  applyPatch(p.live, patch!, 'forward');
  p.diff.update(p.live, touchedKeys(patch!));
  return { result: result!, after };
}

describe('diff revert of a renamed id', () => {
  it('renames a stop back with its other fields in one step', async () => {
    const p = await pair({
      stops:
        'stop_id,stop_name,stop_lat,stop_lon,stop_desc\nS1,One,47.0,8.0,\nS9,Two,47.1,8.1,new\n',
      stop_times: REF.stop_times.replaceAll(',S2,', ',S9,'),
    });
    expect(p.diff.list('stops', 0, 10)).toEqual([
      expect.objectContaining({ key: 'S9', renamedFrom: 'S2' }),
    ]);
    const { after } = await revert(p, { table: 'stops', key: 'S9' });
    expect(after.summary).toEqual({});
    expect(p.live.find('stops', 'stop_id', 'S2')[0]?.row.stop_desc).toBe('old');
  });

  it('renames a route back alone, re-pointing its trips', async () => {
    const p = await pair({
      routes:
        'route_id,agency_id,route_short_name,route_type\nR1,A,1,3\nR7,A,2,3\n',
      trips: REF.trips.replace('R2,', 'R7,'),
    });
    const { after } = await revert(p, {
      table: 'routes',
      key: 'R7',
      fields: ['route_id'],
    });
    expect(after.summary).toEqual({});
    expect(p.live.find('trips', 'route_id', 'R2')).toHaveLength(1);
  });

  it('renames back a service defined in calendar_dates only', async () => {
    const p = await pair({
      calendar_dates: REF.calendar_dates.replaceAll('HOL,', 'XMAS,'),
      trips: REF.trips.replace(',HOL,', ',XMAS,'),
    });
    expect(p.diff.list('calendar_dates', 0, 10)).toEqual([
      expect.objectContaining({ key: 'XMAS', renamedFrom: 'HOL' }),
    ]);
    const { result, after } = await revert(p, {
      table: 'calendar_dates',
      key: 'XMAS',
    });
    expect(result.rename).toMatchObject({ table: 'calendar', from: 'XMAS' });
    expect(after.summary).toEqual({});
  });

  it('renames a shape back with the trips naming it', async () => {
    const p = await pair({
      trips: REF.trips.replaceAll(',SH1', ',SH9'),
      shapes: REF.shapes.replaceAll('SH1,', 'SH9,'),
    });
    const { result, after } = await revert(p, { table: 'shapes', key: 'SH9' });
    expect(result.renameInOps).toBe(true);
    expect(after.summary).toEqual({});
  });
});
