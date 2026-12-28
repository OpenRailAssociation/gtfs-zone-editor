/**
 * Service calendar against the reference, day by day: a day is marked for
 * every service that gained or lost it, whether its dates or its trips
 * changed, and services without trips are told apart. Services count as
 * having the same days only when every date is the same.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { describe, expect, it } from 'vitest';
import {
  epochDay,
  isoDate,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import type { ServiceCalendar } from '../src/utils/service-calendar';
import {
  dayChanges,
  groupBySameDays,
  serviceDays,
  servicesWithSameDays,
} from '../src/utils/service-day-changes';

const day = (date: string) => epochDay(date);

function service(
  dates: string[],
  range?: {
    first: string;
    last: string;
    weekdays: number[];
    removed?: string[];
  }
): ServiceDates {
  return {
    first: range ? day(range.first) : 0,
    last: range ? day(range.last) : -1,
    weekdays: [0, 1, 2, 3, 4, 5, 6].map(
      (w) => range?.weekdays.includes(w) ?? false
    ),
    added: new Set(dates.map(day)),
    removed: new Set((range?.removed ?? []).map(day)),
  };
}

function calendar(
  services: Record<string, ServiceDates>,
  trips: Record<string, number>
): ServiceCalendar {
  return {
    services: new Map(Object.entries(services)),
    trips: new Map(Object.entries(trips)),
  };
}

describe('serviceDays', () => {
  it('takes the weekdays in range, plus added and minus removed dates', () => {
    const days = serviceDays(
      service(['20260110'], {
        first: '20260105',
        last: '20260119',
        weekdays: [0],
        removed: ['20260112'],
      })
    );
    expect(days.map(isoDate)).toEqual([
      '2026-01-05',
      '2026-01-10',
      '2026-01-19',
    ]);
  });

  it('has none for a reversed range', () => {
    expect(
      serviceDays(
        service([], { first: '20260119', last: '20260105', weekdays: [0] })
      )
    ).toEqual([]);
  });
});

describe('dayChanges', () => {
  it('maps each date to the services that gained or lost it', () => {
    const changes = dayChanges(
      calendar(
        { A: service(['20260101']), SAME: service(['20260101']) },
        { A: 1, SAME: 1 }
      ),
      calendar(
        {
          A: service(['20260102']),
          GONE: service(['20260102']),
          SAME: service(['20260101']),
        },
        { A: 1, GONE: 1, SAME: 1 }
      )
    );
    expect([...changes]).toEqual([
      [day('20260101'), { runs: ['A'], stopped: [], withoutTrips: [] }],
      [day('20260102'), { runs: [], stopped: ['A', 'GONE'], withoutTrips: [] }],
    ]);
  });

  it('counts a service that gained or lost all its trips', () => {
    const dates = { A: service(['20260101']) };
    const change = (now: number, before: number) =>
      dayChanges(calendar(dates, { A: now }), calendar(dates, { A: before }));
    expect(change(1, 0).get(day('20260101'))?.runs).toEqual(['A']);
    expect(change(0, 1).get(day('20260101'))?.stopped).toEqual(['A']);
    expect(change(0, 0).size).toBe(0);
  });

  it('keeps services without trips apart', () => {
    const changes = dayChanges(
      calendar({ FARE: service(['20260101']) }, {}),
      calendar({ FARE: service(['20260102']) }, {})
    );
    expect([...changes.values()]).toEqual([
      { runs: [], stopped: [], withoutTrips: ['FARE'] },
      { runs: [], stopped: [], withoutTrips: ['FARE'] },
    ]);
  });
});

describe('groupBySameDays', () => {
  it('puts services together only when every date is the same', () => {
    const week = { first: '20260105', last: '20260111', weekdays: [0, 1] };
    const { services, trips } = calendar(
      {
        WEEK: service([], week),
        DATES: service(['20260105', '20260106']),
        MORE: service(['20260105', '20260106', '20260107']),
      },
      {}
    );
    expect(
      groupBySameDays({ services, trips }, ['MORE', 'WEEK', 'DATES'])
    ).toEqual([['MORE'], ['WEEK', 'DATES']]);
  });
});

describe('servicesWithSameDays', () => {
  const live = calendar(
    {
      A: service(['20260105', '20260112']),
      B: service([], { first: '20260105', last: '20260112', weekdays: [0] }),
      C: service(['20260105']),
      NEVER: service([]),
      NEVER_EITHER: service([]),
    },
    {}
  );

  it('finds the same dates however they are written, not a part of them', () => {
    expect(servicesWithSameDays(live, 'A')).toEqual(['B']);
    expect(servicesWithSameDays(live, 'C')).toEqual([]);
  });

  it('finds none for a service without dates or without rows', () => {
    expect(servicesWithSameDays(live, 'NEVER')).toEqual([]);
    expect(servicesWithSameDays(live, 'UNKNOWN')).toEqual([]);
  });
});
