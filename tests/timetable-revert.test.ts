/**
 * In diff mode the timetable offers a revert for each of its differences,
 * naming exactly the rows the worker should take back: a changed or added
 * cell its stop_sequence (both of a renumbered row, which the diff sees as a
 * removed and an added row), a removed row its reference stop_sequence, a
 * removed trip or headway period its own entry. None shows while diff mode
 * is off.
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

const removed = {
  trip_id: 't1',
  stop_sequence: '4',
  arrival_time: '08:10:00',
};

describe('stopTimeRevertRows', () => {
  it('names the row on the side it exists', () => {
    expect(stopTimeRevertRows(changed, '3')).toEqual(['3']);
    expect(stopTimeRevertRows({ kind: 'added' }, '7')).toEqual(['7']);
    expect(
      stopTimeRevertRows({ kind: 'removed', reference: removed }, undefined)
    ).toEqual(['4']);
  });

  it('names both stop_sequence values of a renumbered row', () => {
    expect(stopTimeRevertRows(changed, '5')).toEqual(['3', '5']);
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
    const marker = stopTimeCellMarker(changed, live, 't"1');
    expect(marker).toContain('data-diff-revert');
    expect(marker).toContain('data-table="stop_times"');
    expect(marker).toContain('data-key="t&quot;1"');
    expect(marker).toContain('data-rows="3,5"');
    expect(marker).not.toContain('data-fields');
    expect(stopTimeCellMarker({ kind: 'added' }, live, 't1')).toContain(
      'data-rows="5"'
    );
  });

  it('leaves the marker without a button when no trip is named', () => {
    expect(stopTimeCellMarker(changed)).not.toContain('data-diff-revert');
  });

  it('restores a removed row by its reference stop_sequence', () => {
    const line = removedStopTimeLine(removed, 't1');
    expect(line).toContain('data-table="stop_times"');
    expect(line).toContain('data-key="t1"');
    expect(line).toContain('data-rows="4"');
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
