/**
 * A raw-grid row of stop_times or shapes shows the diff of its own pair in
 * its trip's or shape's entity: rows pair on their sequence compared as a
 * number, a repeated sequence takes the pair whose live row it equals, an
 * unchanged pair marks nothing, and a renamed group marks its id column on
 * every row with the reference id. A stop_times row reverts alone by its
 * pair's stop_sequence on each side, inside a changed trip only; a shape reverts whole.
 * A row whose only difference is a renamed id renames its trip or shape back.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { describe, expect, it } from 'vitest';
import type { DiffGroupRow } from '../src/feed/diff-groups';
import type { DiffGroupEntity } from '../src/feed/feed-diff';
import { groupRowDiff, groupRowRevert } from '../src/utils/diff-group-rows';
import { groupFieldDiff } from '../src/modules/page-diff';

function st(seq: string, time: string, trip = 'T1'): Record<string, string> {
  return { trip_id: trip, stop_sequence: seq, arrival_time: time };
}

function pair(
  kind: DiffGroupRow['kind'],
  reference: Record<string, string> | null,
  live: Record<string, string> | null,
  changed: string[] = [],
  formatting = false
): DiffGroupRow {
  return { kind, reference, live, changed, formatting };
}

function entity(
  pairs: DiffGroupRow[],
  extra: Partial<DiffGroupEntity> = {}
): DiffGroupEntity {
  return {
    key: 'T1',
    kind: 'changed',
    changed: ['arrival_time'],
    formatting: false,
    rows: { added: 0, removed: 0, changed: 0, formatting: 0 },
    pairs,
    ...extra,
  };
}

describe('groupRowDiff', () => {
  const e = entity([
    pair('unchanged', st('1', '08:00:00'), st('1', '08:00:00')),
    pair('changed', st('2', '08:05:00'), st('02', '08:06:00'), [
      'arrival_time',
    ]),
    pair('removed', st('3', '08:10:00'), null),
    pair('added', null, st('4', '08:15:00')),
  ]);

  it('marks a changed row found by its sequence as a number', () => {
    const row = groupRowDiff('stop_times', e, st('2', '08:06:00'));
    expect(row).toMatchObject({ kind: 'changed', renamedId: false });
    expect(groupFieldDiff('stop_times', e, row!, 'arrival_time')).toEqual({
      state: 'changed',
      formatting: false,
      old: '08:05:00',
      renamed: false,
    });
    expect(groupFieldDiff('stop_times', e, row!, 'stop_sequence')).toBeNull();
  });

  it('marks an added row and none of its fields', () => {
    const row = groupRowDiff('stop_times', e, st('4', '08:15:00'));
    expect(row?.kind).toBe('added');
    expect(groupFieldDiff('stop_times', e, row!, 'arrival_time')).toBeNull();
  });

  it('leaves an unchanged row unmarked', () => {
    expect(groupRowDiff('stop_times', e, st('1', '08:00:00'))).toBeNull();
  });

  it('takes the pair whose live row the grid row equals', () => {
    const repeated = entity([
      pair('unchanged', st('5', '09:00:00'), st('5', '09:00:00')),
      pair('added', null, st('5', '09:30:00')),
    ]);
    expect(
      groupRowDiff('stop_times', repeated, st('5', '09:30:00'))?.kind
    ).toBe('added');
    expect(groupRowDiff('stop_times', repeated, st('5', '09:00:00'))).toBe(
      null
    );
  });

  it('marks the id column of every row of a renamed shape', () => {
    const pt = { shape_id: 'B', shape_pt_sequence: '1', shape_pt_lat: '1' };
    const renamed = entity([pair('unchanged', { ...pt, shape_id: 'A' }, pt)], {
      key: 'B',
      changed: ['shape_id'],
      renamedFrom: 'A',
    });
    const row = groupRowDiff('shapes', renamed, pt);
    expect(row).toMatchObject({ kind: 'changed', renamedId: true });
    expect(groupFieldDiff('shapes', renamed, row!, 'shape_id')).toEqual({
      state: 'changed',
      formatting: false,
      old: 'A',
      renamed: true,
    });
    expect(groupFieldDiff('shapes', renamed, row!, 'shape_pt_lat')).toBeNull();
  });

  it('refuses a table not diffed per group', () => {
    expect(() => groupRowDiff('stops', e, {})).toThrow();
  });
});

describe('groupRowRevert', () => {
  const e = entity([
    pair('changed', st('2', '08:05:00'), st('02', '08:06:00'), [
      'arrival_time',
    ]),
    pair('added', null, st('4', '08:15:00')),
  ]);

  it('reverts a changed stop_times row by the two sequences of its pair', () => {
    const row = groupRowDiff('stop_times', e, st('2', '08:06:00'));
    expect(groupRowRevert('stop_times', 'changed', row)).toEqual({
      action: 'revert',
      rows: [{ live: '02', reference: '2' }],
    });
  });

  it('removes an added row of a changed trip', () => {
    const row = groupRowDiff('stop_times', e, st('4', '08:15:00'));
    expect(groupRowRevert('stop_times', 'changed', row)).toEqual({
      action: 'remove',
      rows: [{ live: '4' }],
    });
  });

  it('offers none in an added trip', () => {
    expect(groupRowRevert('stop_times', 'added', null)).toBeNull();
  });

  it('renames the trip or shape back for a renamed id alone', () => {
    const renamed = {
      kind: 'changed' as const,
      formatting: false,
      pair: null,
      renamedId: true,
    };
    expect(groupRowRevert('stop_times', 'changed', renamed)).toEqual({
      action: 'renameBack',
    });
    expect(groupRowRevert('shapes', 'changed', renamed)).toEqual({
      action: 'revertShape',
    });
  });

  it('reverts or removes a shape whole', () => {
    const pt = { shape_id: 'S1', shape_pt_sequence: '1' };
    const row = {
      kind: 'changed' as const,
      formatting: false,
      pair: pair('changed', pt, pt, ['shape_pt_lat']),
      renamedId: false,
    };
    expect(groupRowRevert('shapes', 'changed', row)).toEqual({
      action: 'revertShape',
    });
    expect(groupRowRevert('shapes', 'added', null)).toEqual({
      action: 'removeShape',
    });
  });
});
