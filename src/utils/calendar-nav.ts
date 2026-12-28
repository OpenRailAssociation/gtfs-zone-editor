/**
 * The month and year controls over a month grid. Every control carries
 * `data-cal` (`step`, `today`, `year`, `years`) and `data-value`, for the
 * calendar around it to handle by delegation.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EpochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import { t } from '../i18n/messages';
import { monthEnd, monthStart, todayDay, yearOf } from './calendar-grid';
import { monthWords, NAME_CLASS } from './calendar-words';

/** Years offered as buttons; more become a select. */
const YEAR_BUTTONS = 8;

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
