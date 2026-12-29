/**
 * When each service runs and how many trips it has: what the service calendar
 * is drawn from. Read in the feed worker (`readServiceCalendar`) for the live
 * feed and the diff reference.
 */

import {
  epochDay,
  isoDate,
  type EpochDay,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { dayOf } from '../feed/diff-calendars';

export interface ServiceCalendar {
  /**
   * Every service of calendar.txt or calendar_dates.txt, by service_id. One
   * without a usable calendar.txt range has `last < first`.
   */
  services: ReadonlyMap<string, ServiceDates>;
  /** Trips per service_id, for every id trips.txt names. */
  trips: ReadonlyMap<string, number>;
}

/** calendar.txt's weekday columns, from Monday. */
export const WEEKDAY_COLUMNS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

/**
 * Days are listed one by one, so a date that stands for "no end" (`99991231`)
 * is read as the last of these.
 */
const EARLIEST = epochDay('19000101');
const LATEST = epochDay('21991231');

/** The day of a date that exists; null for `20260231` as for any other text. */
function realDay(date: string): EpochDay | null {
  const day = dayOf(date);
  return day !== null && isoDate(day).replaceAll('-', '') === date ? day : null;
}

const NO_RANGE: { first: EpochDay; last: EpochDay } = { first: 0, last: -1 };

/** Collects calendar.txt and calendar_dates.txt rows into `ServiceDates`. */
export class ServiceDatesBuilder {
  readonly services = new Map<string, ServiceDates>();
  /** Rows whose dates do not exist or are out of reach; they add nothing. */
  skipped = 0;

  private service(id: string): ServiceDates {
    let service = this.services.get(id);
    if (!service) {
      service = {
        ...NO_RANGE,
        weekdays: WEEKDAY_COLUMNS.map(() => false),
        added: new Set(),
        removed: new Set(),
      };
      this.services.set(id, service);
    }
    return service;
  }

  /** `days` are the weekday values from Monday. The last row of an id wins. */
  addCalendar(id: string, start: string, end: string, days: string[]): void {
    const service = this.service(id);
    const first = realDay(start);
    const last = realDay(end);
    if (first === null || last === null) {
      this.skipped++;
    }
    Object.assign(
      service,
      first === null || last === null || last < first
        ? NO_RANGE
        : { first: Math.max(first, EARLIEST), last: Math.min(last, LATEST) }
    );
    service.weekdays = days.map((value) => Number(value) === 1);
  }

  /** The first row of a date wins, as in `serviceRunDays`. */
  addException(id: string, date: string, type: string): void {
    const service = this.service(id);
    const day = realDay(date);
    if (day === null || day < EARLIEST || day > LATEST) {
      this.skipped++;
      return;
    }
    if (service.added.has(day) || service.removed.has(day)) {
      return;
    }
    if (Number(type) === 1) {
      service.added.add(day);
    } else if (Number(type) === 2) {
      service.removed.add(day);
    }
  }
}
