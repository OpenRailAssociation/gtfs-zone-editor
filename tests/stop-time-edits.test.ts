/**
 * Timetable edits that add no stop keep every `stop_sequence` value, whatever
 * it is (time edits, clears, shifts and deletes in place, sort and reverse
 * dealt out again), and write the row meant when several share a number. Each
 * edit applies as one patch that undoes and redoes exactly, and
 * translations naming a row by `record_sub_id` follow it to its new number,
 * with no key used twice, or go when it is deleted.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#stop-sequence-numbers
 */

import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorFeed } from '../src/feed/editor-feed';
import { applyPatch } from '../src/feed/patch-apply';
import { batch, deleteOp } from '../src/feed/patch-build';
import {
  needsTranslations,
  stopTimeUpdateOps,
  tripRewriteOps,
  type TripRewrite,
} from '../src/feed/stop-time-ops';
import {
  TimetableDatabase,
  type StopTimeAt,
  type StopTimeEditPlan,
} from '../src/modules/timetable-database';
import { importZip, zipCsvs } from './feed-io';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

/** A feed of trip T from `stop@sequence@minute` tokens, and `sub:text` rows. */
async function feed(stops: string, translations: string[] = []) {
  const { store } = await importZip(
    zipCsvs({
      stop_times: [
        'trip_id,stop_id,stop_sequence,arrival_time,departure_time',
        ...stops.split(' ').map((token) => {
          const [stop, seq, minute] = token.split('@');
          const time = minute ? `08:${minute}:00` : '';
          return `T,${stop},${seq},${time},${time}`;
        }),
        '',
      ].join('\n'),
      translations: [
        'table_name,field_name,language,translation,record_id,record_sub_id,field_value',
        'stop_times,stop_headsign,fr,Autre,OTHER,2,',
        'stops,stop_name,fr,Gare,T,2,',
        'stop_times,stop_headsign,fr,Valeur,,,Value',
        ...translations.map((entry) => {
          const [sub, text] = entry.split(':');
          return `stop_times,stop_headsign,fr,${text},T,${sub},`;
        }),
        '',
      ].join('\n'),
    })
  );
  const db = new TimetableDatabase({
    read: async (_: string, trip: string) => store.stopTimesForTrip(trip),
  } as unknown as EditorFeed);
  return { store, db };
}

function stops(store: FeedStore): string {
  return store
    .stopTimesForTrip('T')
    .map((r) => `${r.stop_id}@${r.stop_sequence}`)
    .join(' ');
}

/** A stored row by its number, and its index where several share it. */
function at(stop_sequence: string, row = 0): StopTimeAt {
  return { stop_sequence, row };
}

/** The trip's rows as `stop@sequence@arrival`. */
function timed(store: FeedStore): string {
  return store
    .stopTimesForTrip('T')
    .map((r) => `${r.stop_id}@${r.stop_sequence}@${r.arrival_time.slice(3, 5)}`)
    .join(' ');
}

function translated(store: FeedStore): string[] {
  return store
    .rows('translations')
    .map(({ row }) => row)
    .filter((r) => r.table_name === 'stop_times' && r.record_id === 'T')
    .map((r) => `${r.record_sub_id}:${r.translation}`)
    .sort();
}

/** Apply a plan as the timetable does, through an undo and a redo. */
function commit(store: FeedStore, plan: StopTimeEditPlan | null): void {
  const rewrite = {
    before: plan!.beforeRows,
    after: plan!.afterRows,
    origins: plan!.origins,
  } as unknown as TripRewrite;
  const { deletes, updates, inserts } = tripRewriteOps(
    rewrite,
    needsTranslations(rewrite)
      ? store
          .find('translations', 'record_id', 'T')
          .map(({ row }) => row)
          .filter((row) => row.table_name === 'stop_times')
      : []
  );
  const patch = batch([...deletes, ...updates, ...inserts])!;
  const state = () => [
    // A column an undone edit added stays, empty.
    store
      .stopTimesForTrip('T')
      .map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v))),
    translated(store),
    store.rows('translations').length,
  ];
  const before = state();
  applyPatch(store, patch, 'forward');
  const after = state();
  applyPatch(store, patch, 'inverse');
  expect(state()).toEqual(before);
  applyPatch(store, patch, 'forward');
  expect(state()).toEqual(after);
}

describe('timetable edits', () => {
  it('keeps every number on a time edit, a clear and a delete', async () => {
    const { store, db } = await feed('A@1@00 B@10@10 C@20@20', ['10:b']);
    const plan = await db.planStopTimeEdit(
      'T',
      'B',
      'arrival',
      '08:09:00',
      at('10')
    );
    expect(plan.resultRow).toMatchObject({ stop_id: 'B', stop_sequence: '10' });
    commit(store, plan);
    expect(store.stopTimesForTrip('T')[1].arrival_time).toBe('08:09:00');
    commit(
      store,
      await db.planStopTimeEdit('T', 'B', 'arrival', null, at('10'))
    );
    expect(stops(store)).toBe('A@1 B@10 C@20');
    expect(translated(store)).toEqual(['10:b']);
    commit(store, await db.planStopTimeDelete('T', at('10')));
    expect(stops(store)).toBe('A@1 C@20');
  });

  it('deletes the translations of a deleted stop only', async () => {
    const { store, db } = await feed('A@1@00 B@2@10 C@3@20', [
      '1:a',
      '2:b',
      '4:nobody',
    ]);
    const others = () =>
      store
        .rows('translations')
        .map(({ row }) => row.translation)
        .sort();
    commit(store, await db.planStopTimeDelete('T', at('2')));
    expect(translated(store)).toEqual(['1:a', '4:nobody']);
    // Another trip's, another table's and the ones by value stay.
    expect(others()).toEqual(['Autre', 'Gare', 'Valeur', 'a', 'nobody']);
    // A stop added on the freed number starts without any.
    commit(
      store,
      await db.planStopTimeEdit(
        'T',
        'D',
        'arrival',
        '08:10:00',
        undefined,
        true,
        1
      )
    );
    expect(stops(store)).toBe('A@1 D@2 C@3');
    expect(translated(store)).toEqual(['1:a', '4:nobody']);
  });

  it('gives an added stop a free number and names it as the result', async () => {
    const { store, db } = await feed('A@10@00 C@20@20', ['20:c']);
    const add = (stop: string, at?: number) =>
      db.planStopTimeEdit(
        'T',
        stop,
        'arrival',
        '08:10:00',
        undefined,
        true,
        at
      );
    const plan = await add('B', 1);
    expect(plan.resultRow).toMatchObject({ stop_id: 'B', stop_sequence: '15' });
    commit(store, plan);
    commit(store, await add('D'));
    commit(store, await add('Z', 0));
    expect(stops(store)).toBe('Z@5 A@10 B@15 C@20 D@25');
    expect(translated(store)).toEqual(['20:c']);
  });

  it('shifts rows to the next gap, their translations with them', async () => {
    const { store, db } = await feed('A@1@00 B@2@10 C@3@20 D@9@30', [
      '1:a',
      '2:b',
      '3:c',
      '4:nobody',
      '9:d',
    ]);
    const plan = await db.planFlexStopTimeInsert(
      'T',
      { kind: 'location', id: 'Z' },
      '08:05:00',
      1
    );
    expect(plan.resultRow).toMatchObject({
      location_id: 'Z',
      stop_sequence: '2',
    });
    commit(store, plan);
    expect(stops(store)).toBe('A@1 @2 B@3 C@4 D@9');
    // The row named by none loses its key to the moved one.
    expect(translated(store)).toEqual(['1:a', '3:b', '4:c', '9:d']);
  });

  it('deals the same numbers out again when sorting and reversing', async () => {
    const { store, db } = await feed('A@5@20 B@7@00 C@30@30', ['5:a', '7:b']);
    const sorted = await db.planTripResort('T');
    expect(sorted?.movedCount).toBe(2);
    commit(store, sorted);
    expect(stops(store)).toBe('B@5 A@7 C@30');
    expect(translated(store)).toEqual(['5:b', '7:a']);
    commit(store, await db.planTripReverse('T'));
    expect(stops(store)).toBe('C@5 A@7 B@30');
    expect(translated(store)).toEqual(['30:b', '7:a']);
    expect(await db.planTripResort('T')).toBeNull();
  });

  // In trip order, so the row index of each token is its place here.
  const ODD: [string, string][] = [
    ['repeated', 'A@1@00 B@1@10 C@2@20'],
    ['repeated at one stop', 'A@1@00 A@1@10 C@2@20'],
    ['negative', 'A@-3@00 B@1@10 C@2@20'],
    ['decimal', 'A@1@00 B@1.5@10 C@2@20'],
    ['non-numeric', 'A@1@00 B@2@10 C@x@20'],
    ['empty', 'A@1@00 B@@10 C@@20'],
  ];

  it.each(ODD)(
    'keeps %s numbers when a time or a field changes',
    async (_, rows) => {
      for (const row of [0, 1, 2]) {
        const { store, db } = await feed(rows);
        const read = store.stopTimesForTrip('T');
        const token = rows.split(' ')[row];
        const { stop_id, stop_sequence } = read[row];
        const wanted = rows.replace(token, `${token.slice(0, -2)}59`);
        const plan = await db.planStopTimeEdit(
          'T',
          stop_id,
          'arrival',
          '08:59:00',
          at(stop_sequence, row)
        );
        expect(plan.isInsert).toBe(false);
        commit(store, plan);
        expect(timed(store)).toBe(wanted);

        const other = await feed(rows);
        const patch = batch(
          stopTimeUpdateOps(read, [
            {
              before: read[row],
              after: { ...read[row], arrival_time: '08:59:00' },
            },
          ])
        )!;
        applyPatch(other.store, patch, 'forward');
        expect(timed(other.store)).toBe(wanted);
        applyPatch(other.store, patch, 'inverse');
        expect(timed(other.store)).toBe(rows);
      }
    }
  );

  it.each(ODD)('keeps %s numbers when a stop is removed', async (_, rows) => {
    for (const row of [0, 1, 2]) {
      const { store, db } = await feed(rows);
      const { stop_sequence } = store.stopTimesForTrip('T')[row];
      commit(store, await db.planStopTimeDelete('T', at(stop_sequence, row)));
      expect(timed(store)).toBe(
        rows
          .split(' ')
          .filter((_token, i) => i !== row)
          .join(' ')
      );
    }
  });

  it.each(ODD)('deals %s numbers out again on a reverse', async (_, rows) => {
    const { store, db } = await feed(rows);
    const numbers = store.stopTimesForTrip('T').map((r) => r.stop_sequence);
    const stopIds = store.stopTimesForTrip('T').map((r) => r.stop_id);
    commit(store, await db.planTripShift('T', 60));
    commit(store, await db.planTripReverse('T'));
    const after = store.stopTimesForTrip('T');
    expect(after.map((r) => r.stop_sequence)).toEqual(numbers);
    expect(after.map((r) => r.stop_id)).toEqual(stopIds.reverse());
  });

  it('moves only the repeated number an added stop goes before', async () => {
    const { store, db } = await feed('A@1@00 B@1@10 C@5@20 D@5@30', ['1:a']);
    commit(
      store,
      await db.planStopTimeEdit(
        'T',
        'N',
        'arrival',
        '08:05:00',
        undefined,
        true,
        1
      )
    );
    expect(stops(store)).toBe('A@1 N@2 B@3 C@5 D@5');
    expect(translated(store)).toEqual(['1:a']);
  });

  it('refuses a repeated number whose row it cannot tell', async () => {
    const { db } = await feed('A@1@00 B@1@10 C@2@20');
    await expect(db.planStopTimeDelete('T', at('1', 2))).rejects.toThrow(
      'none is row 2'
    );
  });

  it('takes back exactly the row that got a number already used', async () => {
    const { store } = await feed('A@1@00 B@2@10');
    const rows = store.stopTimesForTrip('T');
    const patch = batch(
      stopTimeUpdateOps(rows, [
        { before: rows[1], after: { ...rows[1], stop_sequence: '1' } },
      ])
    )!;
    applyPatch(store, patch, 'forward');
    expect(timed(store)).toBe('A@1@00 B@1@10');
    applyPatch(store, patch, 'inverse');
    expect(timed(store)).toBe('A@1@00 B@2@10');
  });

  it('deletes the row meant among repeats, and undoes in order', async () => {
    const { store } = await feed('A@1@00 B@1@10 C@2@20');
    const [, b] = store.stopTimesForTrip('T');
    applyPatch(store, deleteOp('stop_times', b), 'forward');
    expect(timed(store)).toBe('A@1@00 C@2@20');

    const whole = await feed('A@1@00 B@1@10 C@2@20');
    const patch = batch(
      whole.store.stopTimesForTrip('T').map((r) => deleteOp('stop_times', r))
    )!;
    applyPatch(whole.store, patch, 'forward');
    applyPatch(whole.store, patch, 'inverse');
    expect(timed(whole.store)).toBe('A@1@00 B@1@10 C@2@20');
  });
});
