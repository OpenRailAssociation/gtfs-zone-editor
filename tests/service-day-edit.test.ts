/**
 * Selecting a day on the service page: the service
 * then runs on that day or does not, no other day changes, the calendar row
 * is never written, and the date is left with the one calendar_dates row it
 * needs, never one that repeats the weekly pattern or two that contradict
 * each other.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#editing-a-services-days
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  epochDay,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { readServiceCalendar } from '../src/feed/service-calendar';
import { batch } from '../src/feed/patch-build';
import { applyPatch } from '../src/feed/patch-apply';
import { gtfsDateOfDay } from '../src/utils/gtfs-date';
import { isRedundantException } from '../src/utils/redundant-exceptions';
import { serviceDays } from '../src/utils/service-day-changes';
import { serviceRunsOn, setDayOps } from '../src/utils/service-day-edit';
import { importZip, zipCsvs } from './feed-io';

const CALENDAR_HEADER =
  'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date';
/** Monday to Friday; 2026-01-05 is a Monday. */
const WEEKDAYS = 'S,1,1,1,1,1,0,0,20260105,20260130';
const NO_DAYS = 'S,0,0,0,0,0,0,0,20260105,20260130';

interface Feed {
  service: ServiceDates | undefined;
  rows: Row[];
  calendar: Row | undefined;
}

async function open(calendar: string | null, exceptions: string[]) {
  const { store } = await importZip(
    zipCsvs({
      ...(calendar && { calendar: `${CALENDAR_HEADER}\n${calendar}\n` }),
      calendar_dates: [
        'service_id,date,exception_type,holiday_name',
        ...exceptions,
        'OTHER,20260106,1,',
        '',
      ].join('\n'),
    })
  );
  const read = (): Feed => ({
    service: readServiceCalendar(store).services.get('S'),
    rows: store.find('calendar_dates', 'service_id', 'S').map(({ row }) => row),
    calendar: calendar
      ? store.find('calendar', 'service_id', 'S')[0].row
      : undefined,
  });
  /** Select the day, as the page does, and give the rows of that date. */
  const toggle = (date: string) => {
    const { service, rows } = read();
    const day = epochDay(date);
    const patch = batch(
      setDayOps('S', service, rows, day, !serviceRunsOn(service, day)),
      'toggle'
    );
    if (!patch) {
      throw new Error('nothing to do');
    }
    const undo = () => applyPatch(store, patch, 'inverse');
    applyPatch(store, patch, 'forward');
    return {
      undo,
      types: read()
        .rows.filter((row) => row.date === date)
        .map((row) => row.exception_type),
      runs: serviceRunsOn(read().service, day),
    };
  };
  return { read, toggle };
}

describe('selecting a day', () => {
  // [what the date is, calendar row, its calendar_dates rows, date, rows
  //  after, runs after]
  it.each<[string, string | null, string[], string, string[], boolean]>([
    ['a pattern day', WEEKDAYS, [], '20260106', ['2'], false],
    ['a day off the pattern', WEEKDAYS, [], '20260110', ['1'], true],
    ['a day before the start', WEEKDAYS, [], '20260102', ['1'], true],
    ['a day after the end', WEEKDAYS, [], '20260202', ['1'], true],
    ['an added day', WEEKDAYS, ['S,20260110,1,'], '20260110', [], false],
    ['a removed day', WEEKDAYS, ['S,20260106,2,'], '20260106', [], true],
    [
      'an added date the pattern has',
      WEEKDAYS,
      ['S,20260106,1,'],
      '20260106',
      ['2'],
      false,
    ],
    [
      'a removed date the pattern lacks',
      WEEKDAYS,
      ['S,20260110,2,'],
      '20260110',
      ['1'],
      true,
    ],
    [
      'a date both added and removed',
      WEEKDAYS,
      ['S,20260106,1,', 'S,20260106,2,'],
      '20260106',
      ['2'],
      false,
    ],
    [
      'a date removed twice',
      WEEKDAYS,
      ['S,20260106,2,', 'S,20260106,2,'],
      '20260106',
      [],
      true,
    ],
    [
      'a date with no exception type',
      WEEKDAYS,
      ['S,20260106,,'],
      '20260106',
      ['2'],
      false,
    ],
    [
      'a new date without a calendar row',
      null,
      ['S,20260107,1,'],
      '20260106',
      ['1'],
      true,
    ],
    [
      'a listed date without a calendar row',
      null,
      ['S,20260107,1,', 'S,20260106,1,'],
      '20260106',
      [],
      false,
    ],
    [
      'the only date without a calendar row',
      null,
      ['S,20260106,1,'],
      '20260106',
      [],
      false,
    ],
    ['a date with all weekdays off', NO_DAYS, [], '20260106', ['1'], true],
    [
      'an added date with all weekdays off',
      NO_DAYS,
      ['S,20260106,1,'],
      '20260106',
      [],
      false,
    ],
    [
      'a day in a range that ends before it starts',
      'S,1,1,1,1,1,1,1,20260130,20260105',
      [],
      '20260106',
      ['1'],
      true,
    ],
  ])('%s', async (_, calendar, exceptions, date, types, runs) => {
    const { read, toggle } = await open(calendar, exceptions);
    const before = read();
    const after = toggle(date);
    expect(after.types).toEqual(types);
    expect(after.runs).toBe(runs);
    expect(read().calendar).toEqual(before.calendar);
    after.undo();
    const key = (row: Row) => JSON.stringify(row);
    expect(read().rows.map(key).sort()).toEqual(before.rows.map(key).sort());
  });

  it('keeps the other columns of a row it turns round', async () => {
    const { read, toggle } = await open(WEEKDAYS, ['S,20260106,1,Epiphany']);
    toggle('20260106');
    expect(read().rows).toEqual([
      expect.objectContaining({
        exception_type: '2',
        holiday_name: 'Epiphany',
      }),
    ]);
  });

  it('changes that day only and leaves no needless row, from any state', async () => {
    const date = fc
      .integer({ min: epochDay('20260101'), max: epochDay('20260205') })
      .map(gtfsDateOfDay);
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(WEEKDAYS, NO_DAYS, null),
        fc.array(fc.tuple(date, fc.constantFrom('1', '2')), { maxLength: 6 }),
        date,
        async (calendar, exceptions, target) => {
          const { read, toggle } = await open(
            calendar,
            exceptions.map(([d, type]) => `S,${d},${type},`)
          );
          const daysOf = ({ service }: Feed) =>
            new Set(service ? serviceDays(service) : []);
          const before = daysOf(read());
          const { types } = toggle(target);
          const after = daysOf(read());
          const day = epochDay(target);
          expect(after.has(day)).toBe(!before.has(day));
          before.delete(day);
          after.delete(day);
          expect(after).toEqual(before);
          expect(types.length).toBeLessThanOrEqual(1);
          const { calendar: row } = read();
          if (row && types.length === 1) {
            expect(
              isRedundantException(row, {
                date: target,
                exception_type: types[0],
              })
            ).toBe(false);
          }
          if (!row) {
            expect(types).not.toContain('2');
          }
        }
      ),
      { numRuns: 60 }
    );
  });
});

describe('several days', () => {
  it('writes no row for an added date it takes off, and undoes its own', async () => {
    const { read } = await open(WEEKDAYS, ['S,20260110,1,']);
    const { service: own, rows } = read();
    const ops = (dates: string[], runs: boolean) =>
      dates.flatMap((date) => setDayOps('S', own, rows, epochDay(date), runs));
    expect(ops(['20260110', '20260119'], false).map((op) => op.op)).toEqual([
      'delete',
      'insert',
    ]);
    expect(ops(['20260119'], true)).toEqual([]);
  });
});
