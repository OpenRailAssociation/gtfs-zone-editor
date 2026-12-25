/**
 * In diff mode the timetable offers a revert for each of its differences,
 * naming exactly the row pairs the worker should take back, by their
 * stop_sequence on each side: a changed cell its pair (a removed row shown in
 * an added one's cell both pairs), an added cell its live sequence, a removed
 * row its reference one, a removed trip or headway period its own entry. A
 * row that only has another number offers none, and none shows while diff
 * mode is off.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  removedStopTimeLine,
  stopTimeCellMarker,
  stopTimeRevertRows,
} from '../src/utils/timetable-cell-diff';
import {
  renderRemovedPeriodCell,
  renderRemovedTrips,
} from '../src/utils/timetable-trip-diff';
import type { StopTimeCellDiff } from '../src/utils/timetable-stop-time-diff';

const diffMode = vi.hoisted(() => ({ on: false }));
vi.mock('../src/modules/page-diff', () => ({
  pageDiffOn: () => diffMode.on,
}));

const changed: StopTimeCellDiff = {
  kind: 'changed',
  old: { trip_id: 't1', stop_sequence: '3', arrival_time: '08:00:00' },
  fields: ['arrival_time'],
  formatting: false,
};

const replaced: StopTimeCellDiff = { ...changed, replaced: true };

/** The row pairs a revert button names. */
function rowsOf(html: string): unknown {
  const attr = /data-rows="([^"]*)"/.exec(html)?.[1];
  return attr === undefined
    ? undefined
    : JSON.parse(attr.replaceAll('&quot;', '"'));
}

const removed = {
  trip_id: 't1',
  stop_sequence: '4',
  arrival_time: '08:10:00',
};

describe('stopTimeRevertRows', () => {
  it('names the pair by the sides it has', () => {
    expect(stopTimeRevertRows(changed, '3')).toEqual([
      { live: '3', reference: '3' },
    ]);
    expect(stopTimeRevertRows(changed, '03')).toEqual([
      { live: '03', reference: '3' },
    ]);
    expect(stopTimeRevertRows({ kind: 'added' }, '7')).toEqual([{ live: '7' }]);
    expect(
      stopTimeRevertRows({ kind: 'removed', reference: removed }, undefined)
    ).toEqual([{ reference: '4' }]);
  });

  it('names a replaced row as its removed and its added pair', () => {
    expect(stopTimeRevertRows(replaced, '5')).toEqual([
      { reference: '3' },
      { live: '5' },
    ]);
  });

  it('names nothing for another number alone, which its trip reverts', () => {
    const renumbered = { ...changed, fields: ['stop_sequence'] };
    expect(stopTimeRevertRows(renumbered, '5')).toBeNull();
    expect(stopTimeRevertRows(renumbered, '03')).toEqual([
      { live: '03', reference: '3' },
    ]);
  });
});

describe('timetable revert buttons', () => {
  beforeEach(() => {
    diffMode.on = true;
  });
  afterEach(() => {
    diffMode.on = false;
  });

  it('reverts a changed cell and deletes an added one by stop_sequence', () => {
    const live = (field: string) =>
      field === 'stop_sequence' ? '5' : undefined;
    const marker = stopTimeCellMarker(replaced, live, 't"1');
    expect(marker).toContain('data-diff-revert');
    expect(marker).toContain('data-table="stop_times"');
    expect(marker).toContain('data-key="t&quot;1"');
    expect(marker).toContain('data-diff-whole');
    expect(rowsOf(marker)).toEqual([{ reference: '3' }, { live: '5' }]);
    expect(marker).not.toContain('data-fields');
    expect(rowsOf(stopTimeCellMarker({ kind: 'added' }, live, 't1'))).toEqual([
      { live: '5' },
    ]);
  });

  it('leaves the marker without a button when no trip is named', () => {
    expect(stopTimeCellMarker(changed)).not.toContain('data-diff-revert');
  });

  it('restores a removed row by its reference stop_sequence', () => {
    const line = removedStopTimeLine(removed, 't1');
    expect(line).toContain('data-table="stop_times"');
    expect(line).toContain('data-key="t1"');
    expect(rowsOf(line)).toEqual([{ reference: '4' }]);
    expect(line).not.toContain('time-span');
  });

  it('restores a removed trip and a removed headway period as whole entries', () => {
    const trips = renderRemovedTrips([
      { key: 'old', row: { trip_id: 'old', route_id: 'r', service_id: 's' } },
    ]);
    expect(trips).toContain('data-table="trips"');
    expect(trips).toContain('data-key="old"');
    expect(trips).not.toContain('data-rows');
    const period = renderRemovedPeriodCell({
      key: 't1 06:00:00',
      row: { trip_id: 't1', start_time: '06:00:00' },
    });
    expect(period).toContain('data-table="frequencies"');
    expect(period).toContain('data-key="t1 06:00:00"');
  });

  it('shows none while diff mode is off', () => {
    diffMode.on = false;
    expect(stopTimeCellMarker(changed, () => '3', 't1')).not.toContain(
      'data-diff-revert'
    );
    expect(removedStopTimeLine(removed, 't1')).not.toContain(
      'data-diff-revert'
    );
    expect(
      renderRemovedTrips([{ key: 'old', row: { trip_id: 'old' } }])
    ).not.toContain('data-diff-revert');
  });
});
