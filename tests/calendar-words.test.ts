/**
 * The service calendar's words: weekdays read from Sunday with a run over the
 * weekend in one piece, a special day says how many services are off and
 * added, and each part of a day type's name reaches the text, so names stay
 * unique.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0003-service-day-types-and-holidays.md
 */

import { describe, expect, it } from 'vitest';
import { epochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import type { DayType, DayTypeName } from '../src/utils/service-day-types';
import {
  dayTypeName,
  differenceSentence,
  differenceWords,
  weekdaysWords,
} from '../src/utils/calendar-words';

const range = { first: epochDay('20260105'), last: epochDay('20260327') };

describe('weekdaysWords', () => {
  it.each([
    [[0, 1, 2, 3], 'Monday to Thursday', 'Mon–Thu'],
    [[5, 6], 'Saturday and Sunday', 'Sat, Sun'],
    [[0, 1, 2, 3, 6], 'Sunday to Thursday', 'Sun–Thu'],
    [[4, 5, 6], 'Friday to Sunday', 'Fri–Sun'],
    [[1, 3], 'Tuesday and Thursday', 'Tue, Thu'],
    [[0, 1, 2, 3, 4, 5, 6], 'every day', 'every day'],
  ])('reads %j', (weekdays, long, short) => {
    expect(weekdaysWords(weekdays, 'long')).toBe(long);
    expect(weekdaysWords(weekdays, 'short')).toBe(short);
  });
});

describe('dayTypeName', () => {
  const weekdays = (
    rest: Partial<Extract<DayTypeName, { kind: 'weekdays' }>>
  ): DayTypeName => ({
    kind: 'weekdays',
    weekdays: [2],
    nth: null,
    distinction: null,
    ...rest,
  });

  it.each<[DayTypeName, string]>([
    [weekdays({}), 'Wednesday'],
    [weekdays({ nth: 1 }), 'first Wednesday of the month'],
    [
      weekdays({ distinction: { by: 'range', range } }),
      'Wednesday, Jan 5 - Mar 27, 2026',
    ],
    [
      weekdays({ distinction: { by: 'service', serviceId: 'X', runs: false } }),
      'Wednesday without X',
    ],
    [
      weekdays({ distinction: { by: 'count', count: 12, range } }),
      'Wednesday, 12 dates, Jan 5 - Mar 27, 2026',
    ],
    [
      { kind: 'dates', dates: [epochDay('20261225'), epochDay('20270101')] },
      'Fri, Dec 25, 2026; Fri, Jan 1, 2027',
    ],
    [{ kind: 'run', range }, 'Jan 5 - Mar 27, 2026'],
    [{ kind: 'count', count: 5, range }, '5 dates, Jan 5 - Mar 27, 2026'],
  ])('words every part of %j', (name, text) => {
    expect(dayTypeName(name)).toBe(text);
  });
});

describe('special days', () => {
  const usual = {} as DayType;
  const ids = (count: number) => Array.from({ length: count }, String);

  it('says how many services are off and added', () => {
    const difference = { usual, off: ids(2), added: ids(16) };
    expect(differenceWords(difference, 'long').join(' ')).toBe(
      '2 services off, 16 added'
    );
    expect(differenceWords(difference, 'short').join(' ')).toBe(
      '2 off, 16 added'
    );
    expect(differenceSentence(difference)).toBe(
      '2 services do not run, 16 others run instead'
    );
  });

  it('names the services when only some are added', () => {
    const difference = { usual, off: [], added: ids(1) };
    expect(differenceWords(difference, 'long')).toEqual(['1 service added']);
    expect(differenceSentence(difference)).toBe('1 more service runs');
  });

  it('says nothing without a usual day to compare with', () => {
    expect(
      differenceWords({ usual: null, off: [], added: [] }, 'long')
    ).toEqual([]);
  });
});
