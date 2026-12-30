/**
 * Adding a day to one service or taking it away, as calendar_dates edits.
 * The calendar row is never touched, and a date is left with the one row it
 * needs: none when the weekly pattern already says so, never one that repeats
 * the pattern, never two that contradict each other.
 * docs/architecture.md#editing-a-services-days
 */

import {
  runsOn,
  weekdayOf,
  type EpochDay,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import type { FeedRow } from '../feed/editor-feed';
import { deleteOp, insertOp, updateOp } from '../feed/patch-build';
import type { SingleGTFSPatch } from '../types/patch';
import { gtfsDateOfDay } from './gtfs-date';

/** Whether `service` has a week that repeats: a usable range and a weekday. */
export function hasPattern(service: ServiceDates | undefined): boolean {
  return (
    service !== undefined &&
    service.first <= service.last &&
    service.weekdays.includes(true)
  );
}

/** Whether calendar.txt alone runs `service` on `day`. */
export function patternRunsOn(
  service: ServiceDates | undefined,
  day: EpochDay
): boolean {
  return (
    service !== undefined &&
    service.first <= day &&
    day <= service.last &&
    service.weekdays[weekdayOf(day)]
  );
}

export function serviceRunsOn(
  service: ServiceDates | undefined,
  day: EpochDay
): boolean {
  return service !== undefined && runsOn(service, day);
}

/**
 * The edits after which the service runs on `day`, or does not. `service` is
 * undefined for one no calendar file defines; `exceptions` are its
 * calendar_dates rows, of any date. Empty when nothing has to change.
 */
export function setDayOps(
  service_id: string,
  service: ServiceDates | undefined,
  exceptions: readonly FeedRow[],
  day: EpochDay,
  runs: boolean
): SingleGTFSPatch[] {
  const date = gtfsDateOfDay(day);
  const rows = exceptions.filter((row) => row.date === date);
  const exception_type =
    runs === patternRunsOn(service, day) ? null : runs ? '1' : '2';
  if (rows.length === 1 && exception_type !== null) {
    const op = updateOp('calendar_dates', rows[0], { exception_type });
    return op ? [op] : [];
  }
  // Several rows of a date share a key, so a patch cannot name one of them.
  const ops = rows.map((row) => deleteOp('calendar_dates', row));
  if (exception_type !== null) {
    ops.push(
      insertOp('calendar_dates', {
        ...(rows[0] ?? { service_id, date }),
        exception_type,
      })
    );
  }
  return ops;
}
