/**
 * The timetable hides no stop_times difference of a shown trip: every
 * added, changed (any column, formatting only included) and removed row is
 * placed on the strip position of its cell, a removed and an added row
 * sharing a station's cell are one change, a removed row follows its stop's rename and sits between its neighbours on
 * a loop and on its station row when the strip folds its platform there, and
 * a removed row whose stop has no strip row is dropped.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { describe, expect, it, vi } from 'vitest';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { StopTimeRef } from 'gtfs-zone-web-common/gtfs/types';
import type { DiffGroupEntity } from '../src/feed/feed-diff';
import { stopTimeCellDiffs } from '../src/utils/timetable-stop-time-diff';

type Pair = DiffGroupEntity['pairs'][number];

function st(stop_id: string, stop_sequence: string, time = '08:00:00'): Row {
  return {
    trip_id: 'T1',
    stop_id,
    stop_sequence,
    arrival_time: time,
    departure_time: time,
  };
}

function pair(
  kind: Pair['kind'],
  reference: Row | null,
  live: Row | null,
  changed: string[] = [],
  formatting = false
): Pair {
  return { kind, reference, live, changed, formatting };
}

function entity(pairs: Pair[]): DiffGroupEntity {
  return {
    key: 'T1',
    kind: 'changed',
    changed: [],
    formatting: false,
    rows: { added: 0, removed: 0, changed: 0, formatting: 0 },
    pairs,
  };
}

function strip(...ids: string[]): StopTimeRef[] {
  return ids.map((id) => ({ kind: 'stop', id }));
}

/** The live rows by strip position, as `[position, stop_sequence]`. */
function editable(...rows: Array<[number, string]>) {
  return new Map(rows.map(([p, stop_sequence]) => [p, { stop_sequence }]));
}

const NONE = new Map<string, string>();
const OWN = (stop_id: string) => stop_id;

describe('stopTimeCellDiffs', () => {
  it('marks only the changed row among ones sharing a number', () => {
    const old = st('B', '1');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('A', '1'), st('A', '1')),
        pair('changed', old, st('B', '1', '08:05:00'), ['arrival_time']),
        pair('unchanged', st('C', '1'), st('C', '1')),
      ]),
      editable([0, '1'], [1, '1'], [2, '1']),
      strip('A', 'B', 'C'),
      NONE,
      OWN
    );
    expect([...cells.keys()]).toEqual([1]);
  });

  it('places a changed time on its live row', () => {
    const old = st('A', '2', '08:00:00');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('changed', old, st('A', '2', '08:05:00'), [
          'arrival_time',
          'departure_time',
        ]),
      ]),
      editable([0, '1'], [1, '2']),
      strip('S', 'A'),
      NONE,
      OWN
    );
    expect([...cells]).toEqual([
      [
        1,
        {
          kind: 'changed',
          old,
          fields: ['arrival_time', 'departure_time'],
          formatting: false,
        },
      ],
    ]);
  });

  it('reports a changed column other than a time', () => {
    const old = st('A', '1');
    const cells = stopTimeCellDiffs(
      entity([
        pair('changed', old, { ...st('A', '1'), pickup_type: '1' }, [
          'pickup_type',
        ]),
      ]),
      editable([3, '1']),
      strip('X', 'Y', 'Z', 'A'),
      NONE,
      OWN
    );
    expect(cells.get(3)).toEqual({
      kind: 'changed',
      old,
      fields: ['pickup_type'],
      formatting: false,
    });
  });

  it('reports a formatting-only change as such', () => {
    const old = st('A', '1', '8:00:00');
    const cells = stopTimeCellDiffs(
      entity([
        pair('changed', old, st('A', '1', '08:00:00'), ['arrival_time'], true),
      ]),
      editable([0, '1']),
      strip('A'),
      NONE,
      OWN
    );
    expect(cells.get(0)).toMatchObject({ kind: 'changed', formatting: true });
  });

  it('places an added row on its live row', () => {
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('added', null, st('B', '2')),
      ]),
      editable([0, '1'], [2, '2']),
      strip('S', 'A', 'B'),
      NONE,
      OWN
    );
    expect([...cells]).toEqual([[2, { kind: 'added' }]]);
  });

  it('places a removed row on the strip row of its stop', () => {
    const reference = st('A', '2');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('removed', reference, null),
        pair('unchanged', st('E', '3'), st('E', '3')),
      ]),
      editable([0, '1'], [2, '3']),
      strip('S', 'A', 'E'),
      NONE,
      OWN
    );
    expect([...cells]).toEqual([[1, { kind: 'removed', reference }]]);
  });

  it('drops a removed row whose stop has no strip row, and logs it', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('removed', st('GONE', '2'), null),
      ]),
      editable([0, '1']),
      strip('S'),
      NONE,
      OWN
    );
    expect(cells.size).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('1 removed'));
    log.mockRestore();
  });

  it('places a removed row of a loop between its paired neighbours', () => {
    const reference = st('L', '4');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('L', '1'), st('L', '1')),
        pair('unchanged', st('B', '2'), st('B', '2')),
        pair('unchanged', st('C', '3'), st('C', '3')),
        pair('removed', reference, null),
        pair('unchanged', st('D', '5'), st('D', '5')),
      ]),
      editable([0, '1'], [1, '2'], [3, '3'], [6, '5']),
      strip('L', 'B', 'L', 'C', 'X', 'L', 'D'),
      NONE,
      OWN
    );
    expect([...cells]).toEqual([[5, { kind: 'removed', reference }]]);
  });

  it('places a removed row of a renamed stop on its live id', () => {
    const reference = st('OLD', '2');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('removed', reference, null),
      ]),
      editable([0, '1']),
      strip('S', 'NEW'),
      new Map([['OLD', 'NEW']]),
      OWN
    );
    expect([...cells]).toEqual([[1, { kind: 'removed', reference }]]);
  });

  it('places a renumbered row on its live row', () => {
    const old = st('A', '2');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('changed', old, st('A', '3'), ['stop_sequence'], true),
      ]),
      editable([0, '1'], [2, '3']),
      strip('S', 'A', 'A'),
      NONE,
      OWN
    );
    expect([...cells]).toEqual([
      [
        2,
        { kind: 'changed', old, fields: ['stop_sequence'], formatting: true },
      ],
    ]);
  });

  it('shows a trip moved to another platform as one changed row', () => {
    const old = st('P1', '2');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('removed', old, null),
        pair('added', null, st('P2', '3')),
      ]),
      editable([0, '1'], [1, '3']),
      strip('S', 'STATION'),
      NONE,
      (stop_id) => (stop_id.startsWith('P') ? 'STATION' : stop_id)
    );
    expect([...cells]).toEqual([
      [
        1,
        {
          kind: 'changed',
          old,
          fields: ['stop_id', 'stop_sequence'],
          formatting: false,
          replaced: true,
        },
      ],
    ]);
  });

  it('places a removed row at a folded platform on its station row', () => {
    const reference = st('P1', '2');
    const cells = stopTimeCellDiffs(
      entity([
        pair('unchanged', st('S', '1'), st('S', '1')),
        pair('removed', reference, null),
        pair('unchanged', st('E', '3'), st('E', '3')),
      ]),
      editable([0, '1'], [2, '3']),
      strip('S', 'STATION', 'E'),
      NONE,
      (stop_id) => (stop_id === 'P1' ? 'STATION' : stop_id)
    );
    expect([...cells]).toEqual([[1, { kind: 'removed', reference }]]);
  });
});
