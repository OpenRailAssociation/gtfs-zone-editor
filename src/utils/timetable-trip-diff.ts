/**
 * How the timetable shows the diff of its trips (ADR 0001): a tint and a dot
 * on each added or changed trip column, and the trips the reference ran in
 * the shown timetable that live no longer has, listed under the grid; in the
 * frequency band, each trip's removed headway periods in their own struck
 * slots. Cells read their own `stop_times` diff.
 */

import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { tooltipContentAttr } from 'gtfs-zone-web-common/ui/field-label';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { DiffEntry } from '../feed/feed-diff';
import { t } from '../i18n/messages';
import { pageStateHref } from '../modules/page-state-manager';
import { diffEntryPage } from './diff-changes';
import { diffDot, diffRowRevertButton } from './diff-field';
import { TimeFormatter } from './time-formatter';

/** The timetable a removed trip has to have run in to be listed under it. */
export interface ShownTimetable {
  /** The shown route_id, and its reference id when it was renamed. */
  routeIds: readonly string[];
  /** The shown service_id, and its reference id when it was renamed. */
  serviceIds: readonly string[];
  /** `''` for a feed that leaves direction_id out. */
  direction_id: string;
}

export interface RemovedTrip {
  key: string;
  row: Row;
}

/**
 * The removed trips that ran in `shown`, by trip_id. A trip with no
 * direction_id runs in the `''` direction, as the grid has it.
 */
export function removedTripsOf(
  removed: readonly RemovedTrip[],
  shown: ShownTimetable
): RemovedTrip[] {
  return removed
    .filter(
      ({ row }) =>
        shown.routeIds.includes(row.route_id ?? '') &&
        shown.serviceIds.includes(row.service_id ?? '') &&
        (row.direction_id ?? '') === shown.direction_id
    )
    .sort((a, b) => (a.row.trip_id ?? '').localeCompare(b.row.trip_id ?? ''));
}

// Whole class names, so Tailwind finds them in the source.
const COLUMN_TINT = {
  added: 'bg-success/10',
  changed: 'bg-warning/10',
} as const;

/** The background of an added or changed trip column's cells. */
export function tripColumnTint(entry: Pick<DiffEntry, 'kind'> | null): string {
  if (entry?.kind === 'added' || entry?.kind === 'changed') {
    return COLUMN_TINT[entry.kind];
  }
  return '';
}

/** What names a removed trip beside its id: headsign, else short name. */
function tripLabel(row: Row): string {
  return row.trip_headsign || row.trip_short_name || '';
}

/**
 * The list under the grid of trips removed from the shown timetable, each
 * linking to its read-only page; empty when there are none. The timetable's
 * click handler follows the link through the page state, keeping `diff=1`.
 */
export function renderRemovedTrips(trips: readonly RemovedTrip[]): string {
  if (trips.length === 0) {
    return '';
  }
  const items = trips
    .map(({ key, row }) => {
      const label = tripLabel(row);
      const body = `${diffDot('removed', false)}<code class="text-error">${escapeHtml(row.trip_id ?? '')}</code>${label ? `<span class="truncate opacity-70">${escapeHtml(label)}</span>` : ''}`;
      const page = diffEntryPage('trips', { kind: 'removed', key }, null);
      const restore = diffRowRevertButton('trips', key, 'restore', {
        title: t('tt.diffRestoreTripTitle', { trip: row.trip_id ?? key }),
        text: t('tt.diffRestoreTrip'),
      });
      return page
        ? `<li class="flex items-center gap-1"><a class="flex items-center gap-1 rounded hover:bg-base-200" href="${escapeHtml(pageStateHref(page))}" data-removed-trip="${escapeHtml(key)}">${body}</a>${restore}</li>`
        : `<li class="flex items-center gap-1" data-removed-trip="${escapeHtml(key)}">${body}${restore}</li>`;
    })
    .join('');
  return `
    <section class="shrink-0 max-h-32 overflow-y-auto border-t border-base-300 px-2 py-1 text-xs" data-diff-removed-trips>
      <h3 class="font-semibold text-error">${escapeHtml(t('tt.diffRemovedTrips', { count: formatNumber(trips.length) }))}</h3>
      <ul class="flex flex-wrap gap-x-4 gap-y-0.5">${items}</ul>
    </section>
  `;
}

/** A frequencies.txt period the reference has and live does not. */
export interface RemovedFrequency {
  key: string;
  row: Row;
}

/** Unparseable start times sort last, as the band's live periods do. */
function startSeconds(start_time: string | undefined): number {
  return TimeFormatter.timeToSeconds(start_time) ?? Number.POSITIVE_INFINITY;
}

/**
 * The removed periods of each shown trip, by its live trip_id, in start_time
 * order. A removed row names its reference trip, so a renamed trip's
 * `renamedFrom` claims it before a live trip that took that id does.
 */
export function removedFrequenciesOf(
  removed: readonly RemovedFrequency[],
  trips: ReadonlyArray<{ trip_id: string; renamedFrom?: string }>
): Map<string, RemovedFrequency[]> {
  const liveOf = new Map<string, string>();
  for (const { trip_id } of trips) {
    liveOf.set(trip_id, trip_id);
  }
  for (const { trip_id, renamedFrom } of trips) {
    if (renamedFrom !== undefined) {
      liveOf.set(renamedFrom, trip_id);
    }
  }
  const byTrip = new Map<string, RemovedFrequency[]>();
  for (const entry of removed) {
    const live = liveOf.get(entry.row.trip_id ?? '');
    if (live === undefined) {
      continue;
    }
    const list = byTrip.get(live);
    if (list) {
      list.push(entry);
    } else {
      byTrip.set(live, [entry]);
    }
  }
  for (const list of byTrip.values()) {
    list.sort((a, b) => {
      const at = startSeconds(a.row.start_time);
      const bt = startSeconds(b.row.start_time);
      return at === bt ? 0 : at - bt;
    });
  }
  return byTrip;
}

/** One slot of a trip's frequency band: a live period or a removed one. */
export type FrequencySlot<P> =
  | { live: P; removed?: undefined }
  | { live?: undefined; removed: RemovedFrequency };

/**
 * A trip's band slots: its live periods and its removed ones interleaved by
 * start_time, a live period first on a tie.
 */
export function frequencySlots<P extends { start_time: string }>(
  live: readonly P[],
  removed: readonly RemovedFrequency[]
): FrequencySlot<P>[] {
  const slots: Array<{ slot: FrequencySlot<P>; at: number; order: number }> = [
    ...live.map((p, i) => ({
      slot: { live: p },
      at: startSeconds(p.start_time),
      order: i,
    })),
    ...removed.map((r, i) => ({
      slot: { removed: r },
      at: startSeconds(r.row.start_time),
      order: live.length + i,
    })),
  ];
  return slots
    .sort((a, b) => (a.at === b.at ? a.order - b.order : a.at - b.at))
    .map(({ slot }) => slot);
}

/** The frequencies.txt fields a band slot stacks, in spec order. */
const PERIOD_FIELDS = [
  'start_time',
  'end_time',
  'headway_secs',
  'exact_times',
] as const;

/**
 * A removed period's band cell: its reference values struck in the error
 * colour, read-only, with the same four sub-rows and button line as a live
 * period so the band row keeps one height.
 */
export function renderRemovedPeriodCell(period: RemovedFrequency): string {
  const { row } = period;
  const tip = escapeHtml(
    t('tt.diffRemovedPeriod', { trip: row.trip_id ?? '' })
  );
  const values = PERIOD_FIELDS.map(
    (field) =>
      `<span class="block h-6 leading-6 truncate font-mono text-xs px-1 line-through text-error" data-field="${field}">${escapeHtml(row[field] || '-')}</span>`
  ).join('');
  return `
    <td class="text-center p-2 field-tooltip-trigger" data-diff-removed-period="${escapeHtml(period.key)}" ${tooltipContentAttr(tip)}>
      ${values}
      <div class="flex h-4 items-center justify-end gap-0.5">${diffRowRevertButton('frequencies', period.key, 'restore', { title: t('tt.diffRestorePeriod'), compact: true })}${diffDot('removed', false)}</div>
    </td>
  `;
}
