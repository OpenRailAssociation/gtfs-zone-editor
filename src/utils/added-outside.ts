/**
 * Services with added dates (`calendar_dates` with exception_type 1) before
 * the start_date or after the end_date of their own `calendar` row
 * (added_date_outside_service_dates), and its two fixes: extending the
 * `calendar` dates to them with every active day as it was, or deleting them.
 */

import type { ServiceDates } from 'gtfs-zone-web-common/gtfs/service-rule';
import type { ValidationEntity } from '../modules/gtfs-validator';
import type { EditorFeed, FeedRow } from '../feed/editor-feed';
import { deleteOp, updateOp } from '../feed/patch-build';
import type { SingleGTFSPatch } from '../types/patch';
import { t } from '../i18n/messages';
import { gtfsDateOfDay } from './gtfs-date';
import { ServiceDatesBuilder, WEEKDAY_COLUMNS } from './service-calendar';
import { patternRunsOn, serviceRunsOn, setDayOps } from './service-day-edit';

type Row = Readonly<Record<string, string>>;

function datesOf(calendar: Row, exceptions: readonly Row[]): ServiceDates {
  const builder = new ServiceDatesBuilder();
  builder.addCalendar(
    '',
    calendar.start_date ?? '',
    calendar.end_date ?? '',
    WEEKDAY_COLUMNS.map((day) => calendar[day] ?? '')
  );
  for (const row of exceptions) {
    builder.addException('', row.date ?? '', row.exception_type ?? '');
  }
  return builder.services.get('')!;
}

/** Added days outside the `calendar` range, sorted; none without a range. */
function addedOutside(service: ServiceDates): number[] {
  return service.last < service.first
    ? []
    : [...service.added]
        .filter((day) => day < service.first || day > service.last)
        .sort((a, b) => a - b);
}

interface ServiceFix {
  ops: SingleGTFSPatch[];
  /** start_date and end_date values that move. */
  moved: number;
  /** `calendar_dates` rows inserted. */
  added: number;
  /** `calendar_dates` rows deleted. */
  deleted: number;
}

/** What the two fixes do to one service. */
type FixPlan = (calendar: Row, exceptions: readonly Row[]) => ServiceFix | null;

function serviceFix(ops: SingleGTFSPatch[], moved = 0): ServiceFix {
  return {
    ops,
    moved,
    added: ops.filter(({ op }) => op === 'insert').length,
    deleted: ops.filter(({ op }) => op === 'delete').length,
  };
}

/**
 * Moves start_date and end_date to the added dates outside them. Each day the
 * weekly pattern then covers gets the row that keeps it as it was, if it needs
 * one. Null when there is no such date.
 */
const extendPlan: FixPlan = (calendar, exceptions) => {
  const service = datesOf(calendar, exceptions);
  const outside = addedOutside(service);
  if (outside.length === 0) {
    return null;
  }
  const extended = {
    ...service,
    first: Math.min(service.first, outside[0]),
    last: Math.max(service.last, outside[outside.length - 1]),
  };
  const moved = {
    ...(extended.first < service.first && {
      start_date: gtfsDateOfDay(extended.first),
    }),
    ...(extended.last > service.last && {
      end_date: gtfsDateOfDay(extended.last),
    }),
  };
  const rowsAt = new Map<string, Row[]>();
  for (const row of exceptions) {
    rowsAt.set(row.date, [...(rowsAt.get(row.date) ?? []), row]);
  }
  const ops = [updateOp('calendar', calendar, moved)!];
  const keep = (from: number, to: number) => {
    for (let day = from; day <= to; day++) {
      if (patternRunsOn(extended, day)) {
        ops.push(
          ...setDayOps(
            calendar.service_id,
            extended,
            rowsAt.get(gtfsDateOfDay(day)) ?? [],
            day,
            serviceRunsOn(service, day)
          )
        );
      }
    }
  };
  keep(extended.first, service.first - 1);
  keep(service.last + 1, extended.last);
  return serviceFix(ops, Object.keys(moved).length);
};

/** Deletes the rows of the added dates outside; null when there are none. */
const deletePlan: FixPlan = (calendar, exceptions) => {
  const outside = new Set(
    addedOutside(datesOf(calendar, exceptions)).map(gtfsDateOfDay)
  );
  return outside.size === 0
    ? null
    : serviceFix(
        exceptions
          .filter((row) => outside.has(row.date))
          .map((row) => deleteOp('calendar_dates', row))
      );
};

/** What added_date_outside_service_dates says of one service. */
interface AddedOutsideProblem {
  /** The added dates outside, sorted. */
  dates: string[];
  /** The service's start and end date, now and once extended. */
  range: [start: string, end: string];
  extended: [start: string, end: string];
  /** `calendar_dates` rows that extending inserts and deletes. */
  adds: number;
  removes: number;
}

/**
 * The added dates of a service outside its `calendar` dates, or null when it
 * has none or those dates are missing, invalid or the wrong way round.
 *
 * @param exceptions - its `calendar_dates` rows
 */
export function addedOutsideProblem(
  calendar: Row,
  exceptions: readonly Row[]
): AddedOutsideProblem | null {
  const plan = extendPlan(calendar, exceptions);
  if (!plan) {
    return null;
  }
  const dates = addedOutside(datesOf(calendar, exceptions)).map(gtfsDateOfDay);
  const { start_date, end_date } = calendar;
  const last = dates[dates.length - 1];
  return {
    dates,
    range: [start_date, end_date],
    extended: [
      dates[0] < start_date ? dates[0] : start_date,
      last > end_date ? last : end_date,
    ],
    adds: plan.added,
    removes: plan.deleted,
  };
}

export interface AddedOutsideResult {
  services: number;
  /** `calendar_dates` rows inserted. */
  added: number;
  /** `calendar_dates` rows deleted. */
  deleted: number;
  /** Services whose `calendar` row is gone. */
  missing: number;
  /** Services that no longer have an added date outside. */
  stale: number;
}

/** Runs one fix on the service of each entity, as one patch over the rows as they are now. */
async function fixServices(
  entities: ValidationEntity[],
  feed: EditorFeed,
  plan: FixPlan,
  label: (services: string) => string
): Promise<AddedOutsideResult> {
  const result: AddedOutsideResult = {
    services: 0,
    added: 0,
    deleted: 0,
    missing: 0,
    stale: 0,
  };
  const ids = [...new Set(entities.map(({ id }) => id))];
  const [calendars, rows] = await Promise.all([
    feed.byKeys('calendar', ids),
    feed.where('calendar_dates', [{ col: 'service_id', in: ids }]),
  ]);
  const exceptions = new Map<string, FeedRow[]>(ids.map((id) => [id, []]));
  for (const row of rows) {
    exceptions.get(row.service_id)?.push(row);
  }
  const ops: SingleGTFSPatch[] = [];
  for (const [i, id] of ids.entries()) {
    const calendar = calendars[i];
    if (!calendar) {
      result.missing += 1;
      continue;
    }
    const fix = plan(calendar, exceptions.get(id)!);
    if (!fix) {
      result.stale += 1;
      continue;
    }
    result.services += 1;
    result.added += fix.added;
    result.deleted += fix.deleted;
    for (const op of fix.ops) {
      ops.push(op);
    }
  }
  if (ops.length === 0) {
    console.log('[AddedOutside] nothing to fix');
    return result;
  }
  console.log(
    `[AddedOutside] fixing ${result.services} services: ${result.added} calendar_dates rows added, ${result.deleted} deleted`
  );
  await feed.apply(ops, label(t('count.services', { count: result.services })));
  return result;
}

export function extendToAddedDates(
  entities: ValidationEntity[],
  feed: EditorFeed
): Promise<AddedOutsideResult> {
  return fixServices(entities, feed, extendPlan, (services) =>
    t('fix.extendServicesLabel', { services })
  );
}

export function deleteAddedOutside(
  entities: ValidationEntity[],
  feed: EditorFeed
): Promise<AddedOutsideResult> {
  return fixServices(entities, feed, deletePlan, (services) =>
    t('fix.deleteAddedLabel', { services })
  );
}

function withSkipped(text: string, result: AddedOutsideResult): string {
  return [
    text,
    result.missing > 0 && t('fix.skippedMissing', { count: result.missing }),
    result.stale > 0 && t('fix.skippedChanged', { count: result.stale }),
  ]
    .filter(Boolean)
    .join('; ');
}

/** The one-line notification text for a finished extension. */
export function describeExtend(result: AddedOutsideResult): string {
  return withSkipped(
    t('fix.extendedServices', {
      services: t('count.services', { count: result.services }),
      added: t('count.exceptions', { count: result.added }),
      deleted: t('count.exceptions', { count: result.deleted }),
    }),
    result
  );
}

/** The one-line notification text for a finished deletion. */
export function describeDeleteAdded(result: AddedOutsideResult): string {
  return withSkipped(
    t('fix.deletedRedundant', {
      exceptions: t('count.exceptions', { count: result.deleted }),
      services: t('count.services', { count: result.services }),
    }),
    result
  );
}
