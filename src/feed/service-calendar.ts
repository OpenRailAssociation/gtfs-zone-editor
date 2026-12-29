/** Reads a store's service calendar (runs in the feed worker). */

import {
  ServiceDatesBuilder,
  WEEKDAY_COLUMNS,
  type ServiceCalendar,
} from '../utils/service-calendar';
import type { ReferenceStore } from './feed-reference';

/**
 * Every service's dates and trip count. With `renames`, a service_id reads as
 * the id it maps to, so a renamed service is the same service on both sides
 * of the diff.
 */
export function readServiceCalendar(
  store: ReferenceStore,
  renames: ReadonlyMap<string, string> = new Map()
): ServiceCalendar {
  const idOf = (id: string): string => renames.get(id) ?? id;
  const dates = new ServiceDatesBuilder();
  if (store.hasTable('calendar')) {
    store.scan(
      'calendar',
      ['service_id', 'start_date', 'end_date', ...WEEKDAY_COLUMNS],
      ([id, start, end, ...days]) =>
        dates.addCalendar(idOf(id), start, end, days)
    );
  }
  if (store.hasTable('calendar_dates')) {
    store.scan(
      'calendar_dates',
      ['service_id', 'date', 'exception_type'],
      ([id, date, type]) => dates.addException(idOf(id), date, type)
    );
  }
  if (dates.skipped > 0) {
    console.warn(
      `[ServiceCalendar] skipped ${dates.skipped} row(s) without a usable YYYYMMDD date`
    );
  }
  const trips = new Map<string, number>();
  if (store.hasTable('trips')) {
    store.scan('trips', ['service_id'], ([id]) => {
      const service = idOf(id);
      trips.set(service, (trips.get(service) ?? 0) + 1);
    });
  }
  return { services: dates.services, trips };
}
