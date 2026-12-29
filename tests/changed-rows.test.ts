/**
 * The Files grid's "Only changed rows" view. The worker pages differing rows
 * straight from the diff: every live one, however far down its table, then
 * the removed ones, each page within its row budget even when one trip or
 * shape is longer than it. Removed rows never enter the editable rows, and an
 * edit made by a row's index in the view changes that row and no other, after
 * which a row that stopped differing is found no more.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { describe, expect, it } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { DiffRow, DiffRowCursor } from '../src/feed/diff-rows';
import { FeedDiff } from '../src/feed/feed-diff';
import { applyPatch } from '../src/feed/patch-apply';
import { batch, touchedKeys, updateOp } from '../src/feed/patch-build';
import {
  changedRowRevert,
  ghostRowHtml,
  rematchChangedRows,
  splitChangedRows,
} from '../src/utils/changed-rows';
import { splitPendingCells } from '../src/utils/raw-table-pending';
import { importZip, zipCsvs, type Csvs } from './feed-io';

async function store(csvs: Csvs): Promise<FeedStore> {
  return (await importZip(zipCsvs(csvs))).store;
}

async function compare(reference: Csvs, live: Csvs) {
  const liveStore = await store(live);
  const diff = FeedDiff.compute(await store(reference), liveStore);
  return { diff, live: liveStore };
}

/** Every page of `limit` rows. */
function pages(diff: FeedDiff, live: FeedStore, table: string, limit: number) {
  const out: DiffRow[][] = [];
  let cursor: DiffRowCursor | null = null;
  do {
    const page = diff.rows(live, table, cursor, limit);
    out.push(page.rows);
    cursor = page.next;
  } while (cursor);
  return out;
}

function csv(header: string, rows: string[]): string {
  return `${header}\n${rows.join('\n')}\n`;
}

/** `n` stops; `name` gives a stop's name, null leaves the stop out. */
function stops(n: number, name: (i: number) => string | null): string {
  const rows: string[] = [];
  for (let i = 0; i < n; i++) {
    const text = name(i);
    if (text !== null) {
      rows.push(`S${i},${text},${(i % 80) + 0.5},${Math.floor(i / 80) * 0.01}`);
    }
  }
  return csv('stop_id,stop_name,stop_lat,stop_lon', rows);
}

const TIMES = 'trip_id,arrival_time,departure_time,stop_id,stop_sequence';

/** One trip's rows, five minutes apart, from [stop, minute] pairs. */
function trip(id: string, calls: [string, number][]): string[] {
  return calls.map(([stop, minute], i) => {
    const time = `08:${String(minute).padStart(2, '0')}:00`;
    return `${id},${time},${time},${stop},${i + 1}`;
  });
}

const calls = (n: number, shift = 0): [string, number][] =>
  Array.from({ length: n }, (_, i) => [`S${i}`, i + shift]);

function shape(id: string, n: number, lon = 8): string[] {
  return Array.from(
    { length: n },
    (_, i) => `${id},${(47 + i * 0.01).toFixed(2)},${lon},${i + 1}`
  );
}
const POINTS = 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence';

describe('diffRows', () => {
  it('pages the live rows, then the removed ones, with no empty page', async () => {
    const { diff, live } = await compare(
      { stops: stops(10, (i) => (i === 9 ? null : `Stop ${i}`)) },
      {
        stops: stops(10, (i) =>
          i < 2 ? null : i === 3 || i === 5 ? `New ${i}` : `Stop ${i}`
        ),
      }
    );
    const got = pages(diff, live, 'stops', 2);
    expect(got.map((p) => p.length)).toEqual([2, 2, 1]);
    const rows = got.flat();
    expect(rows.map((r) => r.kind)).toEqual([
      'changed',
      'changed',
      'added',
      'removed',
      'removed',
    ]);
    expect(rows.slice(3).map((r) => r.reference?.stop_id)).toEqual([
      'S0',
      'S1',
    ]);
    expect(pages(diff, live, 'stops', 5).map((p) => p.length)).toEqual([5]);
  });

  it('reaches a change past the rows the full grid loads', async () => {
    const n = 100_050;
    const { diff, live } = await compare(
      { stops: stops(n, (i) => `Stop ${i}`) },
      { stops: stops(n, (i) => (i === n - 1 ? 'Last' : `Stop ${i}`)) }
    );
    const { rows, next } = diff.rows(live, 'stops', null, 1000);
    expect(next).toBeNull();
    expect(rows).toMatchObject([
      { kind: 'changed', changed: ['stop_name'], live: { stop_name: 'Last' } },
    ]);
  }, 60_000);

  it('gives a formatting-only change, flagged', async () => {
    const { diff, live } = await compare(
      { stops: 'stop_id,stop_name,stop_lat,stop_lon\nS1,One,47.0,8.0\n' },
      { stops: 'stop_id,stop_name,stop_lat,stop_lon\nS1,One,47,8.0\n' }
    );
    expect(diff.rows(live, 'stops', null, 10).rows).toMatchObject([
      { kind: 'changed', changed: ['stop_lat'], formatting: true },
    ]);
  });

  it('keeps the budget inside a trip and leaves unchanged rows out', async () => {
    const { diff, live } = await compare(
      {
        stop_times: csv(TIMES, [
          ...trip('T1', calls(7)),
          ...trip('T2', calls(4)),
          ...trip('GONE', calls(3)),
        ]),
      },
      {
        stop_times: csv(TIMES, [
          ...trip('T1', calls(7, 1)),
          ...trip('T2', [
            ['S0', 0],
            ['S1', 1],
            ['S2', 9],
            ['S3', 3],
          ]),
          ...trip('NEW', calls(2, 30)),
        ]),
      }
    );
    const got = pages(diff, live, 'stop_times', 3);
    expect(got.map((p) => p.length)).toEqual([3, 3, 3, 3, 1]);
    const rows = got.flat();
    expect(rows.map((r) => `${r.key} ${r.kind}`)).toEqual([
      ...Array<string>(7).fill('T1 changed'),
      'T2 changed',
      'NEW added',
      'NEW added',
      ...Array<string>(3).fill('GONE removed'),
    ]);
    expect(
      new Set(rows.map((r) => JSON.stringify([r.live, r.reference]))).size
    ).toBe(rows.length);
  });

  it('puts a stop taken out of a live trip after every live row', async () => {
    const { diff, live } = await compare(
      {
        stop_times: csv(TIMES, [
          ...trip('T1', calls(3)),
          ...trip('T2', calls(3)),
        ]),
      },
      {
        stop_times: csv(TIMES, [
          ...trip('T1', calls(3)).filter((_, i) => i !== 1),
          ...trip('T2', calls(3, 1)),
        ]),
      }
    );
    const { rows } = diff.rows(live, 'stop_times', null, 100);
    expect(rows.map((r) => r.key)).toEqual(['T2', 'T2', 'T2', 'T1']);
    expect(rows[3]).toMatchObject({
      kind: 'removed',
      group: 'changed',
      live: null,
      reference: { stop_id: 'S1' },
    });
  });

  it('gives every point of a renamed shape, its id the only change', async () => {
    const { diff, live } = await compare(
      { shapes: csv(POINTS, shape('OLD', 4)) },
      { shapes: csv(POINTS, shape('NEW', 4)) }
    );
    const got = pages(diff, live, 'shapes', 3);
    expect(got.map((p) => p.length)).toEqual([3, 1]);
    expect(got[0][0]).toMatchObject({
      kind: 'changed',
      changed: ['shape_id'],
      renamedFrom: 'OLD',
      live: { shape_id: 'NEW' },
    });
    expect(changedRowRevert('shapes', got[0][0])).toEqual({
      key: 'NEW',
      action: 'revertShape',
    });
  });

  it('lists the columns only the reference has values in', async () => {
    const { diff, live } = await compare(
      { stops: 'stop_id,stop_name,platform_code,zone_id\nS1,One,A,\n' },
      { stops: 'stop_id,stop_name\nS1,One\n' }
    );
    expect(diff.rows(live, 'stops', null, 10).columns).toEqual([
      'stop_id',
      'stop_name',
      'platform_code',
    ]);
  });

  it('gives a table with every row removed its reference columns', async () => {
    const levels = 'level_id,level_index\nL1,0\nL2,1\n';
    const { diff, live } = await compare(
      { stops: stops(1, () => 'One'), levels },
      { stops: stops(1, () => 'One') }
    );
    const page = diff.rows(live, 'levels', null, 10);
    expect(page.columns).toEqual(['level_id', 'level_index']);
    expect(page.rows.map((r) => r.kind)).toEqual(['removed', 'removed']);
  });

  it('gives nothing for an unchanged table and refuses a file', async () => {
    const same = { stops: stops(2, (i) => `Stop ${i}`) };
    const { diff, live } = await compare(same, same);
    expect(diff.rows(live, 'stops', null, 10)).toMatchObject({
      rows: [],
      next: null,
    });
    expect(() => diff.rows(live, 'notes.md', null, 10)).toThrow(/not a table/);
  });
});

/** Type `value` into `col` of the view's row `index` and save, as the grid does. */
function editRow(
  diff: FeedDiff,
  live: FeedStore,
  table: string,
  index: number,
  col: string,
  value: string
) {
  const { rows } = diff.rows(live, table, null, 100);
  const shown = splitChangedRows(table, rows).live.map((r) => ({ ...r.live }));
  const before = new Map([[index, { ...shown[index] } as never]]);
  shown[index][col] = value;
  const { rows: toSave } = splitPendingCells(
    new Map([
      [`${index}-${col}`, { rowIndex: index, col, value, committed: true }],
    ]),
    before,
    false
  );
  const patch = batch(
    [...toSave.values()].map((r) => updateOp(table, r.before, r.after))
  )!;
  applyPatch(live, patch, 'forward');
  diff.update(live, touchedKeys(patch));
  return { shown, fresh: diff.rows(live, table, null, 100).rows };
}

describe('editing in the changed rows view', () => {
  it('saves to the row shown, which leaves once it is back', async () => {
    const { diff, live } = await compare(
      { stops: stops(8, (i) => `Stop ${i}`) },
      {
        stops: stops(8, (i) =>
          i === 0 ? null : i === 4 || i === 6 ? `New ${i}` : `Stop ${i}`
        ),
      }
    );
    const { shown, fresh } = editRow(
      diff,
      live,
      'stops',
      1,
      'stop_name',
      'Stop 6'
    );
    expect(live.rows('stops').map(({ row }) => row.stop_name)).toEqual([
      'Stop 1',
      'Stop 2',
      'Stop 3',
      'New 4',
      'Stop 5',
      'Stop 6',
      'Stop 7',
    ]);
    expect(rematchChangedRows('stops', shown, fresh)).toMatchObject([
      { key: 'S4' },
      null,
    ]);
    expect(fresh.map((r) => r.kind)).toEqual(['changed', 'removed']);
  });

  it('saves to the right stop time of the right trip', async () => {
    const { diff, live } = await compare(
      {
        stop_times: csv(TIMES, [
          ...trip('T1', calls(3)),
          ...trip('T2', calls(3)),
        ]),
      },
      {
        stop_times: csv(TIMES, [
          ...trip('T1', [
            ['S0', 0],
            ['S1', 1],
            ['S2', 5],
          ]),
          ...trip('T2', [
            ['S0', 0],
            ['S1', 1],
            ['S2', 6],
          ]),
        ]),
      }
    );
    const { shown, fresh } = editRow(
      diff,
      live,
      'stop_times',
      1,
      'arrival_time',
      '08:05:30'
    );
    expect(live.stopTimesForTrip('T1')[2].arrival_time).toBe('08:05:00');
    expect(live.stopTimesForTrip('T2').map((r) => r.arrival_time)).toEqual([
      '08:00:00',
      '08:01:00',
      '08:05:30',
    ]);
    expect(
      rematchChangedRows('stop_times', shown, fresh).map((r) => r?.key)
    ).toEqual(['T1', 'T2']);
  });
});

describe('read-only rows', () => {
  const removed: DiffRow = {
    key: 'S1',
    kind: 'removed',
    changed: [],
    formatting: false,
    reference: { stop_id: 'S1', stop_name: '<One>' },
    live: null,
  };

  it('keeps removed rows out of the editable ones', () => {
    const live: DiffRow = {
      ...removed,
      key: 'S2',
      kind: 'added',
      reference: null,
      live: { stop_id: 'S2' },
    };
    expect(splitChangedRows('stops', [live, removed])).toEqual({
      live: [live],
      ghosts: [removed],
    });
  });

  it('draws them struck, with no input and no row index', () => {
    const html = ghostRowHtml('stops', ['stop_id', 'stop_name'], removed);
    expect(html).toContain('data-diff-removed');
    expect(html).toContain('line-through');
    expect(html).toContain('&lt;One&gt;');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('data-row=');
  });

  it('treats a service renamed in calendar_dates alone as read-only', async () => {
    const dates = (id: string) =>
      csv(
        'service_id,date,exception_type',
        ['20260105', '20260106', '20260107'].map((d) => `${id},${d},1`)
      );
    const feed = (id: string): Csvs => ({
      calendar_dates: dates(id),
      routes: 'route_id,route_short_name,route_type\nR1,1,3\n',
      trips: `route_id,service_id,trip_id\nR1,${id},T1\n`,
    });
    const { diff, live } = await compare(feed('OLD'), feed('NEW'));
    const { rows } = diff.rows(live, 'calendar_dates', null, 10);
    expect(rows).toMatchObject([{ key: 'NEW', renamedFrom: 'OLD' }]);
    expect(splitChangedRows('calendar_dates', rows).live).toEqual([]);
    const html = ghostRowHtml(
      'calendar_dates',
      ['service_id', 'date'],
      rows[0]
    );
    expect(html).toContain('NEW');
    expect(html).not.toContain('line-through');
  });
});
