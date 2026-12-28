/**
 * The service calendar in words: weekdays, day type names and what differs on
 * a day, from the parts `serviceDayTypes` gives. All plain text, for the
 * caller to escape. A name in a language that does not capitalise weekdays
 * starts in lower case; `NAME_CLASS` capitalises one that stands alone.
 */

import { getLocale } from 'gtfs-zone-web-common/i18n/index';
import { formatDate, weekdayName } from 'gtfs-zone-web-common/i18n/fmt';
import {
  weekdayOf,
  type EpochDay,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { t } from '../i18n/messages';
import {
  formatGtfsDateRange,
  formatGtfsDateWithWeekday,
  gtfsDateOfDay,
} from './gtfs-date';
import type {
  DateRange,
  DayType,
  DayTypeComparison,
  DayTypeName,
} from './service-day-types';

const DAY_MS = 86_400_000;

/** Classes of an element holding a name on its own. */
export const NAME_CLASS = 'inline-block first-letter:uppercase';

export function dateWords(day: EpochDay): string {
  return formatGtfsDateWithWeekday(gtfsDateOfDay(day));
}

/** Dates hold commas themselves, so semicolons part them. */
export function datesWords(days: readonly EpochDay[]): string {
  return days.map(dateWords).join('; ');
}

export function rangeWords({ first, last }: DateRange): string {
  return formatGtfsDateRange(gtfsDateOfDay(first), gtfsDateOfDay(last));
}

export function monthWords(day: EpochDay): string {
  return formatDate(day * DAY_MS, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function listWords(items: readonly string[]): string {
  return new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(
    items
  );
}

type Width = 'long' | 'short';

/** `weekday` counts from 0 for Monday, as in `gtfs/service-rule`. */
function weekdayWord(weekday: number, width: Width): string {
  return weekdayName((weekday + 1) % 7, width);
}

export function weekdayOfDayWord(day: EpochDay, width: Width): string {
  return weekdayWord(weekdayOf(day), width);
}

/**
 * Runs of neighbouring weekdays, as [first, last] from 0 for Monday, in week
 * order from Sunday. One that spans the weekend stays in one piece.
 */
function weekdayRuns(weekdays: readonly number[]): [number, number][] {
  const on = new Set(weekdays);
  const starts = [6, 0, 1, 2, 3, 4, 5].filter(
    (w) => on.has(w) && !on.has((w + 6) % 7)
  );
  return starts.map((start) => {
    let end = start;
    while (on.has((end + 1) % 7)) {
      end = (end + 1) % 7;
    }
    return [start, end];
  });
}

/** "Monday to Thursday", "Tuesday and Friday", "every day"; short "Mon–Thu". */
export function weekdaysWords(
  weekdays: readonly number[],
  width: Width
): string {
  if (weekdays.length === 7) {
    return t('cal.everyDay');
  }
  const parts = weekdayRuns(weekdays).flatMap(([start, end]) => {
    const length = ((end - start + 7) % 7) + 1;
    if (length < 3) {
      return Array.from({ length }, (_, i) =>
        weekdayWord((start + i) % 7, width)
      );
    }
    const from = weekdayWord(start, width);
    const to = weekdayWord(end, width);
    return width === 'short'
      ? `${from}\u2013${to}`
      : t('cal.weekdayRange', { from, to });
  });
  return width === 'short' ? parts.join(', ') : listWords(parts);
}

const NTH_KEYS = [
  'cal.nth1',
  'cal.nth2',
  'cal.nth3',
  'cal.nth4',
  'cal.nth5',
] as const;

type WeekdaysName = Extract<DayTypeName, { kind: 'weekdays' }>;

/** A regular type's weekdays, without what tells it from its namesakes. */
export function patternWords(name: WeekdaysName, width: Width): string {
  const weekdays = weekdaysWords(name.weekdays, width);
  return name.nth === null
    ? weekdays
    : t(NTH_KEYS[name.nth - 1], { weekday: weekdays });
}

/** What tells a regular type from the others with its weekdays; '' if none. */
export function distinctionWords({ distinction }: WeekdaysName): string {
  switch (distinction?.by) {
    case undefined:
      return '';
    case 'range':
      return rangeWords(distinction.range);
    case 'service':
      return t(distinction.runs ? 'cal.withService' : 'cal.withoutService', {
        id: distinction.serviceId,
      });
    case 'count':
      return `${t('cal.dates', { count: distinction.count })}, ${rangeWords(distinction.range)}`;
  }
}

export function dayTypeName(name: DayTypeName): string {
  switch (name.kind) {
    case 'weekdays': {
      const distinction = distinctionWords(name);
      const pattern = patternWords(name, 'long');
      return distinction === ''
        ? pattern
        : name.distinction?.by === 'service'
          ? `${pattern} ${distinction}`
          : `${pattern}, ${distinction}`;
    }
    case 'dates':
      return datesWords(name.dates);
    case 'run':
      return rangeWords(name.range);
    case 'count':
      return `${t('cal.dates', { count: name.count })}, ${rangeWords(name.range)}`;
  }
}

/** "45 dates, Jan 4 - Mar 31, 2027", without what the name says already. */
export function dayTypeDates(type: DayType): string {
  const count = t('cal.dates', { count: type.dates.length });
  const { name } = type;
  if (name.kind !== 'weekdays') {
    return name.kind === 'count' ? '' : count;
  }
  switch (name.distinction?.by) {
    case 'range':
      return count;
    case 'count':
      return '';
    default:
      return `${count}, ${rangeWords(type.range)}`;
  }
}

/**
 * When one service runs, from its own day type (`ownTypeOf`): "Monday to
 * Friday, 60 dates, Jan 4 - Mar 31, 2027".
 */
export function ownDaysWords(type: DayType): string {
  return [dayTypeName(type.name), type.regular ? dayTypeDates(type) : '']
    .filter(Boolean)
    .join(', ');
}

export function comparisonOn(
  type: DayType,
  day: EpochDay
): DayTypeComparison | null {
  return type.comparisons.find((c) => c.dates.includes(day)) ?? null;
}

type Difference = Pick<DayTypeComparison, 'usual' | 'off' | 'added'>;

/**
 * A special day against the usual one, for its cell: "2 services off,", "16
 * added", or the short "2 off,", "16 added". Empty with nothing to compare.
 */
export function differenceWords(
  { usual, off, added }: Difference,
  width: Width
): string[] {
  if (!usual) {
    return [];
  }
  const parts: string[] = [];
  if (off.length > 0) {
    parts.push(
      t(width === 'long' ? 'cal.servicesOff' : 'cal.off', { count: off.length })
    );
  }
  if (added.length > 0) {
    parts.push(
      t(
        width === 'long' && parts.length === 0
          ? 'cal.servicesAdded'
          : 'cal.added',
        { count: added.length }
      )
    );
  }
  return parts.map((part, i) => (i < parts.length - 1 ? `${part},` : part));
}

/** The same as a clause: "2 services do not run, 16 others run instead". */
export function differenceSentence({ off, added }: Difference): string {
  return [
    off.length > 0 ? t('cal.doNotRun', { count: off.length }) : '',
    added.length > 0
      ? t(off.length > 0 ? 'cal.runInstead' : 'cal.runInAddition', {
          count: added.length,
        })
      : '',
  ]
    .filter(Boolean)
    .join(', ');
}
