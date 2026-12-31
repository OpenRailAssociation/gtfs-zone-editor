/**
 * What the service calendar draws: the live feed's day types, the days and
 * services that differ from the reference, and the routes of each service.
 * docs/architecture.md#service-calendar
 */

import type { EpochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import type { EditorFeed } from '../feed/editor-feed';
import type { DiffKind } from '../feed/feed-diff';
import { getRouteDisplay } from '../utils/entity-display';
import { feedBounds, type FeedBounds } from '../utils/feed-bounds';
import type { ServiceCalendar } from '../utils/service-calendar';
import {
  serviceDayTypes,
  type DateRange,
  type DayType,
  type ServiceDayTypes,
} from '../utils/service-day-types';
import {
  dayChanges,
  serviceDays,
  type DayChange,
} from '../utils/service-day-changes';
import { diffEntries, guardDiffRead, pageDiffOn } from './page-diff';
import { calendarDateKeyService } from '../utils/gtfs-primary-keys';

/** A service whose calendar or calendar_dates rows differ. */
export interface ServiceDiff {
  kind: DiffKind;
  formatting: boolean;
  renamedFrom?: string;
}

/** A service whose rows, or whose days with trips, differ. */
export interface ServiceChange extends ServiceDiff {
  /** How many days it gained and lost. */
  runs: number;
  stopped: number;
  /** Removed, with a `calendar.txt` row its removed page can show. */
  hasRemovedPage: boolean;
}

export interface Services {
  calendar: ServiceCalendar;
  /** By live id; empty while diff mode is off. */
  diffs: ReadonlyMap<string, ServiceDiff>;
}

export interface CalendarModel {
  live: ServiceCalendar;
  types: ServiceDayTypes;
  colors: Map<string, string>;
  /** Colours stand for weekdays: there are more regular types than colours. */
  colorsShared: boolean;
  /** `feed_info` dates, marked on their days. */
  bounds: FeedBounds;
  /** Every date worth a month: the types' and those that changed. */
  span: DateRange | null;
  /** Route names per service, in reading order. */
  routes: ServiceRoutes;
  /** Null while diff mode is off. */
  diff: {
    days: Map<EpochDay, DayChange>;
    services: Map<string, ServiceChange>;
    reference: ServiceCalendar;
  } | null;
}

type ServiceRoutes = Map<string, string[]>;

/** Ordered so that neighbouring types stay apart. */
const TYPE_COLORS = [
  '#4e79a7',
  '#f28e2b',
  '#76b7b2',
  '#b07aa1',
  '#9c755f',
  '#ff9da7',
  '#edc948',
  '#59a14f',
  '#e15759',
];

/** Orders ids and route names as a person would: 2 before 10. */
export const collator = new Intl.Collator(undefined, { numeric: true });
const modelTypes = new WeakMap<ServiceCalendar, ServiceDayTypes>();
const routesPerCalendar = new WeakMap<
  ServiceCalendar,
  Promise<ServiceRoutes>
>();
const ownTypes = new WeakMap<object, DayType | null>();

function typesOf(calendar: ServiceCalendar): ServiceDayTypes {
  let types = modelTypes.get(calendar);
  if (!types) {
    const t0 = performance.now();
    types = serviceDayTypes(calendar);
    modelTypes.set(calendar, types);
    console.log(
      `[ServiceCalendarModel] ${types.types.length} day types of ${calendar.services.size} services in ${Math.round(performance.now() - t0)}ms`
    );
  }
  return types;
}

/** One service's own dates as a day type, for its pattern in words. */
export function ownTypeOf(
  calendar: ServiceCalendar,
  id: string
): DayType | null {
  const service = calendar.services.get(id);
  if (!service) {
    return null;
  }
  let type = ownTypes.get(service);
  if (type === undefined) {
    type =
      serviceDayTypes({
        services: new Map([[id, service]]),
        trips: new Map([[id, 1]]),
      }).types[0] ?? null;
    ownTypes.set(service, type);
  }
  return type;
}

function typeColors(types: readonly DayType[]): {
  colors: Map<string, string>;
  shared: boolean;
} {
  const regular = types.filter((type) => type.regular);
  const shared = regular.length > TYPE_COLORS.length;
  const patterns = [...new Set(regular.map((type) => type.weekdays.join()))];
  return {
    shared,
    colors: new Map(
      regular.map((type, i) => [
        type.id,
        TYPE_COLORS[
          (shared ? patterns.indexOf(type.weekdays.join()) : i) %
            TYPE_COLORS.length
        ],
      ])
    ),
  };
}

async function readRoutes(
  feed: EditorFeed,
  live: ServiceCalendar
): Promise<ServiceRoutes> {
  let read = routesPerCalendar.get(live);
  if (!read) {
    const t0 = performance.now();
    read = feed.countBy2('trips', 'route_id', 'service_id').then((counts) => {
      const names = new Map<string, string[]>();
      const routes = new Map(
        feed.table('routes').map((route) => [route.route_id, route])
      );
      for (const [route_id, perService] of Object.entries(counts)) {
        const route = routes.get(route_id);
        const name = route ? getRouteDisplay(route).primary : route_id;
        for (const id of Object.keys(perService)) {
          names.set(id, [...(names.get(id) ?? []), name]);
        }
      }
      console.log(
        `[ServiceCalendarModel] routes in ${Math.round(performance.now() - t0)}ms`
      );
      names.forEach((list) => list.sort(collator.compare));
      return names;
    });
    routesPerCalendar.set(live, read);
    read.catch(() => routesPerCalendar.delete(live));
  }
  return read;
}

function diffKind(
  live: ServiceCalendar,
  reference: ServiceCalendar,
  id: string
): DiffKind {
  return !reference.services.has(id)
    ? 'added'
    : !live.services.has(id)
      ? 'removed'
      : 'changed';
}

/** Every service whose own rows differ, by live id. */
async function serviceDiffs(
  live: ServiceCalendar,
  reference: ServiceCalendar
): Promise<Map<string, ServiceDiff>> {
  const [calendar, dates] = await Promise.all([
    diffEntries('calendar'),
    diffEntries('calendar_dates'),
  ]);
  const defined = (id: string) =>
    live.services.has(id) || reference.services.has(id);
  const out = new Map<string, ServiceDiff>();
  for (const [entries, idOf] of [
    [calendar, (key: string) => key],
    [
      dates,
      (key: string) => (defined(key) ? key : calendarDateKeyService(key)),
    ],
  ] as const) {
    for (const [key, entry] of entries ?? []) {
      const id = idOf(key);
      // A renamed service's lost rows still name its old id.
      if (!defined(id)) {
        continue;
      }
      const from = entry.renamedFrom && idOf(entry.renamedFrom);
      const before = out.get(id);
      out.set(id, {
        kind: diffKind(live, reference, id),
        formatting:
          entry.kind === 'changed' &&
          entry.formatting &&
          before?.formatting !== false,
        renamedFrom: from && from !== id ? from : before?.renamedFrom,
      });
    }
  }
  return out;
}

/** Every service whose rows or days differ, by live id. */
async function serviceChanges(
  live: ServiceCalendar,
  reference: ServiceCalendar,
  days: Map<EpochDay, DayChange>
): Promise<Map<string, ServiceChange>> {
  const [own, calendar] = await Promise.all([
    serviceDiffs(live, reference),
    diffEntries('calendar'),
  ]);
  const gained = new Map<string, number>();
  const lost = new Map<string, number>();
  const real = new Set<string>();
  const countUp = (map: Map<string, number>, ids: string[]) =>
    ids.forEach((id) => map.set(id, (map.get(id) ?? 0) + 1));
  for (const change of days.values()) {
    countUp(gained, change.runs);
    countUp(lost, change.stopped);
    for (const ids of Object.values(change) as string[][]) {
      ids.forEach((id) => real.add(id));
    }
  }
  return new Map(
    [...new Set([...own.keys(), ...real])].sort(collator.compare).map((id) => [
      id,
      {
        kind: diffKind(live, reference, id),
        formatting: !real.has(id) && own.get(id)!.formatting,
        renamedFrom: own.get(id)?.renamedFrom,
        runs: gained.get(id) ?? 0,
        stopped: lost.get(id) ?? 0,
        hasRemovedPage: calendar?.get(id)?.kind === 'removed',
      },
    ])
  );
}

/** The live calendar and, in diff mode, the reference's. */
function loadCalendars(
  feed: EditorFeed
): Promise<[ServiceCalendar, ServiceCalendar | null]> {
  return Promise.all([
    feed.serviceCalendar(),
    pageDiffOn() && feed.referenceOpen
      ? guardDiffRead(feed.serviceCalendar('reference'))
      : null,
  ]);
}

/** When each service runs and, in diff mode, which of them differ. */
export async function loadServices(feed: EditorFeed): Promise<Services> {
  const [calendar, reference] = await loadCalendars(feed);
  return {
    calendar,
    diffs: reference ? await serviceDiffs(calendar, reference) : new Map(),
  };
}

/** Read the feed and, in diff mode, the reference. */
export async function loadCalendarModel(
  feed: EditorFeed
): Promise<CalendarModel> {
  const [live, reference] = await loadCalendars(feed);
  const types = typesOf(live);
  const days = reference ? dayChanges(live, reference) : null;
  const { colors, shared } = typeColors(types.types);
  const ends = [
    ...(types.range ? [types.range.first, types.range.last] : []),
    ...(days?.keys() ?? []),
  ];
  if (ends.length === 0) {
    for (const service of live.services.values()) {
      const own = serviceDays(service);
      if (own.length > 0) {
        ends.push(own[0], own[own.length - 1]);
      }
    }
  }
  const [routes, services] = await Promise.all([
    readRoutes(feed, live),
    days && reference ? serviceChanges(live, reference, days) : null,
  ]);
  return {
    live,
    types,
    colors,
    colorsShared: shared,
    bounds: feedBounds(feed),
    span:
      ends.length === 0
        ? null
        : {
            first: ends.reduce((a, b) => Math.min(a, b)),
            last: ends.reduce((a, b) => Math.max(a, b)),
          },
    routes,
    diff: days && services && reference ? { days, services, reference } : null,
  };
}
