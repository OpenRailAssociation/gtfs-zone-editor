/**
 * Service day types: the dates of a feed grouped by the exact set of services
 * running on them. Two dates share a type only when every service with trips
 * runs on both or on neither; nothing similar is merged. Services without
 * trips are left out of the sets and listed apart.
 *
 * String-free: names come back as parts (`DayTypeName`) for the caller to
 * word. Dates are epoch days and weekdays count from 0 for Monday, as in
 * web-common's `gtfs/service-rule`.
 * docs/adr/0003-service-day-types-and-holidays.md
 */

import {
  activeServices,
  runsOn,
  weekdayOf,
  type EpochDay,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { gtfsDateOfDay } from './gtfs-date';
import type { ServiceCalendar } from './service-calendar';

/** A weekday belongs to a type's pattern from this share of its commonest one. */
const PATTERN_WEEKDAY_SHARE = 1 / 3;
/** Share of its pattern's dates a regular type runs on, within a stretch. */
const REGULAR_SHARE = 0.5;
/** Weeks, or else dates, a stretch needs for its type to be regular. */
const REGULAR_WEEKS = 4;
const REGULAR_DATES = 5;
/**
 * Days between two dates of a type that end a stretch: just over the longest
 * gap of a monthly type, 35 days.
 */
const STRETCH_GAP = 36;
/** Dates a special type is named by before it is named by their number. */
const NAMED_DATES = 3;

export interface DateRange {
  first: EpochDay;
  last: EpochDay;
}

/** What tells a regular type from the others with its weekdays. */
export type DayTypeDistinction =
  | { by: 'range'; range: DateRange }
  /** Only this type of them runs the service, or with `runs` false, lacks it. */
  | { by: 'service'; serviceId: string; runs: boolean }
  /** Ranges overlap and no one service tells them apart. */
  | { by: 'count'; count: number; range: DateRange };

/**
 * The parts of a type's name. No two types of a feed have equal parts: a date
 * has one type, so no two types share a first date, and every part that is
 * not a service or a unique set of weekdays holds it.
 */
export type DayTypeName =
  | {
      kind: 'weekdays';
      weekdays: number[];
      /** Which such weekday of the month (1 to 5), or null for every week. */
      nth: number | null;
      distinction: DayTypeDistinction | null;
    }
  | { kind: 'dates'; dates: EpochDay[] }
  /** Consecutive dates. */
  | { kind: 'run'; range: DateRange }
  | { kind: 'count'; count: number; range: DateRange };

/** Dates of a special type against the regular type usual around them. */
export interface DayTypeComparison {
  /** Null when no regular type runs on that weekday. */
  usual: DayType | null;
  dates: EpochDay[];
  /** Services of `usual` that do not run, sorted. */
  off: string[];
  /** Services that run and are not in `usual`, sorted. */
  added: string[];
}

export interface DayType {
  /** Its first date, YYYYMMDD: unique in the feed. */
  id: string;
  /** Repeats on its weekdays for some weeks; else a special day. */
  regular: boolean;
  /** Service ids, sorted. */
  services: string[];
  /** Ascending. */
  dates: EpochDay[];
  range: DateRange;
  /** Weekdays of its pattern, ascending. */
  weekdays: number[];
  /** Regular types: dates on other weekdays, such as a holiday run as a Sunday. */
  extra: EpochDay[];
  name: DayTypeName;
  /** Special types: one per usual type its dates compare with. */
  comparisons: DayTypeComparison[];
}

/** A stretch of dates whose regular types run in no other period. */
export interface ServicePeriod {
  range: DateRange;
  /** Regular types, by weekday. */
  types: DayType[];
}

export interface ServiceDayTypes {
  /** Regular types by weekday, then special ones, by first date. */
  types: DayType[];
  byDate: Map<EpochDay, DayType>;
  /** Null when no service with trips runs. */
  range: DateRange | null;
  /** Empty when the regular types make one period only. */
  periods: ServicePeriod[];
  /** Dates nothing runs on, though `usual` runs a week before or after. */
  noService: { date: EpochDay; usual: DayType }[];
  /** Defined services no trip uses, sorted. */
  withoutTrips: string[];
  /** Services with trips that run on no date or are defined nowhere, sorted. */
  neverRun: string[];
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const rangeOf = (dates: EpochDay[]): DateRange => ({
  first: dates[0],
  last: dates[dates.length - 1],
});
const overlaps = (a: DateRange, b: DateRange): boolean =>
  a.first <= b.last && b.first <= a.last;

/** Which one of its weekday `day` is in its month, from 1. */
function nthOfMonth(day: EpochDay): number {
  return Math.ceil(Number(gtfsDateOfDay(day).slice(6)) / 7);
}

/** Dates per set of running services, as sorted indexes into `services`. */
function datesPerSet(
  services: readonly ServiceDates[]
): { active: number[]; dates: EpochDay[] }[] {
  // Between two of these days no range starts or ends and nothing is added or
  // removed, so only the weekday decides what runs.
  const edges = new Set<EpochDay>();
  for (const service of services) {
    if (service.first <= service.last && service.weekdays.includes(true)) {
      edges.add(service.first).add(service.last + 1);
    }
    for (const day of [...service.added, ...service.removed]) {
      edges.add(day).add(day + 1);
    }
  }
  const sorted = [...edges].sort((a, b) => a - b);
  const sets = new Map<string, { active: number[]; dates: EpochDay[] }>();
  for (let i = 0; i + 1 < sorted.length; i++) {
    const end = sorted[i + 1];
    for (let day = sorted[i]; day < Math.min(end, sorted[i] + 7); day++) {
      const active = activeServices(services, day);
      if (active.length === 0) {
        continue;
      }
      const key = active.join();
      let set = sets.get(key);
      if (!set) {
        sets.set(key, (set = { active, dates: [] }));
      }
      for (let date = day; date < end; date += 7) {
        set.dates.push(date);
      }
    }
  }
  for (const set of sets.values()) {
    set.dates.sort((a, b) => a - b);
  }
  return [...sets.values()];
}

interface Pattern {
  weekdays: number[];
  nth: number | null;
  /** Where the type is regular, over its pattern's weekdays; empty if special. */
  stretches: DateRange[];
}

/** The weekdays a type's dates repeat on, and where they do. */
function patternOf(dates: EpochDay[]): Pattern {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const day of dates) {
    counts[weekdayOf(day)]++;
  }
  const least = Math.max(...counts) * PATTERN_WEEKDAY_SHARE;
  const weekdays = [0, 1, 2, 3, 4, 5, 6].filter(
    (w) => counts[w] > 0 && counts[w] >= least
  );
  const monthly =
    dates.length >= REGULAR_WEEKS &&
    counts.filter((count) => count > 0).length === 1 &&
    dates.every((day) => nthOfMonth(day) === nthOfMonth(dates[0]));
  const nth = monthly ? nthOfMonth(dates[0]) : null;

  const stretches: DateRange[] = [];
  let start = 0;
  for (let i = 1; i <= dates.length; i++) {
    if (i < dates.length && dates[i] - dates[i - 1] < STRETCH_GAP) {
      continue;
    }
    const stretch = dates.slice(start, i);
    start = i;
    const on = stretch.filter((day) => weekdays.includes(weekdayOf(day)));
    if (on.length === 0) {
      continue;
    }
    let possible = 0;
    for (const w of weekdays) {
      const from = stretch[0] + ((w - weekdayOf(stretch[0]) + 7) % 7);
      for (let day = from; day <= stretch[stretch.length - 1]; day += 7) {
        if (nth === null || nthOfMonth(day) === nth) {
          possible++;
        }
      }
    }
    const weeks = new Set(stretch.map((day) => day - weekdayOf(day))).size;
    if (
      on.length / possible >= REGULAR_SHARE &&
      (weeks >= REGULAR_WEEKS || stretch.length >= REGULAR_DATES)
    ) {
      stretches.push(rangeOf(on));
    }
  }
  return { weekdays, nth, stretches };
}

/**
 * Name the regular types that share weekdays: by range where it overlaps no
 * other's, else by a service only that type runs or lacks, the one with most
 * trips, else by number of dates and range.
 */
function distinguish(
  group: DayType[],
  trips: ReadonlyMap<string, number>
): Map<DayType, DayTypeDistinction | null> {
  const out = new Map<DayType, DayTypeDistinction | null>();
  if (group.length === 1) {
    return out.set(group[0], null);
  }
  const running = new Map<string, number>();
  for (const type of group) {
    for (const id of type.services) {
      running.set(id, (running.get(id) ?? 0) + 1);
    }
  }
  const candidates = [...running.keys()].sort(
    (a, b) => (trips.get(b) ?? 0) - (trips.get(a) ?? 0) || byText(a, b)
  );
  for (const type of group) {
    const { range } = type;
    if (group.every((o) => o === type || !overlaps(o.range, range))) {
      out.set(type, { by: 'range', range });
      continue;
    }
    const own = new Set(type.services);
    const only = candidates.find((id) => own.has(id) && running.get(id) === 1);
    const lacks = candidates.find(
      (id) => !own.has(id) && running.get(id) === group.length - 1
    );
    const serviceId = only ?? lacks;
    out.set(
      type,
      serviceId === undefined
        ? { by: 'count', count: type.dates.length, range }
        : { by: 'service', serviceId, runs: only !== undefined }
    );
  }
  return out;
}

function specialName(dates: EpochDay[]): DayTypeName {
  const range = rangeOf(dates);
  if (dates.length > 1 && range.last - range.first === dates.length - 1) {
    return { kind: 'run', range };
  }
  return dates.length <= NAMED_DATES
    ? { kind: 'dates', dates }
    : { kind: 'count', count: dates.length, range };
}

/**
 * Finds the regular type usual on a date: the one running on the nearest date
 * with its weekday, the type with more dates on a tie.
 */
function usualFinder(regular: DayType[]): (day: EpochDay) => DayType | null {
  const perWeekday = Array.from({ length: 7 }, () => ({
    days: [] as EpochDay[],
    types: new Map<EpochDay, DayType>(),
  }));
  for (const type of regular) {
    for (const day of type.dates) {
      const weekday = weekdayOf(day);
      if (type.weekdays.includes(weekday)) {
        perWeekday[weekday].days.push(day);
        perWeekday[weekday].types.set(day, type);
      }
    }
  }
  perWeekday.forEach(({ days }) => days.sort((a, b) => a - b));
  return (day) => {
    const { days, types } = perWeekday[weekdayOf(day)];
    let low = 0;
    let high = days.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (days[mid] < day) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    const before = types.get(days[low - 1]);
    const after = types.get(days[low]);
    if (!before || !after) {
      return before ?? after ?? null;
    }
    const nearer = day - days[low - 1] - (days[low] - day);
    return nearer < 0 ||
      (nearer === 0 && before.dates.length >= after.dates.length)
      ? before
      : after;
  };
}

function comparisonsOf(
  type: DayType,
  usualOn: (day: EpochDay) => DayType | null
): DayTypeComparison[] {
  const perUsual = new Map<DayType | null, EpochDay[]>();
  for (const day of type.dates) {
    const usual = usualOn(day);
    const dates = perUsual.get(usual);
    if (dates) {
      dates.push(day);
    } else {
      perUsual.set(usual, [day]);
    }
  }
  const own = new Set(type.services);
  return [...perUsual].map(([usual, dates]) => {
    const theirs = new Set(usual?.services);
    return {
      usual,
      dates,
      off: usual ? usual.services.filter((id) => !own.has(id)) : [],
      added: usual ? type.services.filter((id) => !theirs.has(id)) : [],
    };
  });
}

/** Periods from where each regular type runs; none when they all connect. */
function periodsOf(
  regular: DayType[],
  stretches: ReadonlyMap<DayType, DateRange[]>
): ServicePeriod[] {
  const parts = regular
    .flatMap((type) => stretches.get(type)!.map((range) => ({ type, range })))
    .sort((a, b) => a.range.first - b.range.first);
  const periods: { range: DateRange; types: Set<DayType> }[] = [];
  for (const { type, range } of parts) {
    const last = periods[periods.length - 1];
    if (last && range.first <= last.range.last) {
      last.range.last = Math.max(last.range.last, range.last);
      last.types.add(type);
    } else {
      periods.push({ range: { ...range }, types: new Set([type]) });
    }
  }
  return periods.length < 2
    ? []
    : periods.map(({ range, types }) => ({
        range,
        types: regular.filter((type) => types.has(type)),
      }));
}

/** Group every date of the feed by the services with trips running on it. */
export function serviceDayTypes(calendar: ServiceCalendar): ServiceDayTypes {
  const { services, trips } = calendar;
  const hasTrips = (id: string): boolean => (trips.get(id) ?? 0) > 0;
  const ids = [...services.keys()].filter(hasTrips).sort(byText);

  const stretches = new Map<DayType, DateRange[]>();
  const groups = new Map<string, DayType[]>();
  const nths = new Map<DayType, number | null>();
  const regular: DayType[] = [];
  const special: DayType[] = [];
  const byDate = new Map<EpochDay, DayType>();
  const running = new Set<string>();
  for (const { active, dates } of datesPerSet(
    ids.map((id) => services.get(id)!)
  )) {
    const pattern = patternOf(dates);
    const isRegular = pattern.stretches.length > 0;
    const type: DayType = {
      id: gtfsDateOfDay(dates[0]),
      regular: isRegular,
      services: active.map((i) => ids[i]),
      dates,
      range: rangeOf(dates),
      weekdays: pattern.weekdays,
      extra: isRegular
        ? dates.filter((day) => !pattern.weekdays.includes(weekdayOf(day)))
        : [],
      name: specialName(dates),
      comparisons: [],
    };
    type.services.forEach((id) => running.add(id));
    dates.forEach((day) => byDate.set(day, type));
    if (isRegular) {
      regular.push(type);
      stretches.set(type, pattern.stretches);
      nths.set(type, pattern.nth);
      const key = `${pattern.weekdays.join()} ${pattern.nth}`;
      groups.set(key, [...(groups.get(key) ?? []), type]);
    } else {
      special.push(type);
    }
  }

  for (const group of groups.values()) {
    for (const [type, distinction] of distinguish(group, trips)) {
      type.name = {
        kind: 'weekdays',
        weekdays: type.weekdays,
        nth: nths.get(type)!,
        distinction,
      };
    }
  }
  regular.sort(
    (a, b) => a.weekdays[0] - b.weekdays[0] || a.range.first - b.range.first
  );
  special.sort((a, b) => a.range.first - b.range.first);

  const usualOn = usualFinder(regular);
  for (const type of special) {
    type.comparisons = comparisonsOf(type, usualOn);
  }

  const types = [...regular, ...special];
  const range: DateRange | null =
    types.length > 0
      ? {
          first: Math.min(...types.map((type) => type.range.first)),
          last: Math.max(...types.map((type) => type.range.last)),
        }
      : null;
  const noService: ServiceDayTypes['noService'] = [];
  for (let day = range?.first ?? 0; day < (range?.last ?? 0); day++) {
    const usual = byDate.has(day) ? null : usualOn(day);
    if (
      usual &&
      (byDate.get(day - 7) === usual || byDate.get(day + 7) === usual)
    ) {
      noService.push({ date: day, usual });
    }
  }

  return {
    types,
    byDate,
    range,
    periods: periodsOf(regular, stretches),
    noService,
    withoutTrips: [...services.keys()]
      .filter((id) => !hasTrips(id))
      .sort(byText),
    neverRun: [...trips.keys()]
      .filter((id) => hasTrips(id) && !running.has(id))
      .sort(byText),
  };
}

/** Service ids running on `day`, those without trips included, sorted. */
export function servicesOnDay(
  calendar: ServiceCalendar,
  day: EpochDay
): string[] {
  return [...calendar.services]
    .filter(([, dates]) => runsOn(dates, day))
    .map(([id]) => id)
    .sort(byText);
}
