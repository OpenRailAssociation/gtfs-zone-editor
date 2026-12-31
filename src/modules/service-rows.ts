/**
 * A route's timetables as rows, one per service, on the route and stop pages
 * and in the timetable browser.
 */

import type { ServiceCalendar } from '../utils/service-calendar';
import { diffDot } from '../utils/diff-field';
import {
  ENTITY_REF_BTN,
  renderServiceReference,
  SERVICE_REF_ROW,
} from '../utils/entity-references';
import type { ListBoxClick } from './list-box-slots';
import { navigateToService, openTimetable } from './navigation-actions';
import type { Services } from './service-calendar-model';
import { serviceDaysHtml } from './service-calendar-services';

/** Sorts after every real day, so a service with no dates lands last. */
const NO_DATE = Number.MAX_SAFE_INTEGER;

/** First and last day of the calendar range, widened by added dates. */
function serviceBounds(
  { services }: ServiceCalendar,
  id: string
): [number, number] {
  const service = services.get(id);
  const days = [...(service?.added ?? [])];
  if (service?.weekdays.includes(true) && service.first <= service.last) {
    days.push(service.first, service.last);
  }
  return days.length > 0
    ? [Math.min(...days), Math.max(...days)]
    : [NO_DATE, NO_DATE];
}

/** The services by first date, last date, most trips, then id. */
function sortedServices(
  calendar: ServiceCalendar,
  tripCounts: ReadonlyMap<string, number>
): string[] {
  const bounds = new Map(
    [...tripCounts.keys()].map((id) => [id, serviceBounds(calendar, id)])
  );
  return [...tripCounts]
    .sort(([a, aTrips], [b, bTrips]) => {
      const [aFirst, aLast] = bounds.get(a)!;
      const [bFirst, bLast] = bounds.get(b)!;
      return (
        aFirst - bFirst || aLast - bLast || bTrips - aTrips || (a < b ? -1 : 1)
      );
    })
    .map(([id]) => id);
}

/**
 * An `<li>` per service of `tripCounts`, including one no calendar defines.
 * `marks` holds diff dots shown instead of a service's own.
 */
export function serviceRows(
  { calendar, diffs }: Services,
  route_id: string,
  tripCounts: ReadonlyMap<string, number>,
  marks?: ReadonlyMap<string, string>
): string[] {
  return sortedServices(calendar, tripCounts).map((id) => {
    const diff = diffs.get(id);
    return `<li>${renderServiceReference(id, {
      route_id,
      daysHtml: serviceDaysHtml(calendar, id),
      tripCount: tripCounts.get(id)!,
      marker:
        marks?.get(id) ?? (diff ? diffDot(diff.kind, diff.formatting) : ''),
    })}</li>`;
  });
}

/** A row opens the timetable, its button the service. */
export const SERVICE_ROW_CLICK: ListBoxClick = {
  selector: `.${SERVICE_REF_ROW}, .${SERVICE_REF_ROW} .${ENTITY_REF_BTN}`,
  onClick: ({ dataset: { routeId, serviceId = '' } }) => {
    void (routeId === undefined
      ? navigateToService(serviceId)
      : openTimetable(routeId, serviceId));
  },
};
