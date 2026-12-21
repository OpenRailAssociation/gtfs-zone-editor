/**
 * How a timetable cell shows its `stop_times` diff (ADR 0001): an outline on
 * an added or changed row, a dot whose tooltip lists the reference values, and
 * the reference times struck under a removed row's still-editable cell.
 */

import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { diffDot, diffOldValueHtml } from './diff-field';
import type { StopTimeCellDiff } from './timetable-stop-time-diff';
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
 * The dot in the cell's corner for an added or changed row. A removed row
 * shows its dot on the struck line instead.
 */
export function stopTimeCellMarker(
  diff: StopTimeCellDiff | undefined,
  live?: (field: string) => string | undefined
): string {
  if (!diff || diff.kind === 'removed') {
    return '';
  }
  const dot =
    diff.kind === 'added'
      ? diffDot('added', false)
      : diffDot('changed', diff.formatting, changedFieldsHtml(diff, live));
  return `<span class="absolute top-0.5 right-0.5 inline-flex" data-diff-stop-time="${diff.kind}">${dot}</span>`;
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
export function removedStopTimeLine(reference: Row): string {
  const times = referenceTimes(reference);
  const detail = `<div>${tHtml('tt.diffStopTimeRemoved', { sequence: reference.stop_sequence ?? '' })}</div>`;
  return `<div class="flex items-center justify-center gap-1 font-mono text-[10px] leading-4 text-error select-none" data-diff-stop-time="removed">${diffDot('removed', false, detail)}<span class="line-through">${escapeHtml(times || t('diff.fieldWasEmpty'))}</span></div>`;
}
