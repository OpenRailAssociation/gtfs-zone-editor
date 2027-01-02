/**
 * A month of day cells, with the marks and swatches that go in and under it.
 * What a day says is the caller's: a cell is a button with `data-day`, so the
 * caller listens by delegation, and `gridStep` reads the arrow keys.
 *
 * The grid is the container the cells' text answers to (`bySize`), since the
 * same month is drawn in a modal, a sidebar of any width and on a phone.
 */

import { CONFIG } from '../config';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { weekdayName } from 'gtfs-zone-web-common/i18n/fmt';
import {
  epochDay,
  weekdayOf,
  type EpochDay,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { gtfsDateOfDay, todayGtfsDate } from './gtfs-date';
import { diffDot } from './diff-field';
import { monthWords } from './calendar-words';

export function todayDay(): EpochDay {
  return epochDay(todayGtfsDate());
}

/** The first day of the month `months` after the one holding `day`. */
export function monthStart(day: EpochDay, months = 0): EpochDay {
  const date = gtfsDateOfDay(day);
  const at = Number(date.slice(0, 4)) * 12 + Number(date.slice(4, 6)) - 1;
  const month = at + months;
  const year = String(Math.floor(month / 12)).padStart(4, '0');
  return epochDay(`${year}${String((month % 12) + 1).padStart(2, '0')}01`);
}

export function monthEnd(day: EpochDay): EpochDay {
  return monthStart(day, 1) - 1;
}

export function yearOf(day: EpochDay): number {
  return Number(gtfsDateOfDay(day).slice(0, 4));
}

/** Months from the one holding `first` to the one holding `last`. */
export function monthsBetween(first: EpochDay, last: EpochDay): EpochDay[] {
  const out: EpochDay[] = [];
  for (let month = monthStart(first); month <= last;) {
    out.push(month);
    month = monthStart(month, 1);
  }
  return out;
}

function weekStart(day: EpochDay): EpochDay {
  return day - ((weekdayOf(day) + 1 - CONFIG.WEEK_START + 7) % 7);
}

/**
 * What fills a day. Of a feed: a pattern's colour, a one-off, nothing, or no
 * feed. Of one service: it runs, an exception adds or removes the day, or the
 * day is before its start or after its end.
 */
export type CellTone =
  | 'pattern'
  | 'special'
  | 'none'
  | 'outside'
  | 'runs'
  | 'added'
  | 'removed'
  | 'beyond';

const TONE_CLASS: Record<CellTone, string> = {
  pattern:
    'border-t-4 border-[color-mix(in_oklab,var(--k)_55%,var(--color-base-100))] border-t-[color:var(--k)] bg-[color-mix(in_oklab,var(--k)_26%,var(--color-base-100))]',
  special:
    'border-dashed border-base-content/65 bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--color-base-content)_9%,transparent)_0_3px,transparent_3px_9px)]',
  none: 'border-base-content/15 bg-base-200/50',
  outside: 'border-base-content/10',
  runs: 'border-[color-mix(in_oklab,var(--color-primary)_45%,var(--color-base-100))] bg-[color-mix(in_oklab,var(--color-primary)_20%,var(--color-base-100))]',
  added:
    'border-2 border-success bg-[color-mix(in_oklab,var(--color-success)_22%,var(--color-base-100))]',
  removed:
    'border-2 border-dashed border-error bg-[color-mix(in_oklab,var(--color-error)_14%,var(--color-base-100))]',
  beyond:
    'border-base-content/15 bg-[repeating-linear-gradient(90deg,color-mix(in_oklab,var(--color-base-content)_7%,transparent)_0_1px,transparent_1px_6px)]',
};

export interface DayCell {
  tone: CellTone;
  /** CSS colour of a `pattern` tone. */
  color?: string;
  /** Under the day number. Trusted HTML. */
  body: string;
  /** The whole cell in words, after its date. Plain text. */
  label: string;
  /** What a click does, after `label` in the tooltip only. Plain text. */
  hint?: string;
  selected?: boolean;
  /** Of a day that is a switch: on or off. Left out, `selected` is said. */
  pressed?: boolean;
}

export interface MonthOptions {
  /**
   * Draws a weekday's name over its column, 0 for Sunday, as trusted HTML.
   * Without it the names are plain and hidden from screen readers, since
   * every cell says its own.
   */
  weekday?(weekday: number, name: string): string;
  today: EpochDay;
  /** The one day Tab lands on; the arrow keys reach the others. */
  tabStop: EpochDay | null;
  cell(day: EpochDay): DayCell;
}

const CELL_CLASS =
  'flex min-w-0 cursor-pointer flex-col items-stretch justify-start gap-px rounded border text-left break-words hyphens-auto @min-[760px]/month:hyphens-manual focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary';
// In the narrowest panel a word that does not fit is cut, not broken in two.
const NARROW_CLASS =
  '@max-[300px]/month:px-0 @max-[300px]/month:text-[9px] @max-[300px]/month:tracking-tighter @max-[300px]/month:wrap-normal @max-[300px]/month:hyphens-none @max-[300px]/month:[&_span]:overflow-hidden @max-[300px]/month:[&_span]:text-ellipsis';
/** Hides what the narrowest panel has no room for; a cell's label still says it. */
export const HIDE_NARROW = '@max-[300px]/month:hidden';
const SIZE_CLASS =
  'min-h-14 px-px py-0.5 text-[10px] leading-3 tracking-tight @min-[440px]/month:min-h-16 @min-[440px]/month:p-1 @min-[440px]/month:tracking-normal @min-[440px]/month:text-[11px] @min-[440px]/month:leading-3.5 @min-[760px]/month:min-h-20 @min-[760px]/month:p-1.5 @min-[760px]/month:text-xs @min-[760px]/month:leading-4';

/** Narrowest month of a year, for its columns and for `yearFits`. */
const MONTH_REM = 24;
const GAP_REM = 1.25;
export const YEAR_CLASS =
  'grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-5';

/**
 * Whether `width` pixels hold two months side by side, next to `beside` rem
 * of something else. A calendar with less room shows one month at a time, so
 * what is under it stays near.
 */
export function yearFits(width: number, beside = 0): boolean {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return width >= (2 * MONTH_REM + GAP_REM + beside) * rem;
}

/** Run `onResize` with the width of `root` now, and when it changes. */
export function watchWidth(
  root: HTMLElement,
  onResize: (width: number) => void
): void {
  let last = -1;
  const read = () => {
    const width = root.isConnected ? root.clientWidth : 0;
    if (width > 0 && width !== last) {
      last = width;
      onResize(width);
    }
  };
  read();
  new ResizeObserver(read).observe(root);
}

function renderCell(day: EpochDay, options: MonthOptions): string {
  const { today, tabStop, cell } = options;
  const { tone, color, body, label, hint, selected, pressed } = cell(day);
  const isToday = day === today;
  const classes = [
    CELL_CLASS,
    SIZE_CLASS,
    NARROW_CLASS,
    TONE_CLASS[tone],
    selected ? 'z-1 ring-3 ring-primary' : '',
  ].filter(Boolean);
  const number = Number(gtfsDateOfDay(day).slice(6));
  return `<button type="button" data-day="${day}" data-focus="day-${day}" tabindex="${day === tabStop ? 0 : -1}" class="${classes.join(' ')}"${
    color ? ` style="--k:${color}"` : ''
  } aria-pressed="${pressed ?? selected === true}"${isToday ? ' aria-current="date"' : ''} aria-label="${escapeHtml(label)}" title="${escapeHtml(hint ? `${label}. ${hint}` : label)}"><span class="${
    isToday
      ? 'w-fit rounded-full bg-primary px-1.5 text-primary-content'
      : 'opacity-80'
  } text-[11px] font-medium leading-4 tabular-nums">${number}</span>${body}</button>`;
}

/** The month starting on `month`, in whole weeks, with its weekday names. */
export function renderMonth(month: EpochDay, options: MonthOptions): string {
  const names = Array.from({ length: 7 }, (_, i) => {
    const weekday = (CONFIG.WEEK_START + i) % 7;
    const name = weekdayName(weekday);
    return options.weekday
      ? options.weekday(weekday, name)
      : `<span class="text-center text-[11px] leading-4 font-medium opacity-70">${escapeHtml(name)}</span>`;
  }).join('');
  const last = monthEnd(month);
  let weeks = '';
  for (let start = weekStart(month); start <= last; start += 7) {
    for (let day = start; day < start + 7; day++) {
      weeks +=
        day < month || day > last ? '<span></span>' : renderCell(day, options);
    }
  }
  return `<div class="@container/month" role="group" aria-label="${escapeHtml(monthWords(month))}">
    <div class="grid grid-cols-[repeat(7,minmax(0,1fr))] gap-0.5 mb-1"${options.weekday ? '' : ' aria-hidden="true"'}>${names}</div>
    <div class="grid grid-cols-[repeat(7,minmax(0,1fr))] gap-0.5">${weeks}</div>
  </div>`;
}

/**
 * `long` in a month of at least that width, else `short`. Both trusted HTML.
 * A sidebar is `medium`, a phone neither, and only the narrowest panel is less
 * than `narrow`.
 */
export function bySize(
  long: string,
  short: string,
  from: 'narrow' | 'medium' | 'wide' = 'wide'
): string {
  if (long === short) {
    return long;
  }
  const [longClass, shortClass] = {
    wide: ['hidden @min-[760px]/month:block', '@min-[760px]/month:hidden'],
    medium: ['hidden @min-[440px]/month:block', '@min-[440px]/month:hidden'],
    narrow: [HIDE_NARROW, 'hidden @max-[300px]/month:inline'],
  }[from];
  return `<span class="${longClass}">${long}</span><span class="${shortClass}">${short}</span>`;
}

/** Days an arrow, Home or End key moves from `day`; null for other keys. */
export function gridStep(key: string, day: EpochDay): number | null {
  switch (key) {
    case 'ArrowLeft':
      return -1;
    case 'ArrowRight':
      return 1;
    case 'ArrowUp':
      return -7;
    case 'ArrowDown':
      return 7;
    case 'Home':
      return weekStart(day) - day;
    case 'End':
      return weekStart(day) + 6 - day;
    default:
      return null;
  }
}

/**
 * The day a key moves to: `gridStep`, or the same date a month away with Page
 * Up and Page Down. Null for other keys.
 */
export function dayAfterKey(key: string, day: EpochDay): EpochDay | null {
  if (key === 'PageUp' || key === 'PageDown') {
    const month = monthStart(day, key === 'PageUp' ? -1 : 1);
    return Math.min(month + (day - monthStart(day)), monthEnd(month));
  }
  const step = gridStep(key, day);
  return step === null ? null : day + step;
}

/** Focus `day` under `root` and let Tab land on it; false if it is not drawn. */
export function focusCell(root: HTMLElement, day: EpochDay): boolean {
  const cell = root.querySelector<HTMLElement>(`[data-day="${day}"]`);
  if (!cell) {
    return false;
  }
  root
    .querySelector('[data-day][tabindex="0"]')
    ?.setAttribute('tabindex', '-1');
  cell.setAttribute('tabindex', '0');
  cell.focus();
  return true;
}

/** The look of a cell without its text, for lists and keys. */
export function swatch(tone: CellTone, color?: string): string {
  return `<span class="mt-0.5 inline-block h-5 w-6.5 shrink-0 rounded border ${TONE_CLASS[tone]}"${
    color ? ` style="--k:${color}"` : ''
  } aria-hidden="true"></span>`;
}

/**
 * A difference from the reference: the diff's dot and colour, with words,
 * which are trusted HTML.
 */
export function diffMark(state: 'added' | 'removed', words: string): string {
  const colors =
    state === 'added'
      ? 'bg-[color-mix(in_oklab,var(--color-success)_20%,var(--color-base-100))] ring-success/60'
      : 'bg-[color-mix(in_oklab,var(--color-error)_15%,var(--color-base-100))] ring-error/60';
  return `<span class="mt-0.5 flex flex-col gap-0.5 rounded-xs @min-[440px]/month:flex-row @min-[440px]/month:items-baseline @min-[440px]/month:gap-1 px-0.5 font-medium ring-1 ${colors}">${diffDot(state, false)}<span class="min-w-0">${words}</span></span>`;
}

/** What the cells' looks mean. `mark` is trusted HTML, `text` plain. */
export function renderKey(items: { mark: string; text: string }[]): string {
  return `<ul class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-5 gap-y-2 text-xs">${items
    .map(
      ({ mark, text }) =>
        `<li class="flex items-start gap-2">${mark}<span>${escapeHtml(text)}</span></li>`
    )
    .join('')}</ul>`;
}
