/**
 * The timetable hides no trip difference: added and changed trip columns are
 * tinted in their state's colour, and every trip the reference ran in the
 * shown route and service (each by its live or reference id) and direction
 * that live no longer has is listed under the grid, escaped, linking to its
 * read-only page, and only those. Each shown trip's removed headway periods
 * (by its live or reference trip_id) take their own struck, read-only slots
 * in the frequency band, interleaved with its live periods by start_time.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { describe, expect, it } from 'vitest';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import {
  frequencySlots,
  removedFrequenciesOf,
  removedTripsOf,
  renderRemovedPeriodCell,
  renderRemovedTrips,
  tripColumnTint,
  type RemovedFrequency,
  type RemovedTrip,
} from '../src/utils/timetable-trip-diff';

function removed(row: Row): RemovedTrip {
  return { key: row.trip_id ?? '', row };
}

const SHOWN = { routeIds: ['R1'], serviceIds: ['WK'], direction_id: '0' };

describe('removedTripsOf', () => {
  it('keeps only trips of the shown route, service and direction, by id', () => {
    const rows = removedTripsOf(
      [
        removed({
          trip_id: 'T2',
          route_id: 'R1',
          service_id: 'WK',
          direction_id: '0',
        }),
        removed({
          trip_id: 'T1',
          route_id: 'R1',
          service_id: 'WK',
          direction_id: '0',
        }),
        removed({
          trip_id: 'T3',
          route_id: 'R2',
          service_id: 'WK',
          direction_id: '0',
        }),
        removed({
          trip_id: 'T4',
          route_id: 'R1',
          service_id: 'SA',
          direction_id: '0',
        }),
        removed({
          trip_id: 'T5',
          route_id: 'R1',
          service_id: 'WK',
          direction_id: '1',
        }),
      ],
      SHOWN
    );
    expect(rows.map((r) => r.key)).toEqual(['T1', 'T2']);
  });

  it('puts a trip with no direction_id in the empty direction', () => {
    const entity = removed({ trip_id: 'T1', route_id: 'R1', service_id: 'WK' });
    expect(
      removedTripsOf([entity], { ...SHOWN, direction_id: '' })
    ).toHaveLength(1);
    expect(removedTripsOf([entity], SHOWN)).toHaveLength(0);
  });

  it("matches a renamed route's reference id", () => {
    const entity = removed({
      trip_id: 'T1',
      route_id: 'OLD',
      service_id: 'WK',
      direction_id: '0',
    });
    expect(
      removedTripsOf([entity], { ...SHOWN, routeIds: ['R1', 'OLD'] })
    ).toHaveLength(1);
  });

  it("matches a renamed service's reference id", () => {
    const entity = removed({
      trip_id: 'T1',
      route_id: 'R1',
      service_id: 'OLD',
      direction_id: '0',
    });
    expect(removedTripsOf([entity], SHOWN)).toEqual([]);
    expect(
      removedTripsOf([entity], { ...SHOWN, serviceIds: ['WK', 'OLD'] })
    ).toHaveLength(1);
  });
});

describe('tripColumnTint', () => {
  it('tints added and changed columns only', () => {
    expect(tripColumnTint({ kind: 'added' })).toContain('bg-success');
    expect(tripColumnTint({ kind: 'changed' })).toContain('bg-warning');
    expect(tripColumnTint({ kind: 'removed' })).toBe('');
    expect(tripColumnTint(null)).toBe('');
  });
});

describe('renderRemovedTrips', () => {
  it('renders nothing when no trip was removed', () => {
    expect(renderRemovedTrips([])).toBe('');
  });

  it('lists each trip with its headsign, escaped', () => {
    const html = renderRemovedTrips([
      removed({ trip_id: 'T<1>', trip_headsign: 'North & South' }),
      removed({ trip_id: 'T2' }),
    ]);
    expect(html).toContain('T&lt;1&gt;');
    expect(html).toContain('North &amp; South');
    expect(html.match(/data-removed-trip=/g)).toHaveLength(2);
    expect(html).toContain('--color-error');
  });

  it('links each trip to its removed page', () => {
    const html = renderRemovedTrips([removed({ trip_id: 'T1' })]);
    const href = /<a [^>]*href="#([^"]*)"[^>]*data-removed-trip="T1"/.exec(
      html
    )?.[1];
    const params = new URLSearchParams(href?.replaceAll('&amp;', '&'));
    expect(params.get('removed_table')).toBe('trips');
    expect(params.get('removed_key')).toBe('T1');
  });
});

function period(trip_id: string, start_time: string): RemovedFrequency {
  return {
    key: `${trip_id}:${start_time}`,
    row: { trip_id, start_time, end_time: '10:00:00', headway_secs: '600' },
  };
}

describe('removedFrequenciesOf', () => {
  it('keeps only periods of shown trips, by live trip_id, in start_time order', () => {
    const byTrip = removedFrequenciesOf(
      [
        period('T1', '9:00:00'),
        period('T1', '07:00:00'),
        period('T9', '07:00:00'),
        period('T2', '06:00:00'),
      ],
      [{ trip_id: 'T1' }, { trip_id: 'T2' }]
    );
    expect(byTrip.get('T1')?.map((p) => p.key)).toEqual([
      'T1:07:00:00',
      'T1:9:00:00',
    ]);
    expect(byTrip.get('T2')?.map((p) => p.key)).toEqual(['T2:06:00:00']);
    expect(byTrip.has('T9')).toBe(false);
  });

  it("files a renamed trip's reference periods under its live id", () => {
    const byTrip = removedFrequenciesOf(
      [period('OLD', '07:00:00')],
      [{ trip_id: 'NEW', renamedFrom: 'OLD' }, { trip_id: 'OLD' }]
    );
    expect(byTrip.get('NEW')?.map((p) => p.key)).toEqual(['OLD:07:00:00']);
    expect(byTrip.has('OLD')).toBe(false);
  });
});

describe('frequencySlots', () => {
  it('interleaves removed periods with live ones by start_time', () => {
    const live = [
      { start_time: '06:00:00' },
      { start_time: '08:00:00' },
      { start_time: 'garbage' },
    ];
    const slots = frequencySlots(live, [
      period('T1', '07:00:00'),
      period('T1', '08:00:00'),
    ]);
    expect(
      slots.map((s) => (s.live ? s.live.start_time : `-${s.removed.key}`))
    ).toEqual([
      '06:00:00',
      '-T1:07:00:00',
      '08:00:00',
      '-T1:08:00:00',
      'garbage',
    ]);
  });

  it('is the live periods alone when none was removed', () => {
    const live = [{ start_time: '06:00:00' }];
    expect(frequencySlots(live, [])).toEqual([{ live: live[0] }]);
  });
});

describe('renderRemovedPeriodCell', () => {
  it('strikes the reference values, escaped, with no edit hooks', () => {
    const html = renderRemovedPeriodCell({
      key: 'T1:07:00:00',
      row: { trip_id: 'T1', start_time: '07:00:00', headway_secs: '<600>' },
    });
    expect(html).toContain('data-diff-removed-period="T1:07:00:00"');
    expect(html).toContain('&lt;600&gt;');
    expect(html.match(/line-through text-error/g)).toHaveLength(4);
    expect(html).toContain('--color-error');
    expect(html).not.toMatch(/freq-span|freq-delete|freq-add/);
  });
});
