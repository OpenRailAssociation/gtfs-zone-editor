/**
 * What the calendars around a month grid share: which dates they show, their
 * month and year controls and the steps between changed days. Every control
 * carries `data-cal` (`step`, `today`, `year`, `years`, `date`) and
 * `data-value`, for the calendar to handle by delegation.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import {
  epochDay,
  type EpochDay,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { t } from '../i18n/messages';
import {
  monthEnd,
  monthsBetween,
  monthStart,
  todayDay,
  yearOf,
} from './calendar-grid';
import { monthWords, NAME_CLASS } from './calendar-words';
import type { DateRange } from './service-day-types';

/** Years offered as buttons; more become a select. */
const YEAR_BUTTONS = 8;

/** Whether `span` has too many months to show at once. */
export function hasYears(span: DateRange | null): boolean {
  return span !== null && monthsBetween(span.first, span.last).length > 12;
}

/**
 * The dates shown when not a single month is: all months of `span`, or of a
 * long one the year of `month`, or the nearest year it has.
 */
export function yearScreen(span: DateRange | null, month: EpochDay): DateRange {
  const { first, last } = span ?? { first: month, last: month };
  const all = { first: monthStart(first), last: monthEnd(last) };
  if (!hasYears(span)) {
    return all;
  }
  const year = Math.max(yearOf(first), Math.min(yearOf(last), yearOf(month)));
  return {
    first: Math.max(all.first, epochDay(`${year}0101`)),
    last: Math.min(all.last, epochDay(`${year}1231`)),
  };
}

/**
 * Previous and next of the changed `days`, ascending, from the open day
 * `from`, or without one from `first`, the first day on screen.
 */
export function renderChangeSteps(
  days: readonly EpochDay[],
  first: EpochDay,
  from: EpochDay | null
): string {
  if (days.length === 0) {
    return '';
  }
  const before = days.filter((day) => day < (from ?? first)).pop();
  const after = days.find((day) => (from === null ? day >= first : day > from));
  const go = (day: EpochDay | undefined, key: string, label: string) =>
    `<button type="button" class="btn btn-xs" data-cal="date" data-value="${day ?? ''}" data-focus="${key}"${day === undefined ? ' disabled' : ''}>${escapeHtml(label)}</button>`;
  return `<span class="flex gap-2">${go(before, 'change-before', t('cal.diff.previous'))}${go(after, 'change-after', t('cal.diff.next'))}</span>`;
}

/**
 * Keep in `open` the `data-open` keys of the `<details>` opened under `root`,
 * so that a redraw can open them again. `onToggle` runs after a change.
 */
export function rememberOpen(
  root: HTMLElement,
  open: Set<string>,
  onToggle: (key: string) => void = () => {}
): void {
  root.addEventListener(
    'toggle',
    (event) => {
      const details = event.target as HTMLDetailsElement;
      const key = details.dataset.open;
      if (key === undefined || details.open === open.has(key)) {
        return;
      }
      if (details.open) {
        open.add(key);
      } else {
        open.delete(key);
      }
      onToggle(key);
    },
    true
  );
}

/**
 * Previous and next month around the shown one, and Today. `first` and `last`
 * are the dates the months can be turned to; `years` adds a year select.
 */
export function renderMonthNav(
  month: EpochDay,
  { first, last }: { first: EpochDay; last: EpochDay },
  years: boolean
): string {
  const today = monthStart(todayDay());
  const step = (by: -1 | 1, label: string, off: boolean) =>
    `<button type="button" class="btn btn-sm btn-square btn-ghost" data-cal="step" data-value="${by}" data-focus="step${by}" aria-label="${escapeHtml(label)}"${off ? ' disabled' : ''}>${by === -1 ? '&#8249;' : '&#8250;'}</button>`;
  return `<div class="flex flex-wrap items-center gap-1">
    ${step(-1, t('cal.previousMonth'), month <= first)}
    <span class="w-36 text-center text-sm font-semibold" aria-live="polite"><span class="${NAME_CLASS}">${escapeHtml(monthWords(month))}</span></span>
    ${step(1, t('cal.nextMonth'), monthEnd(month) >= last)}
    <button type="button" class="btn btn-xs btn-ghost" data-cal="today" data-focus="today"${month === today ? ' disabled' : ''}>${escapeHtml(t('cal.today'))}</button>
    ${years ? renderYearSelect(yearOf(first), yearOf(last), yearOf(month)) : ''}
  </div>`;
}

function renderYearSelect(first: number, last: number, year: number): string {
  const options = Array.from({ length: last - first + 1 }, (_, i) => {
    const y = first + i;
    return `<option${y === year ? ' selected' : ''}>${y}</option>`;
  });
  return `<select class="select select-xs w-20" data-cal="years" data-focus="years" aria-label="${escapeHtml(t('cal.year'))}">${options.join('')}</select>`;
}

/** The year picker of dates longer than a year. */
export function renderYears(from: number, to: number, shown: number): string {
  if (to - from >= YEAR_BUTTONS) {
    return renderYearSelect(from, to, shown);
  }
  const buttons = Array.from({ length: to - from + 1 }, (_, i) => {
    const year = from + i;
    return `<button type="button" class="btn btn-sm${year === shown ? ' btn-primary' : ''}" data-cal="year" data-value="${year}" data-focus="year-${year}" aria-pressed="${year === shown}">${year}</button>`;
  });
  return `<div class="flex flex-wrap gap-1" role="group" aria-label="${escapeHtml(t('cal.year'))}">${buttons.join('')}</div>`;
}
