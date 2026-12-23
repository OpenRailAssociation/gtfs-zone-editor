/**
 * Diff revert: after the ops `FeedDiff.revert` builds are applied, the
 * reverted entry is gone from the diff (or narrowed to what was not asked,
 * or to a rename left to take back), and the diff updated from the patch
 * equals a fresh full diff; undoing the patch gives the diff from before.
 * This holds for a field, a whole changed row, a removed row restored with
 * the rows it owns and the missing rows it points at, removed rows pointing
 * at it restored only when asked, an added row deleted with the rows it
 * owns, tables keyed on all fields, stop_times row by row (only the named
 * pair, not another row sharing its sequence), whole shapes and
 * renamed ids, and for every entry of a feed with many differences.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { describe, expect, it } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { FeedDiff } from '../src/feed/feed-diff';
import type { DiffRevert, RevertRequest } from '../src/feed/diff-revert';
import { applyPatch } from '../src/feed/patch-apply';
import { batch, touchedKeys } from '../src/feed/patch-build';
import { importZip, zipCsvs, type Csvs } from './feed-io';

const REF: Csvs = {
  agency:
    'agency_id,agency_name,agency_url,agency_timezone\nA,Agency,https://example.com,Europe/Zurich\n',
  feed_info:
    'feed_publisher_name,feed_publisher_url,feed_lang,feed_version\nPub,https://example.com,en,1\n',
  stops:
    'stop_id,stop_name,stop_lat,stop_lon,stop_desc,parent_station,location_type\nST,Station,47.0,8.0,,,1\nS1,One,47.0,8.0,,ST,0\nS2,Two,47.1,8.1,old,,0\nS3,Three,47.2,8.2,,,0\n',
  routes:
    'route_id,agency_id,route_short_name,route_type,network_id\nR1,A,1,3,N1\nR2,A,2,3,N1\n',
  calendar:
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\nSA,0,0,0,0,0,1,0,20260101,20261231\n',
  calendar_dates: 'service_id,date,exception_type\nSA,20260704,2\n',
  trips:
    'route_id,service_id,trip_id,shape_id\nR1,WD,T1,SH1\nR2,SA,T2,SH1\nR1,WD,T4,\n',
  stop_times:
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S1,1\nT1,08:10:00,08:10:00,S2,2\nT1,08:20:00,08:20:00,S3,3\nT2,09:00:00,09:00:00,S1,1\nT2,09:10:00,09:10:00,S3,2\nT4,10:00:00,10:00:00,S1,1\nT4,10:10:00,10:10:00,S2,2\n',
  frequencies:
    'trip_id,start_time,end_time,headway_secs\nT2,09:00:00,10:00:00,600\n',
  shapes:
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nSH1,47.0,8.0,1\nSH1,47.1,8.1,2\n',
  attributions:
    'organization_name,is_producer,is_operator\nOrg,1,0\nGone,0,1\n',
};

/**
 * Against REF: S2's desc and lat changed, S3 removed (and S3 out of T1 and
 * T2), S4 added; route R2, service SA, trip T2 and their rows removed; T1's
 * first time changed, its third row removed, a fourth added; T3 added with
 * its rows; SH1 moved; feed_version changed; attributions reformatted, one
 * removed and one added.
 */
const LIVE: Csvs = {
  ...REF,
  feed_info:
    'feed_publisher_name,feed_publisher_url,feed_lang,feed_version\nPub,https://example.com,en,2\n',
  stops:
    'stop_id,stop_name,stop_lat,stop_lon,stop_desc,parent_station,location_type\nST,Station,47.0,8.0,,,1\nS1,One,47.0,8.0,,ST,0\nS2,Two,47.15,8.1,new,,0\nS4,Four,47.3,8.3,,,0\n',
  routes:
    'route_id,agency_id,route_short_name,route_type,network_id\nR1,A,1,3,N1\n',
  calendar:
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\n',
  calendar_dates: 'service_id,date,exception_type\nWD,20260704,2\n',
  trips:
    'route_id,service_id,trip_id,shape_id\nR1,WD,T1,SH1\nR1,WD,T3,\nR1,WD,T4,\n',
  stop_times:
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:01:00,08:01:00,S1,1\nT1,08:10:00,08:10:00,S2,2\nT1,08:30:00,08:30:00,S4,4\nT3,11:00:00,11:00:00,S1,1\nT3,11:10:00,11:10:00,S4,2\nT4,10:00:00,10:00:00,S1,1\nT4,10:10:00,10:10:00,S2,2\n',
  frequencies:
    'trip_id,start_time,end_time,headway_secs\nT3,11:00:00,12:00:00,900\n',
  shapes:
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nSH1,47.0,8.0,1\nSH1,47.12,8.1,2\nSH1,47.2,8.2,3\n',
  attributions:
    'organization_name,is_producer,is_operator\nOrg,01,0\nNew,1,1\n',
};

interface Pair {
  ref: FeedStore;
  live: FeedStore;
  diff: FeedDiff;
}

async function pair(ref: Csvs = REF, live: Csvs = LIVE): Promise<Pair> {
  const r = (await importZip(zipCsvs(ref))).store;
  const l = (await importZip(zipCsvs(live))).store;
  return { ref: r, live: l, diff: FeedDiff.compute(r, l) };
}

/**
 * Every entry of a diff, by table and sorted by key (an update may append
 * the entries it re-diffs), with the summary.
 */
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
 * Revert `req`, apply its ops as one patch and update the diff; check it
 * equals a fresh full diff, and that undoing gives the diff from before.
 */
function revert(p: Pair, req: RevertRequest): DiffRevert {
  const before = snapshot(p.diff);
  const result = p.diff.revert(p.live, req);
  expect(result).not.toBeNull();
  const patch = batch(result!.ops, result!.label);
  if (!patch) {
    return result!;
  }
  applyPatch(p.live, patch, 'forward');
  p.diff.update(p.live, touchedKeys(patch));
  expect(snapshot(p.diff)).toEqual(snapshot(FeedDiff.compute(p.ref, p.live)));

  applyPatch(p.live, patch, 'inverse');
  p.diff.update(p.live, touchedKeys(patch));
  expect(snapshot(p.diff)).toEqual(before);

  applyPatch(p.live, patch, 'forward');
  p.diff.update(p.live, touchedKeys(patch));
  return result!;
}

function keys(p: Pair, table: string): string[] {
  return p.diff.list(table, 0, 10_000).map((e) => e.key);
}

describe('diff revert', () => {
  it('reverts one field, then the rest of the row', async () => {
    const p = await pair();
    const one = revert(p, { table: 'stops', key: 'S2', fields: ['stop_desc'] });
    expect(one.label).toBe('Revert stop_desc of S2 in stops.txt');
    expect(p.diff.list('stops', 0, 10)).toContainEqual(
      expect.objectContaining({ key: 'S2', changed: ['stop_lat'] })
    );
    const all = revert(p, { table: 'stops', key: 'S2' });
    expect(all.label).toBe('Revert S2 in stops.txt');
    expect(keys(p, 'stops')).not.toContain('S2');
  });

  it('reverts a single-row table', async () => {
    const p = await pair();
    revert(p, { table: 'feed_info', key: 'feed_info' });
    expect(p.diff.summary().feed_info).toBeUndefined();
  });

  it('restores a removed trip with its stop_times and frequencies, and the route and service it needs', async () => {
    const p = await pair();
    const r = revert(p, { table: 'trips', key: 'T2' });
    expect(r.label).toBe('Restore T2 in trips.txt');
    expect(r.parents).toEqual(
      expect.arrayContaining([
        { table: 'routes', key: 'R2' },
        { table: 'calendar', key: 'SA' },
      ])
    );
    expect(r.parents).not.toContainEqual({ table: 'stops', key: 'S1' });
    expect(keys(p, 'trips')).not.toContain('T2');
    expect(keys(p, 'stop_times')).not.toContain('T2');
    expect(keys(p, 'frequencies')).not.toContain('T2:09:00:00');
    // Owned rows of the restored parents come along.
    expect(keys(p, 'route_networks')).not.toContain('R2');
    expect(keys(p, 'calendar_dates')).not.toContain('SA:20260704');
    // S3 is a stop T2 calls at, removed too: a parent of its stop_times.
    expect(r.parents).toContainEqual({ table: 'stops', key: 'S3' });
    expect(keys(p, 'stops')).not.toContain('S3');
  });

  it('lists removed children and restores them only when asked', async () => {
    const p = await pair();
    const without = revert(p, { table: 'routes', key: 'R2' });
    expect(without.children).toEqual([{ table: 'trips', key: 'T2' }]);
    expect(keys(p, 'trips')).toContain('T2');
    expect(keys(p, 'route_networks')).not.toContain('R2');

    const q = await pair();
    const withKids = revert(q, { table: 'routes', key: 'R2', children: true });
    expect(withKids.children).toEqual([{ table: 'trips', key: 'T2' }]);
    expect(keys(q, 'trips')).not.toContain('T2');
    expect(keys(q, 'stop_times')).not.toContain('T2');
  });

  it('restores the parent a reverted field points at again', async () => {
    const live: Csvs = {
      ...REF,
      routes:
        'route_id,agency_id,route_short_name,route_type,network_id\nR2,A,2,3,N1\nR3,A,3,3,N1\n',
      trips:
        'route_id,service_id,trip_id,shape_id\nR3,WD,T1,SH1\nR2,SA,T2,SH1\nR3,WD,T4,\n',
    };
    const p = await pair(REF, live);
    const r = revert(p, { table: 'trips', key: 'T1', fields: ['route_id'] });
    expect(r.parents).toEqual([{ table: 'routes', key: 'R1' }]);
    expect(keys(p, 'routes')).toEqual(['R3']);
    expect(keys(p, 'route_networks')).toEqual(['R3']);
  });

  it('deletes an added trip with its added stop_times and frequencies', async () => {
    const p = await pair();
    const r = revert(p, { table: 'trips', key: 'T3' });
    expect(r.label).toBe('Remove T3 from trips.txt');
    expect(keys(p, 'trips')).not.toContain('T3');
    expect(keys(p, 'stop_times')).not.toContain('T3');
    expect(p.diff.summary().frequencies?.added ?? 0).toBe(0);
  });

  it('reverts stop_times row by row, then the whole trip', async () => {
    const p = await pair();
    const time = revert(p, {
      table: 'stop_times',
      key: 'T1',
      rows: [{ live: '1', reference: '1' }],
      fields: ['arrival_time'],
    });
    expect(time.label).toBe('Revert 1 row of T1 in stop_times.txt');
    const t1 = () =>
      p.diff.list('stop_times', 0, 10).find((e) => e.key === 'T1');
    expect(t1()?.rows).toEqual({
      added: 1,
      removed: 1,
      changed: 1,
      formatting: 0,
    });
    expect(t1()?.changed).toEqual(['departure_time']);
    revert(p, { table: 'stop_times', key: 'T1', rows: [{ live: '4' }] });
    expect(t1()?.rows).toMatchObject({ added: 0, removed: 1 });
    revert(p, { table: 'stop_times', key: 'T1' });
    expect(t1()).toBeUndefined();
  });

  it('reverts only the named pair when another row shares a sequence', async () => {
    // A repeated reference stop_sequence 2 leaves its second row unpaired, so
    // it is a removed row with the changed row's sequence on its one side.
    const ref = {
      ...REF,
      stop_times:
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S1,1\nT1,08:10:00,08:10:00,S2,2\nT1,08:20:00,08:20:00,S3,2\n',
    };
    const live = {
      ...ref,
      stop_times:
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S1,1\nT1,08:11:00,08:11:00,S2,2\n',
    };
    const p = await pair(ref, live);
    const t1 = () =>
      p.diff.list('stop_times', 0, 10).find((e) => e.key === 'T1');
    expect(t1()?.rows).toMatchObject({ changed: 1, removed: 1 });
    const r = revert(p, {
      table: 'stop_times',
      key: 'T1',
      rows: [{ live: '2', reference: '2' }],
    });
    expect(r.label).toBe('Revert 1 row of T1 in stop_times.txt');
    expect(t1()?.rows).toMatchObject({ added: 0, changed: 0, removed: 1 });
  });

  it('reverts a shape whole', async () => {
    const p = await pair();
    revert(p, { table: 'shapes', key: 'SH1' });
    expect(p.diff.summary().shapes).toBeUndefined();
  });

  it('replaces rows of a table keyed on all fields', async () => {
    const p = await pair();
    for (const e of p.diff.list('attributions', 0, 10)) {
      revert(p, { table: 'attributions', key: e.key });
    }
    expect(p.diff.summary().attributions).toBeUndefined();
  });

  it('names a renamed id to take back and reverts the other fields', async () => {
    const live: Csvs = {
      ...REF,
      stops:
        'stop_id,stop_name,stop_lat,stop_lon,stop_desc,parent_station,location_type\nST,Station,47.0,8.0,,,1\nS1,One,47.0,8.0,,ST,0\nS9,Two,47.1,8.1,new,,0\nS3,Three,47.2,8.2,,,0\n',
      stop_times: REF.stop_times.replaceAll(',S2,', ',S9,'),
    };
    const p = await pair(REF, live);
    expect(p.diff.list('stops', 0, 10)).toEqual([
      expect.objectContaining({
        key: 'S9',
        renamedFrom: 'S2',
        changed: ['stop_id', 'stop_desc'],
      }),
    ]);
    const r = revert(p, { table: 'stops', key: 'S9' });
    expect(r.rename).toEqual({
      table: 'stops',
      keyField: 'stop_id',
      from: 'S9',
      to: 'S2',
    });
    expect(p.diff.list('stops', 0, 10)).toEqual([
      expect.objectContaining({ key: 'S9', changed: ['stop_id'] }),
    ]);
    const only = p.diff.revert(p.live, {
      table: 'stops',
      key: 'S9',
      fields: ['stop_id'],
    });
    expect(only?.ops).toEqual([]);
    expect(only?.label).toBe('Rename S9 back to S2 in stops.txt');
  });

  it('is null for a key not in the diff', async () => {
    const p = await pair();
    expect(p.diff.revert(p.live, { table: 'stops', key: 'S1' })).toBeNull();
  });

  it('takes every entry of a feed with many differences back', async () => {
    const tables = Object.keys((await pair()).diff.summary());
    for (const table of tables) {
      const listed = (await pair()).diff.list(table, 0, 10_000);
      for (const entry of listed) {
        const p = await pair();
        const r = revert(p, { table, key: entry.key });
        if (!r.rename) {
          expect(keys(p, table), `${table} ${entry.key}`).not.toContain(
            entry.key
          );
        }
      }
    }
  });
});
