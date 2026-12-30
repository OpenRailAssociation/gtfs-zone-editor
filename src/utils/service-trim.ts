/**
 * Services active outside the dates `feed_info` gives the feed
 * (service_outside_feed_dates), and trimming them to those dates: the
 * `calendar` row's start_date and end_date move to the bound they pass, and
 * the `calendar_dates` rows beyond it are deleted. A trim never leaves a start
 * after the end or a service without an active day; there is none then.
 */

import type { ValidationEntity } from '../modules/gtfs-validator';
import type { EditorFeed, FeedRow } from '../feed/editor-feed';
import { deleteOp, updateOp } from '../feed/patch-build';
import type { SingleGTFSPatch } from '../types/patch';
import { t } from '../i18n/messages';
import { dayDate, dayNumber, serviceRuns, type DayRun } from './calendar-rules';
import { feedBounds, type FeedBounds } from './feed-bounds';
import { formatGtfsDate } from './gtfs-date';
import { calendarDateKeyService } from './gtfs-primary-keys';

type Row = Record<string, string | undefined>;

/** The feed's dates as days; a side without a real date bounds nothing. */
export interface DayBounds {
  first: number;
  last: number;
}

/**
 * `bounds` as days. Null when neither is a date, or when they are the wrong
 * way round, which no service could fit.
 */
export function dayBounds(bounds: FeedBounds): DayBounds | null {
  const first = dayNumber(bounds.start ?? '');
  const last = dayNumber(bounds.end ?? '');
  if (
    (first === null && last === null) ||
    (first !== null && last !== null && first > last)
  ) {
    return null;
  }
  return { first: first ?? -Infinity, last: last ?? Infinity };
}

/** Whether a service with these runs is active on a day outside `bounds`. */
export function activeOutside(runs: DayRun[], bounds: DayBounds): boolean {
  return (
    runs.length > 0 &&
    (runs[0][0] < bounds.first || runs[runs.length - 1][1] > bounds.last)
  );
}

const day = (row: Row, field: string) => dayNumber(row[field] ?? '');

/** The `calendar_dates` rows outside `bounds`, of either exception type. */
function rowsOutside<T extends Row>(dates: readonly T[], bounds: DayBounds) {
  return dates.filter((row) => {
    const at = day(row, 'date');
    return at !== null && (at < bounds.first || at > bounds.last);
  });
}

interface ServiceTrim<T extends Row> {
  /** The `calendar` fields that move, by name. */
  moved: { start_date?: string; end_date?: string };
  /** `calendar_dates` rows to delete. */
  removed: T[];
  /** First and last date the trimmed service covers. */
  range: [start: string, end: string];
}

/**
 * How to trim one service, or null when it has no active day inside `bounds`
 * or its `calendar` row lies wholly outside them.
 *
 * @param calendar - its `calendar` row, if it has one
 * @param dates - its `calendar_dates` rows
 */
export function serviceTrim<T extends Row>(
  calendar: Row | null | undefined,
  dates: readonly T[],
  bounds: DayBounds
): ServiceTrim<T> | null {
  const [runs = []] = serviceRuns(calendar ? [calendar] : [], [
    ...dates,
  ]).values();
  const inside = runs.filter(
    ([start, end]) => end >= bounds.first && start <= bounds.last
  );
  if (inside.length === 0) {
    return null;
  }
  const removed = rowsOutside(dates, bounds);
  const start = calendar ? day(calendar, 'start_date') : null;
  const end = calendar ? day(calendar, 'end_date') : null;
  if (start === null || end === null) {
    return {
      moved: {},
      removed,
      range: [
        dayDate(Math.max(inside[0][0], bounds.first)),
        dayDate(Math.min(inside[inside.length - 1][1], bounds.last)),
      ],
    };
  }
  const first = Math.max(start, bounds.first);
  const last = Math.min(end, bounds.last);
  if (first > last) {
    return null;
  }
  return {
    moved: {
      ...(first !== start && { start_date: dayDate(first) }),
      ...(last !== end && { end_date: dayDate(last) }),
    },
    removed,
    range: [dayDate(first), dayDate(last)],
  };
}

/** What service_outside_feed_dates says of one service. */
interface OutsideFeed {
  message: string;
  /** Its `calendar` dates that are outside. */
  fields: string[];
  /** Its added dates that are outside, in file order. */
  dates: string[];
  trim: { range: [start: string, end: string]; removes: number } | null;
}

/**
 * The problem of a service active outside `bounds`.
 *
 * @param runs - the service's `serviceRuns`, for which `activeOutside` holds
 */
export function outsideFeedProblem(
  runs: DayRun[],
  calendar: Row | undefined,
  dates: readonly Row[],
  bounds: DayBounds
): OutsideFeed {
  const first = runs[0][0];
  const last = runs[runs.length - 1][1];
  const early = first < bounds.first;
  const late = last > bounds.last;
  const trim = serviceTrim(calendar, dates, bounds);
  const say = (date: number) => formatGtfsDate(dayDate(date));
  const start = calendar ? day(calendar, 'start_date') : null;
  const end = calendar ? day(calendar, 'end_date') : null;
  return {
    message: [
      early &&
        t('calendarRule.beforeFeed', {
          date: say(first),
          bound: say(bounds.first),
        }),
      late &&
        t('calendarRule.afterFeed', {
          date: say(last),
          bound: say(bounds.last),
        }),
      !trim && t('calendarRule.cannotTrim'),
    ]
      .filter(Boolean)
      .join('; '),
    fields: [
      ...(early && start !== null && start < bounds.first
        ? ['start_date']
        : []),
      ...(late && end !== null && end > bounds.last ? ['end_date'] : []),
    ],
    dates: rowsOutside(dates, bounds)
      .filter((row) => (row.exception_type ?? '').trim() === '1')
      .map((row) => (row.date ?? '').trim()),
    trim: trim && { range: trim.range, removes: trim.removed.length },
  };
}

export interface TrimServicesResult {
  services: number;
  /** `calendar_dates` rows deleted. */
  exceptions: number;
  /** Services that are gone. */
  missing: number;
  /** Services that can no longer be trimmed, or need no trim. */
  stale: number;
}

/**
 * Trim the service of each entity to the feed's dates, as one patch. The
 * bounds and rows are read now, so an edit since the check counts.
 */
export async function trimServices(
  entities: ValidationEntity[],
  feed: EditorFeed
): Promise<TrimServicesResult> {
  const result: TrimServicesResult = {
    services: 0,
    exceptions: 0,
    missing: 0,
    stale: 0,
  };
  const ids = [
    ...new Set(
      entities.map(({ file, id }) =>
        file === 'calendar_dates.txt' ? calendarDateKeyService(id) : id
      )
    ),
  ];
  const [calendars, rows] = await Promise.all([
    feed.byKeys('calendar', ids),
    feed.where('calendar_dates', [{ col: 'service_id', in: ids }]),
  ]);
  const datesOf = new Map<string, FeedRow[]>();
  for (const row of rows) {
    const list = datesOf.get(row.service_id) ?? [];
    list.push(row);
    datesOf.set(row.service_id, list);
  }
  const bounds = dayBounds(feedBounds(feed));

  const ops: SingleGTFSPatch[] = [];
  for (const [i, id] of ids.entries()) {
    const calendar = calendars[i];
    const dates = datesOf.get(id) ?? [];
    if (!calendar && dates.length === 0) {
      result.missing += 1;
      continue;
    }
    const trim = bounds && serviceTrim(calendar, dates, bounds);
    const move =
      trim && calendar ? updateOp('calendar', calendar, trim.moved) : null;
    if (!trim || (!move && trim.removed.length === 0)) {
      result.stale += 1;
      continue;
    }
    result.services += 1;
    result.exceptions += trim.removed.length;
    ops.push(
      ...(move ? [move] : []),
      ...trim.removed.map((row) => deleteOp('calendar_dates', row))
    );
  }

  if (ops.length === 0) {
    console.log('[ServiceTrim] nothing to trim');
    return result;
  }
  console.log(
    `[ServiceTrim] trimming ${result.services} services, deleting ${result.exceptions} calendar_dates rows`
  );
  await feed.apply(
    ops,
    t('fix.trimServicesLabel', {
      services: t('count.services', { count: result.services }),
    })
  );
  return result;
}

/** The one-line notification text for a finished run. */
export function describeServiceTrim(result: TrimServicesResult): string {
  const services = t('count.services', { count: result.services });
  const parts = [
    result.exceptions > 0
      ? t('fix.trimmedServicesRows', {
          services,
          exceptions: t('count.exceptions', { count: result.exceptions }),
        })
      : t('fix.trimmedServices', { services }),
  ];
  if (result.missing > 0) {
    parts.push(t('fix.skippedMissing', { count: result.missing }));
  }
  if (result.stale > 0) {
    parts.push(t('fix.skippedChanged', { count: result.stale }));
  }
  return parts.join('; ');
}
