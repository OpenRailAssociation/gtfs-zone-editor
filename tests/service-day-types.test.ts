/**
 * Service day types: a date's type is the exact set of services with trips
 * running on it, so types partition the dates; no two types of a feed have
 * the same name parts; a special type lists what differs from the regular
 * type around it. Fixtures are small copies of patterns in real feeds.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0003-service-day-types-and-holidays.md
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { runsOn } from 'gtfs-zone-web-common/gtfs/service-rule';
import { dayOf } from '../src/feed/diff-calendars';
import { gtfsDateOfDay } from '../src/utils/gtfs-date';
import {
  ServiceDatesBuilder,
  type ServiceCalendar,
} from '../src/utils/service-calendar';
import { serviceDayTypes, servicesOnDay } from '../src/utils/service-day-types';

interface Fixture {
  /** Weekdays as seven digits from Monday, then the range. */
  calendar?: [id: string, days: string, start: string, end: string][];
  added?: [id: string, ...dates: string[]][];
  removed?: [id: string, ...dates: string[]][];
  /** One trip each when left out. */
  trips?: Record<string, number>;
}

function calendarOf(fixture: Fixture): ServiceCalendar {
  const builder = new ServiceDatesBuilder();
  for (const [id, days, start, end] of fixture.calendar ?? []) {
    builder.addCalendar(id, start, end, [...days]);
  }
  for (const [id, ...dates] of fixture.added ?? []) {
    dates.forEach((date) => builder.addException(id, date, '1'));
  }
  for (const [id, ...dates] of fixture.removed ?? []) {
    dates.forEach((date) => builder.addException(id, date, '2'));
  }
  const trips = fixture.trips
    ? Object.entries(fixture.trips)
    : [...builder.services.keys()].map((id): [string, number] => [id, 1]);
  return { services: builder.services, trips: new Map(trips) };
}

const typesOf = (fixture: Fixture) => serviceDayTypes(calendarOf(fixture));
const day = (date: string): number => dayOf(date)!;
const dates = (days: number[]): string[] => days.map(gtfsDateOfDay);
const range = (first: string, last: string) => ({
  first: day(first),
  last: day(last),
});

/** Weekday, Saturday and Sunday services with a Christmas run as a Sunday. */
const WEEK: Fixture = {
  calendar: [
    ['WD', '1111100', '20261130', '20270221'],
    ['SA', '0000010', '20261130', '20270221'],
    ['SU', '0000001', '20261130', '20270221'],
  ],
  added: [['SU', '20261225']],
  removed: [['WD', '20261225']],
};

describe('serviceDayTypes', () => {
  it('groups dates by weekday, a holiday run as a Sunday with the Sundays', () => {
    const { types, byDate, noService, periods } = typesOf(WEEK);
    expect(types.map((type) => type.name)).toEqual([
      {
        kind: 'weekdays',
        weekdays: [0, 1, 2, 3, 4],
        nth: null,
        distinction: null,
      },
      { kind: 'weekdays', weekdays: [5], nth: null, distinction: null },
      { kind: 'weekdays', weekdays: [6], nth: null, distinction: null },
    ]);
    expect(types.map((type) => type.dates.length)).toEqual([59, 12, 13]);
    expect(dates(types[2].extra)).toEqual(['20261225']);
    expect(byDate.get(day('20261225'))).toBe(types[2]);
    expect(noService).toEqual([]);
    expect(periods).toEqual([]);
  });

  it('never merges sets that differ by one service', () => {
    const many = Array.from({ length: 20 }, (_, i) => `S${i}`);
    const { types } = typesOf({
      calendar: many.map((id) => [id, '1111100', '20260105', '20260327']),
      removed: [['S7', '20260216']],
    });
    expect(types).toHaveLength(2);
    expect(types[1].regular).toBe(false);
    expect(types[1].comparisons).toEqual([
      { usual: types[0], dates: [day('20260216')], off: ['S7'], added: [] },
    ]);
  });

  it('compares each date of a special type with the regular type around it', () => {
    const { types } = typesOf({
      ...WEEK,
      calendar: [
        ...WEEK.calendar!,
        // A row with no weekdays, there only to hold its added dates.
        ['HOL', '0000000', '20261130', '20270221'],
      ],
      added: [['HOL', '20261225', '20261226']],
      removed: [
        ['WD', '20261225'],
        ['SA', '20261226'],
      ],
    });
    const [weekday, saturday, , special] = types;
    expect(types).toHaveLength(4);
    expect(special.name).toEqual({
      kind: 'run',
      range: range('20261225', '20261226'),
    });
    expect(special.comparisons).toEqual([
      { usual: weekday, dates: [day('20261225')], off: ['WD'], added: ['HOL'] },
      {
        usual: saturday,
        dates: [day('20261226')],
        off: ['SA'],
        added: ['HOL'],
      },
    ]);
  });

  it('leaves services without trips out of the sets', () => {
    const fares: Fixture = {
      ...WEEK,
      calendar: [
        ...WEEK.calendar!,
        ['FARES', '1111111', '20260101', '20271231'],
      ],
      trips: { WD: 10, SA: 5, SU: 5, FARES: 0, GONE: 3 },
    };
    const result = typesOf(fares);
    expect(result.types).toHaveLength(3);
    expect(result.withoutTrips).toEqual(['FARES']);
    expect(result.neverRun).toEqual(['GONE']);
    expect(servicesOnDay(calendarOf(fares), day('20261225'))).toEqual([
      'FARES',
      'SU',
    ]);
  });

  it('finds the pattern of a feed with calendar_dates only', () => {
    const weekdays: string[] = [];
    const saturdays: string[] = [];
    for (let d = day('20260824'); d <= day('20261003'); d++) {
      const weekday = (d + 3) % 7;
      if (weekday < 5) {
        weekdays.push(gtfsDateOfDay(d));
      } else if (weekday === 5) {
        saturdays.push(gtfsDateOfDay(d));
      }
    }
    const { types, range: whole } = typesOf({
      added: [
        ['145', ...weekdays.filter((date) => date !== '20260907')],
        ['146', ...saturdays, '20260907'],
      ],
    });
    expect(types).toHaveLength(2);
    expect(types.map((type) => type.weekdays)).toEqual([[0, 1, 2, 3, 4], [5]]);
    expect(dates(types[1].extra)).toEqual(['20260907']);
    expect(whole).toEqual(range('20260824', '20261003'));
  });

  it('counts dates added outside the start and end', () => {
    const { types, range: whole } = typesOf({
      calendar: [['WD', '1111000', '20261224', '20261230']],
      added: [['WD', '20270216', '20270217']],
    });
    expect(types).toHaveLength(1);
    expect(dates(types[0].dates)).toEqual([
      '20261224',
      '20261228',
      '20261229',
      '20261230',
      '20270216',
      '20270217',
    ]);
    expect(whole).toEqual(range('20261224', '20270217'));
  });

  it('runs an all-zero week on its added dates alone', () => {
    const { types, neverRun } = typesOf({
      calendar: [
        ['NYE', '0000000', '20261130', '20270221'],
        ['REF', '0000000', '20261130', '20270221'],
      ],
      added: [['NYE', '20261231']],
    });
    expect(types).toHaveLength(1);
    expect(types[0].name).toEqual({ kind: 'dates', dates: [day('20261231')] });
    expect(types[0].comparisons).toEqual([
      { usual: null, dates: [day('20261231')], off: [], added: [] },
    ]);
    expect(neverRun).toEqual(['REF']);
  });

  it('tells seasons apart by range and lists them as periods', () => {
    const { types, periods } = typesOf({
      calendar: [
        ['FALL-WD', '1111100', '20250902', '20251013'],
        ['FALL-WE', '0000011', '20250902', '20251013'],
        ['WINTER-WD', '1111100', '20251014', '20260417'],
        ['WINTER-WE', '0000011', '20251014', '20260417'],
      ],
    });
    expect(types).toHaveLength(4);
    expect(types[0].name).toEqual({
      kind: 'weekdays',
      weekdays: [0, 1, 2, 3, 4],
      nth: null,
      distinction: { by: 'range', range: range('20250902', '20251013') },
    });
    expect(periods.map((period) => period.range)).toEqual([
      range('20250902', '20251013'),
      range('20251014', '20260417'),
    ]);
    expect(periods[1].types.map((type) => type.services)).toEqual([
      ['WINTER-WD'],
      ['WINTER-WE'],
    ]);
  });

  it('gives a season that comes back a period each time', () => {
    const { types, periods } = typesOf({
      calendar: [
        ['WINTER', '1111111', '20250101', '20250331'],
        ['SUMMER', '1111111', '20250401', '20250930'],
      ],
      added: [
        [
          'WINTER',
          ...Array.from({ length: 60 }, (_, i) =>
            gtfsDateOfDay(day('20251001') + i)
          ),
        ],
      ],
    });
    expect(types).toHaveLength(2);
    expect(periods.map((period) => period.types[0].services)).toEqual([
      ['WINTER'],
      ['SUMMER'],
      ['WINTER'],
    ]);
  });

  it('knows a service on the first Wednesday of each month', () => {
    const { types } = typesOf({
      calendar: [['DAILY', '1111111', '20250901', '20260131']],
      added: [
        ['FW', '20250903', '20251001', '20251105', '20251203', '20260107'],
      ],
    });
    expect(types.map((type) => type.name)).toEqual([
      {
        kind: 'weekdays',
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        nth: null,
        distinction: null,
      },
      { kind: 'weekdays', weekdays: [2], nth: 1, distinction: null },
    ]);
  });

  it('tells types with overlapping ranges apart by a service', () => {
    const { types } = typesOf({
      calendar: [
        ['BASE', '1111100', '20260105', '20260626'],
        ['EXTRA', '1111100', '20260105', '20260626'],
      ],
      removed: [
        [
          'EXTRA',
          ...Array.from({ length: 28 }, (_, i) =>
            gtfsDateOfDay(day('20260302') + i)
          ),
        ],
      ],
    });
    expect(types.map((type) => type.name)).toMatchObject([
      { distinction: { by: 'service', serviceId: 'EXTRA', runs: true } },
      { distinction: { by: 'service', serviceId: 'EXTRA', runs: false } },
    ]);
  });

  it('lists the days nothing runs where a regular type would', () => {
    const { types, noService } = typesOf({
      calendar: [['WD', '1111100', '20261102', '20270129']],
      removed: [['WD', '20261126', '20261225']],
    });
    expect(types).toHaveLength(1);
    expect(noService).toEqual([
      { date: day('20261126'), usual: types[0] },
      { date: day('20261225'), usual: types[0] },
    ]);
  });

  it('adds nothing for reversed ranges and malformed dates', () => {
    const result = typesOf({
      calendar: [
        ['A', '1111111', '20261231', '20260101'],
        ['B', '1111111', '2026', '20261231'],
      ],
      added: [['C', 'tomorrow']],
    });
    expect(result.types).toEqual([]);
    expect(result.range).toBeNull();
    expect(result.neverRun).toEqual(['A', 'B', 'C']);
  });

  it('lets the first exception of a date win', () => {
    const { types } = typesOf({
      added: [['A', '20260105']],
      removed: [['A', '20260105']],
    });
    expect(types).toHaveLength(1);
  });

  it('holds its invariants on any calendar', () => {
    const start = day('20260101');
    const date = fc.integer({ min: 0, max: 120 }).map((n) => start + n);
    const service = fc.record({
      first: date,
      last: date,
      weekdays: fc.array(fc.boolean(), { minLength: 7, maxLength: 7 }),
      added: fc.uniqueArray(date, { maxLength: 6 }),
      removed: fc.uniqueArray(date, { maxLength: 6 }),
      trips: fc.integer({ min: 0, max: 2 }),
    });
    fc.assert(
      fc.property(fc.array(service, { maxLength: 6 }), (list) => {
        const services = new Map(
          list.map((s, i) => [
            `S${i}`,
            {
              ...s,
              added: new Set(s.added),
              removed: new Set(s.removed.filter((d) => !s.added.includes(d))),
            },
          ])
        );
        const trips = new Map(list.map((s, i) => [`S${i}`, s.trips]));
        const { types, byDate } = serviceDayTypes({ services, trips });
        const sets = types.map((type) => type.services.join());
        expect(new Set(sets).size).toBe(sets.length);
        const names = types.map((type) => JSON.stringify(type.name));
        expect(new Set(names).size).toBe(names.length);
        for (let d = start - 1; d <= start + 121; d++) {
          const running = [...services]
            .filter(([id, s]) => trips.get(id)! > 0 && runsOn(s, d))
            .map(([id]) => id);
          expect(byDate.get(d)?.services ?? []).toEqual(running);
        }
        expect(types.flatMap((type) => type.dates)).toHaveLength(byDate.size);
      })
    );
  });
});
