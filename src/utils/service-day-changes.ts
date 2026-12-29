/**
 * Which services run on other days than in the diff reference, per date, and
 * the services that have the same dates. Pure and string-free.
 * docs/architecture.md#service-calendar
 */

import {
  weekdayOf,
  type EpochDay,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import type { ServiceCalendar } from './service-calendar';

/** The services of one date that differ from the reference, each sorted. */
export interface DayChange {
  /** With trips, they run now and did not. */
  runs: string[];
  /** With trips in the reference, they ran and no longer do. */
  stopped: string[];
  /** Without trips on either side, their dates gained or lost this day. */
  withoutTrips: string[];
}

const cache = new WeakMap<ServiceDates, readonly EpochDay[]>();

/** Every date a service runs on, ascending. */
export function serviceDays(service: ServiceDates): readonly EpochDay[] {
  let days = cache.get(service);
  if (!days) {
    const out = new Set(service.added);
    if (service.weekdays.includes(true)) {
      for (let day = service.first; day <= service.last; day++) {
        if (service.weekdays[weekdayOf(day)] && !service.removed.has(day)) {
          out.add(day);
        }
      }
    }
    days = [...out].sort((a, b) => a - b);
    cache.set(service, days);
  }
  return days;
}

/**
 * Every date some service differs on, ascending. `reference` holds renamed
 * services under their live ids, so a rename alone changes no day.
 */
export function dayChanges(
  live: ServiceCalendar,
  reference: ServiceCalendar
): Map<EpochDay, DayChange> {
  const out = new Map<EpochDay, DayChange>();
  const add = (day: EpochDay, how: keyof DayChange, id: string) => {
    let change = out.get(day);
    if (!change) {
      out.set(day, (change = { runs: [], stopped: [], withoutTrips: [] }));
    }
    change[how].push(id);
  };
  const daysOf = ({ services }: ServiceCalendar, id: string) => {
    const service = services.get(id);
    return new Set(service ? serviceDays(service) : []);
  };
  const ids = new Set([...live.services.keys(), ...reference.services.keys()]);
  for (const id of [...ids].sort()) {
    const hasTrips = (live.trips.get(id) ?? 0) > 0;
    const hadTrips = (reference.trips.get(id) ?? 0) > 0;
    const now = daysOf(live, id);
    const before = daysOf(reference, id);
    for (const day of now) {
      if (hasTrips ? !(hadTrips && before.has(day)) : !before.has(day)) {
        add(day, hasTrips ? 'runs' : 'withoutTrips', id);
      }
    }
    for (const day of before) {
      if (hadTrips ? !(hasTrips && now.has(day)) : !now.has(day)) {
        add(day, hadTrips ? 'stopped' : 'withoutTrips', id);
      }
    }
  }
  return new Map([...out].sort(([a], [b]) => a - b));
}

/** The other services with exactly the dates of `id`; none if it has none. */
export function servicesWithSameDays(
  { services }: ServiceCalendar,
  id: string
): string[] {
  const own = services.get(id);
  const days = own ? serviceDays(own) : [];
  if (days.length === 0) {
    return [];
  }
  return [...services]
    .filter(([other, service]) => {
      if (other === id) {
        return false;
      }
      const theirs = serviceDays(service);
      return (
        theirs.length === days.length && theirs.every((d, i) => d === days[i])
      );
    })
    .map(([other]) => other);
}

/** `ids` in groups with exactly the same dates, in the order they first come. */
export function groupBySameDays(
  { services }: ServiceCalendar,
  ids: readonly string[]
): string[][] {
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const service = services.get(id);
    const key = service ? serviceDays(service).join() : '';
    const group = groups.get(key);
    if (group) {
      group.push(id);
    } else {
      groups.set(key, [id]);
    }
  }
  return [...groups.values()];
}
