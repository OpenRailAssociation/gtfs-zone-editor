/**
 * How a timetable cell shows its `stop_times` diff (ADR 0001): an outline on
 * an added or changed row, a dot whose tooltip lists the reference values, and
 * the reference times struck under a removed row's still-editable cell.
 */

import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { diffDot, diffOldValueHtml, diffRowRevertButton } from './diff-field';
import type { StopTimeCellDiff } from './timetable-stop-time-diff';
import type { RevertRow } from '../feed/diff-revert';
import { onlyRenumbered } from './diff-group-rows';
import { t, tHtml } from '../i18n/messages';

// Whole class names, so Tailwind finds them in the source.
const ADDED_OUTLINE = 'outline -outline-offset-2 outline-success';
const CHANGED_OUTLINE = 'outline -outline-offset-2 outline-warning';

/** The cell's outline classes: none for a formatting-only change or a removal. */
export function stopTimeCellOutlineClass(diff?: StopTimeCellDiff): string {
  if (diff?.kind === 'added') {
    return ADDED_OUTLINE;
  }
  if (diff?.kind === 'changed' && !diff.formatting) {
    return CHANGED_OUTLINE;
  }
  return '';
}

/**
 * The reference value of every changed field, struck, as tooltip lines.
 * `live` gives a field's live value, shown after the old one when the change
 * is formatting only, since both would otherwise read alike.
 */
export function changedFieldsHtml(
  diff: Extract<StopTimeCellDiff, { kind: 'changed' }>,
  live: (field: string) => string | undefined = () => undefined
): string {
  return diff.fields
    .map((field) =>
      diffOldValueHtml(diff.old[field] ?? '', {
        prefix: `${field}:`,
        now: diff.formatting ? live(field) : undefined,
      })
    )
    .join('');
}

/**
 * The row pairs a revert of the cell's row names: its one pair, or the
 * removed and the added pair when the cell shows both. Null when the row only
 * has another number: numbers go back with the whole trip, from its header.
 */
export function stopTimeRevertRows(
  diff: StopTimeCellDiff,
  liveSequence: string | undefined
): RevertRow[] | null {
  if (diff.kind === 'removed') {
    return [{ reference: diff.reference.stop_sequence ?? '' }];
  }
  const live = liveSequence ?? '';
  if (diff.kind === 'added') {
    return [{ live }];
  }
  const reference = diff.old.stop_sequence ?? '';
  if (diff.replaced) {
    return [{ reference }, { live }];
  }
  return onlyRenumbered(diff.fields, live, reference)
    ? null
    : [{ live, reference }];
}

/**
 * The dot in the cell's corner for an added or changed row, and with
 * `trip_id` a button taking the row back to the reference (deleting an
 * added one). A removed row shows its dot on the struck line instead.
 */
export function stopTimeCellMarker(
  diff: StopTimeCellDiff | undefined,
  live: (field: string) => string | undefined = () => undefined,
  trip_id?: string
): string {
  if (!diff || diff.kind === 'removed') {
    return '';
  }
  const dot =
    diff.kind === 'added'
      ? diffDot('added', false)
      : diffDot('changed', diff.formatting, changedFieldsHtml(diff, live));
  const rows = stopTimeRevertRows(diff, live('stop_sequence'));
  const revert =
    trip_id === undefined || rows === null
      ? ''
      : diffRowRevertButton(
          'stop_times',
          trip_id,
          diff.kind === 'added' ? 'remove' : 'revert',
          {
            rows,
            title: t(
              diff.kind === 'added'
                ? 'tt.diffRemoveStopTime'
                : 'tt.diffRevertStopTime'
            ),
            compact: true,
          }
        );
  return `<span class="absolute top-0.5 right-0.5 z-10 inline-flex items-center gap-0.5" data-diff-stop-time="${diff.kind}">${revert}${dot}</span>`;
}

/** The reference row's times: arrival and departure, or its window ends. */
function referenceTimes(reference: Row): string {
  const arrival = reference.arrival_time ?? '';
  const departure = reference.departure_time ?? '';
  if (arrival !== '' || departure !== '') {
    return arrival === departure || arrival === '' || departure === ''
      ? arrival || departure
      : `${arrival} / ${departure}`;
  }
  const start = reference.start_pickup_drop_off_window ?? '';
  const end = reference.end_pickup_drop_off_window ?? '';
  return start === '' && end === '' ? '' : `${start} - ${end}`;
}

/**
 * A removed row's reference times, struck, under the live cell. It carries no
 * `.time-span` and no edit attributes: keyboard navigation counts the spans
 * of every cell, and the live cell above it is where the stop is added back.
 */
export function removedStopTimeLine(reference: Row, trip_id?: string): string {
  const times = referenceTimes(reference);
  const detail = `<div>${tHtml('tt.diffStopTimeRemoved', { sequence: reference.stop_sequence ?? '' })}</div>`;
  const restore =
    trip_id === undefined
      ? ''
      : diffRowRevertButton('stop_times', trip_id, 'restore', {
          rows: [{ reference: reference.stop_sequence ?? '' }],
          title: t('tt.diffRestoreStopTime'),
          compact: true,
        });
  return `<div class="flex items-center justify-center gap-1 font-mono text-[10px] leading-4 text-error select-none" data-diff-stop-time="removed">${diffDot('removed', false, detail)}<span class="line-through">${escapeHtml(times || t('diff.fieldWasEmpty'))}</span>${restore}</div>`;
}
