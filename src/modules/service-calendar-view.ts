/**
 * The service calendar: which services run on which date, as months of day
 * cells coloured by the services that run, beside the list of services. The
 * Service Calendar window and the feed page each hold a view, whose state
 * (month, selected day, search) survives a redraw.
 *
 * `load` reads the feed, `html` draws it and `mount` wires the drawn root;
 * after that the view redraws its parts in place.
 * docs/architecture.md#service-calendar
 */

import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import {
  bindListSearch,
  mountLazyList,
  type LazyList,
} from 'gtfs-zone-web-common/ui/lazy-list';
import { renderScrollbox } from 'gtfs-zone-web-common/ui/scrollbox';
import {
  epochDay,
  type EpochDay,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { CONFIG } from '../config';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import {
  dayAfterKey,
  focusCell,
  monthEnd,
  monthStart,
  monthsBetween,
  renderKey,
  renderMonth,
  swatch,
  todayDay,
  watchWidth,
  yearFits,
  yearOf,
  YEAR_CLASS,
  type DayCell,
} from '../utils/calendar-grid';
import {
  comparisonOn,
  dateWords,
  dayTypeName,
  differenceWords,
  listWords,
  monthWords,
  NAME_CLASS,
  rangeWords,
} from '../utils/calendar-words';
import {
  hasYears,
  renderChangeSteps,
  renderMonthNav,
  renderYears,
  yearScreen,
} from '../utils/calendar-nav';
import { diffDot } from '../utils/diff-field';
import { referenceDisplayLabel } from '../utils/diff-mode';
import { servicesOnDay, type DateRange } from '../utils/service-day-types';
import { HolidayRegionPicker } from './holiday-region-picker';
import { openModal } from './navigation-actions';
import { calendarCell, changeMarks } from './service-calendar-cell';
import {
  loadCalendarModel,
  type CalendarModel,
} from './service-calendar-model';
import {
  listedServices,
  liveServices,
  renderServiceRow,
} from './service-calendar-services';

export interface ServiceCalendarViewDeps {
  feed: EditorFeed;
  onServiceClick(service_id: string): void;
  /** Open what the reference had of a removed service. */
  onRemovedServiceClick(service_id: string): void;
}

/** What is redrawn on its own; the list's rows are `mountLazyList`'s. */
const PARTS = {
  /** Month or year controls, and in diff mode the changed days. */
  controls: 'space-y-3',
  grid: 'space-y-3',
  key: '',
  /** What the list shows: all services, or a day and what is special of it. */
  heading: 'space-y-2 text-sm',
} as const;
type Part = keyof typeof PARTS;

/**
 * Rem a year has to share with the list beside it: the narrowest list, the
 * gap, and the padding and scrollbar around the months.
 */
const BESIDE_REM = 25.5;
/** Its columns; at 25% the list only grows where the year still fits. */
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_clamp(22rem,25%,30rem)] gap-5';

const MUTED = 'text-xs opacity-70';

export class ServiceCalendarView {
  private model: CalendarModel | null = null;
  private loads = 0;
  private loaded = 0;
  private generation = -1;
  private root: HTMLElement | null = null;
  private list: LazyList<string> | null = null;
  private readonly holidays: HolidayRegionPicker;

  /** A year with the list beside it is drawn, as there is room for both. */
  private wide = false;
  private month: EpochDay = monthStart(todayDay());
  /** The day whose services are listed; null lists all. */
  private day: EpochDay | null = null;
  /** The day last selected or moved to, which Tab lands on again. */
  private cursor: EpochDay | null = null;
  private needle = '';
  /** The list as it was before `html` drew it again, for `mount`. */
  private kept = { rows: 0, scrollTop: 0, height: 0 };

  constructor(
    private readonly deps: ServiceCalendarViewDeps,
    private readonly surface: 'window' | 'page'
  ) {
    this.holidays = new HolidayRegionPicker(deps.feed, () => this.redraw());
  }

  /** Read the feed and, in diff mode, the reference. Call before `html`. */
  async load(): Promise<void> {
    const { feed } = this.deps;
    if (this.generation !== feed.feedGeneration) {
      if (this.generation !== -1) {
        this.month = monthStart(todayDay());
        this.day = null;
        this.cursor = null;
        this.needle = '';
      }
      this.generation = feed.feedGeneration;
    }
    const at = ++this.loads;
    const model = await loadCalendarModel(feed);
    // A slower, older read must not replace a newer one.
    if (at < this.loaded) {
      return;
    }
    this.loaded = at;
    this.model = model;
  }

  /** The summary line: services, those active today, and the dates. */
  summary(): string {
    const { types } = this.need();
    const today = types.byDate.get(todayDay())?.services.length ?? 0;
    return [
      t('count.services', { count: liveServices(this.need()).length }),
      t('page.servicesActiveToday', { count: today }),
      ...(types.range ? [rangeWords(types.range)] : []),
    ].join(', ');
  }

  /** Nothing to draw: no service on either side. */
  get empty(): boolean {
    return listedServices(this.need(), null).length === 0;
  }

  // ===== Layout =====

  html(): string {
    const rows = this.root?.isConnected ? this.listRows() : null;
    const box = rows && this.listScroller(rows);
    this.kept = {
      rows: rows ? (this.list?.shown() ?? 0) : 0,
      scrollTop: box?.scrollTop ?? 0,
      height: box?.clientHeight ?? 0,
    };
    const part = (key: Part, classes = '', attrs = '') =>
      `<div class="${PARTS[key]} ${classes}" data-cal-part="${key}" ${attrs}>${this.renderPart(key)}</div>`;
    const label = escapeHtml(t('cal.search'));
    const search = `<input type="search" class="input input-sm w-64 max-w-full shrink-0" data-cal-search placeholder="${label}" aria-label="${label}" value="${escapeHtml(this.needle)}" />`;
    const table = `<table class="table table-sm table-pin-rows">
      <thead><tr><th>${escapeHtml(t('cal.colService'))}</th><th>${escapeHtml(t('timeline.trips'))}</th></tr></thead>
      <tbody data-cal-services></tbody>
    </table>`;
    const heading = part('heading', 'shrink-0', 'role="status"');
    const calendar = `${part('controls')}${part('grid')}${part('key')}`;
    const { wide } = this;

    if (this.surface === 'page') {
      const card = (body: string, classes = '') =>
        `<div class="@container/card card bg-base-100 shadow-lg min-w-0 ${classes}"><div class="card-body block space-y-4 p-4 max-sm:px-1 max-sm:py-2 @max-[20rem]/card:px-1">${body}</div></div>`;
      return `<div class="${wide ? `${COLUMNS} items-start` : 'space-y-4'}" data-diff-slot data-service-calendar>
        ${card(calendar)}
        ${card(
          `${heading}<div class="space-y-2" data-cal-list>${search}${renderScrollbox(table)}</div>`,
          wide ? 'sticky top-0' : ''
        )}
      </div>`;
    }
    if (!wide) {
      return `<div class="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-1">
        ${calendar}
        <section class="space-y-3 pt-2">${heading}<div class="space-y-2" data-cal-list>${search}${table}</div></section>
      </div>`;
    }
    return `<div class="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] ${COLUMNS}">
      <div class="flex min-h-0 flex-col gap-3">
        ${part('controls', 'shrink-0')}
        <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-1">${part('grid')}</div>
        ${part('key', 'shrink-0')}
      </div>
      <section class="flex min-h-0 flex-col gap-3">
        ${heading}
        <div class="flex min-h-0 flex-1 flex-col gap-2" data-cal-list>${search}<div class="scroll-rows">${table}</div></div>
      </section>
    </div>`;
  }

  /** Listen on `root`, which holds `html()`, and load the holidays. */
  mount(root: HTMLElement): void {
    this.root = root;
    root.addEventListener('click', (event) => this.onClick(event));
    root.addEventListener('change', (event) => this.onChange(event));
    root.addEventListener('keydown', (event) => this.onKeydown(event));
    this.mountList();
    watchWidth(root, (width) => this.fit(width));
    void this.holidays.load();
  }

  /** Draw the year beside the list, or a month over it, by the room. */
  private fit(width: number): void {
    const wide = yearFits(width, BESIDE_REM);
    if (wide === this.wide || !this.root) {
      return;
    }
    this.wide = wide;
    this.root.innerHTML = this.html();
    this.mountList();
    this.showMonth();
  }

  private mountList(): void {
    const { root, kept } = this;
    const rows = this.listRows();
    const search = root?.querySelector<HTMLInputElement>('[data-cal-search]');
    if (!rows || !search) {
      throw new Error('[ServiceCalendarView] mounted without its list');
    }
    this.list?.destroy();
    const box = this.listScroller(rows);
    // Until its rows are drawn, so what scrolls around the list stays put.
    if (box && this.surface === 'page' && kept.height > 0) {
      box.style.minHeight = `${kept.height}px`;
    }
    let restored = false;
    const ids = this.listed();
    this.list = mountLazyList<string>(rows, {
      name: 'services',
      items: ids,
      pageSize: CONFIG.MODAL_LIST_ROWS,
      renderPage: (slice) =>
        slice.map((id) => renderServiceRow(this.need(), id, this.day)).join(''),
      afterAppend: () => {
        if (box && !restored) {
          restored = true;
          box.style.minHeight = '';
          box.scrollTop = kept.scrollTop;
        }
      },
      match: (id, needle) => id.toLowerCase().includes(needle),
      noMatch: (filter) => t('page.noServiceMatch', { filter }),
      initialNeedle: this.needle,
      initialRows: kept.rows,
    });
    this.showEmpty(ids);
    bindListSearch(search, (value) => {
      this.needle = value;
      this.list?.setNeedle(value);
    });
  }

  private need(): CalendarModel {
    if (!this.model) {
      throw new Error('[ServiceCalendarView] drawn before load()');
    }
    return this.model;
  }

  private listed(): string[] {
    return listedServices(this.need(), this.day);
  }

  // ===== Redrawing =====

  private part(key: Part): HTMLElement | null {
    return (
      this.root?.querySelector<HTMLElement>(`[data-cal-part="${key}"]`) ?? null
    );
  }

  private renderPart(key: Part): string {
    switch (key) {
      case 'controls':
        return this.renderControls();
      case 'grid':
        return this.renderNothingHere() + this.renderGrid();
      case 'key':
        return this.renderKey();
      case 'heading':
        return this.renderHeading();
    }
  }

  /** Draw again in place, keeping the scroll, the search and the focus. */
  redraw(): void {
    if (!this.root?.isConnected || !this.model) {
      return;
    }
    this.draw(['controls', 'grid', 'key']);
    this.drawList({ keep: true });
  }

  private draw(parts: Part[]): void {
    const { root } = this;
    if (!root) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const held = root.contains(active);
    for (const key of parts) {
      const part = this.part(key);
      if (part) {
        part.innerHTML = this.renderPart(key);
      }
    }
    if (held && !root.contains(document.activeElement)) {
      this.focus(active?.dataset.focus ?? '');
      // The control may be gone or disabled now.
      if (!root.contains(document.activeElement)) {
        this.focus(`day-${this.tabStop()}`);
      }
    }
  }

  private drawList({ keep = false } = {}): void {
    this.draw(['heading']);
    const ids = this.listed();
    this.showEmpty(ids);
    this.list?.setItems(ids, { keep });
  }

  /** Without a service there is only the heading, which says why. */
  private showEmpty(ids: string[]): void {
    this.root
      ?.querySelector('[data-cal-list]')
      ?.classList.toggle('hidden', ids.length === 0);
  }

  private focus(key: string): void {
    this.root
      ?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)
      ?.focus({ preventScroll: true });
  }

  // ===== Scrolling =====

  private listRows(): HTMLElement | null {
    return this.root?.querySelector<HTMLElement>('[data-cal-services]') ?? null;
  }

  private scroller(el: Element): HTMLElement | null {
    for (let at = el.parentElement; at; at = at.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(at).overflowY)) {
        return at;
      }
    }
    return null;
  }

  /** What scrolls the rows alone; null where the calendar scrolls with them. */
  private listScroller(rows: HTMLElement): HTMLElement | null {
    const scroller = this.scroller(rows);
    return scroller?.contains(this.part('grid')) ? null : scroller;
  }

  /** In the year, bring the month on screen into view. */
  private showMonth(): void {
    const section = this.root?.querySelector(
      `[data-cal-month="${this.month}"]`
    );
    const scroller = section && this.scroller(section);
    if (!section || !scroller) {
      return;
    }
    const box = scroller.getBoundingClientRect();
    const { top, bottom } = section.getBoundingClientRect();
    if (top < box.top || bottom > box.bottom) {
      scroller.scrollTop += top - box.top;
    }
  }

  /**
   * The list from its first row. Under the calendar its heading comes up to
   * the middle, so that the day stays in sight over it.
   */
  private showList(): void {
    const rows = this.listRows();
    const heading = this.part('heading');
    if (!rows || !heading) {
      return;
    }
    this.listScroller(rows)?.scrollTo({ top: 0 });
    const scroller = this.wide ? null : this.scroller(heading);
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      const under =
        heading.getBoundingClientRect().top - (box.top + box.height / 2);
      if (under > 0) {
        scroller.scrollTop += under;
      }
    }
  }

  // ===== Events =====

  private onClick(event: MouseEvent): void {
    const target = event.target as Element;
    const cell = target.closest<HTMLElement>('[data-day]');
    if (cell) {
      this.toggleDay(Number(cell.dataset.day));
      return;
    }
    const button = target.closest<HTMLElement>('button[data-cal], a[data-cal]');
    if (!button || (button instanceof HTMLButtonElement && button.disabled)) {
      return;
    }
    if (button instanceof HTMLAnchorElement) {
      // A modified click opens the link's own tab.
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
    }
    const value = button.dataset.value ?? '';
    switch (button.dataset.cal) {
      case 'open':
        void openModal({ type: 'calendar' });
        return;
      case 'step':
        this.goTo(monthStart(this.month, Number(value)));
        return;
      case 'today':
        this.goTo(todayDay());
        return;
      case 'month':
        this.goTo(Number(value));
        return;
      case 'year':
        this.goToYear(Number(value));
        return;
      case 'date':
        this.selectDay(Number(value));
        this.showMonth();
        return;
      case 'all':
        this.selectDay(null);
        return;
      case 'service':
        this.deps.onServiceClick(value);
        return;
      case 'removed-service':
        this.deps.onRemovedServiceClick(value);
        return;
      default:
        throw new Error(
          `[ServiceCalendarView] no action ${button.dataset.cal}`
        );
    }
  }

  private onChange(event: Event): void {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLSelectElement && target.dataset.cal === 'years') {
      this.goToYear(Number(target.value));
    }
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === 'Escape' && this.day !== null) {
      // The first Escape clears the day, not the modal around it.
      event.preventDefault();
      event.stopPropagation();
      this.selectDay(null);
      return;
    }
    const { day } = (event.target as HTMLElement).dataset;
    const next = day === undefined ? null : dayAfterKey(event.key, Number(day));
    if (next !== null) {
      event.preventDefault();
      this.focusDay(next);
    }
  }

  /** Move the focus to `day`, turning to its month when it is not drawn. */
  private focusDay(day: EpochDay): void {
    const { first, last } = this.bounds();
    if (day < first || day > last) {
      return;
    }
    this.cursor = day;
    if (this.root && !focusCell(this.root, day)) {
      this.month = monthStart(day);
      this.draw(['controls', 'grid']);
      focusCell(this.root, day);
    }
  }

  private goTo(day: EpochDay): void {
    const { first, last } = this.bounds();
    this.month = monthStart(Math.max(first, Math.min(last, day)));
    this.selectDay(null);
    if (this.wide) {
      this.showMonth();
    }
  }

  private goToYear(year: number): void {
    const month = String(new Date(this.month * 86_400_000).getUTCMonth() + 1);
    this.goTo(epochDay(`${year}${month.padStart(2, '0')}01`));
  }

  /** List the services of a day, or without one all of them. */
  private selectDay(day: EpochDay | null): void {
    const listed = this.day;
    this.day = day;
    if (day !== null) {
      this.cursor = day;
      this.month = monthStart(day);
    }
    this.draw(['controls', 'grid']);
    if (day !== listed) {
      this.drawList();
    }
  }

  private toggleDay(day: EpochDay): void {
    this.selectDay(this.day === day ? null : day);
    this.focus(`day-${day}`);
    if (this.day !== null) {
      // The list draws its rows in a microtask, and is as long as it gets.
      requestAnimationFrame(() => this.showList());
    }
  }

  // ===== What is on screen =====

  /** First and last date the months can be turned to: the feed and today. */
  private bounds(): DateRange {
    const today = todayDay();
    const span = this.need().span ?? { first: today, last: today };
    return {
      first: monthStart(Math.min(span.first, today)),
      last: monthEnd(Math.max(span.last, today)),
    };
  }

  /** The dates drawn: a month, or the year; the whole feed if it is short. */
  private screen(): DateRange {
    return this.wide
      ? yearScreen(this.need().span, this.month)
      : { first: this.month, last: monthEnd(this.month) };
  }

  private screenWords(): string {
    return !this.wide
      ? monthWords(this.month)
      : hasYears(this.need().span)
        ? String(yearOf(this.screen().first))
        : rangeWords(this.screen());
  }

  // ===== The calendar =====

  private renderControls(): string {
    const open =
      this.surface === 'page'
        ? `<span class="flex-1"></span><button type="button" class="btn btn-xs btn-outline" data-cal="open" data-focus="open">${escapeHtml(t('cal.openCalendar'))}</button>`
        : '';
    return `<div class="flex flex-wrap items-center gap-2">${this.renderNav()}${open}</div>${this.renderDiffBar()}`;
  }

  private renderNav(): string {
    const { span } = this.need();
    if (!this.wide) {
      const bounds = this.bounds();
      return renderMonthNav(
        this.month,
        bounds,
        monthsBetween(bounds.first, bounds.last).length > 12
          ? 'years'
          : undefined
      );
    }
    return span && hasYears(span)
      ? renderYears(
          yearOf(span.first),
          yearOf(span.last),
          yearOf(this.screen().first)
        )
      : `<span class="font-semibold">${escapeHtml(this.screenWords())}</span>`;
  }

  /** The day Tab lands on: the last one, today, or the first on screen. */
  private tabStop(): EpochDay {
    const { first, last } = this.screen();
    return (
      [this.day, this.cursor, todayDay()].find(
        (day) => day !== null && first <= day && day <= last
      ) ?? first
    );
  }

  private renderGrid(): string {
    const options = {
      today: todayDay(),
      tabStop: this.tabStop(),
      cell: (day: EpochDay) => this.cell(day),
    };
    if (!this.wide) {
      return `<div data-cal-grid>${renderMonth(this.month, options)}</div>`;
    }
    const { first, last } = this.screen();
    return `<div class="${YEAR_CLASS}" data-cal-grid>${monthsBetween(
      first,
      last
    )
      .map(
        (month) => `<section data-cal-month="${month}" class="space-y-1">
        <h4 class="text-base font-semibold"><span class="${NAME_CLASS}">${escapeHtml(monthWords(month))}</span></h4>
        ${renderMonth(month, options)}
      </section>`
      )
      .join('')}</div>`;
  }

  private cell(day: EpochDay): DayCell {
    return calendarCell(this.need(), day, {
      holidays: this.holidays.on(day),
      selected: day === this.day,
    });
  }

  private renderKey(): string {
    const { types, colors, colorsShared, diff } = this.need();
    const regular = types.types.find((type) => type.regular);
    const special = types.types.some((type) => !type.regular);
    return renderKey([
      ...(regular
        ? [
            {
              mark: swatch('pattern', colors.get(regular.id)),
              text: t(colorsShared ? 'cal.key.weekdays' : 'cal.key.color'),
            },
          ]
        : []),
      ...(special
        ? [{ mark: swatch('special'), text: t('cal.key.special') }]
        : []),
      { mark: swatch('none'), text: t('cal.key.none') },
      ...(diff
        ? [
            {
              mark: `<span class="flex h-5 w-6.5 shrink-0 items-center justify-center gap-1">${diffDot('added', false)}${diffDot('removed', false)}</span>`,
              text: t('cal.key.diff'),
            },
          ]
        : []),
    ]);
  }

  /** Says so when no service runs on the dates shown, and where some does. */
  private renderNothingHere(): string {
    const { range } = this.need().types;
    const { first, last } = this.screen();
    if (!range) {
      return `<p class="alert text-sm" role="status">${escapeHtml(t('cal.noDates'))}</p>`;
    }
    if (range.first <= last && first <= range.last) {
      return '';
    }
    const nearest = monthStart(last < range.first ? range.first : range.last);
    return `<div class="alert flex flex-wrap text-sm" role="status">
      <span class="min-w-0 flex-1">${escapeHtml(t('cal.nothingHere', { period: this.screenWords(), range: rangeWords(range) }))}</span>
      <button type="button" class="btn btn-sm" data-cal="month" data-value="${nearest}" data-focus="nearest">${escapeHtml(t('cal.goTo', { period: monthWords(nearest) }))}</button>
    </div>`;
  }

  /** In diff mode: how many days changed, and steps from one to the next. */
  private renderDiffBar(): string {
    const { diff } = this.need();
    if (!diff) {
      return '';
    }
    const name = referenceDisplayLabel(this.deps.feed.referenceLabel);
    const days = [...diff.days.keys()];
    const { first, last } = this.screen();
    const here = days.filter((day) => first <= day && day <= last).length;
    const text =
      days.length === 0
        ? t('cal.diff.noDays', { name })
        : [
            t('cal.diff.days', {
              name,
              count: days.length,
              range: rangeWords({
                first: days[0],
                last: days[days.length - 1],
              }),
            }),
            here === days.length
              ? ''
              : t('cal.diff.daysHere', {
                  count: here,
                  period: this.screenWords(),
                }),
          ]
            .filter(Boolean)
            .join(' ');
    return `<div class="flex flex-wrap items-center gap-2 rounded border border-warning/60 bg-warning/10 px-3 py-2 text-sm" data-cal-diff>
      <span class="flex-1 basis-60">${escapeHtml(text)}</span>
      ${renderChangeSteps(days, first, this.day)}
    </div>`;
  }

  // ===== Over the list =====

  private renderHeading(): string {
    const { day } = this;
    const title = (text: string) =>
      `<h3 class="text-base font-semibold">${escapeHtml(text)}</h3>`;
    if (day === null) {
      const count = formatNumber(liveServices(this.need()).length);
      return `${title(t('cal.services', { count }))}<p class="${MUTED}">${escapeHtml(t('cal.selectDay'))}</p>`;
    }
    const count = this.need().types.byDate.get(day)?.services.length ?? 0;
    return `<div class="flex flex-wrap items-center justify-between gap-2">
        ${title(t('cal.servicesOn', { date: dateWords(day), count: formatNumber(count) }))}
        <button type="button" class="btn btn-sm" data-cal="all" data-focus="all">${escapeHtml(t('cal.showAll'))}</button>
      </div>
      ${this.daySentences(day)
        .map((text) => `<p>${escapeHtml(text)}</p>`)
        .join('')}`;
  }

  /** What the list of a day's services does not say by itself. */
  private daySentences(day: EpochDay): string[] {
    const { live, types, diff } = this.need();
    const type = types.byDate.get(day);
    const change = diff?.days.get(day);
    const holidays = this.holidayNames(day);
    const comparison = type && comparisonOn(type, day);
    const withoutTrips = servicesOnDay(live, day).filter(
      (id) => (live.trips.get(id) ?? 0) === 0
    ).length;
    return [
      ...(holidays === ''
        ? []
        : [t('cal.holiday.isHoliday', { name: holidays })]),
      ...(type ? [] : [this.noServiceText(day)]),
      ...(comparison?.usual
        ? [
            `${t('cal.comparedWith', { name: dayTypeName(comparison.usual.name) })}: ${differenceWords(comparison, 'long').join(' ')}.`,
          ]
        : []),
      ...(withoutTrips > 0
        ? [t('cal.alsoCovered', { count: withoutTrips })]
        : []),
      ...(change
        ? [
            `${t('cal.comparedWith', { name: referenceDisplayLabel(this.deps.feed.referenceLabel) })}: ${changeMarks(
              change
            )
              .map(({ text }) => text)
              .join(', ')}.`,
          ]
        : []),
    ];
  }

  /** That nothing runs, and what usually would. */
  private noServiceText(day: EpochDay): string {
    const { range, noService } = this.need().types;
    if (range && (day < range.first || day > range.last)) {
      return t('cal.dayOutsideFeed', { range: rangeWords(range) });
    }
    const usual = noService.find(({ date }) => date === day)?.usual;
    return usual
      ? t('cal.usuallyRuns', {
          name: dayTypeName(usual.name),
          services: t('count.services', { count: usual.services.length }),
        })
      : t('cal.dayNoService');
  }

  private holidayNames(day: EpochDay): string {
    return listWords([
      ...new Set(
        this.holidays
          .on(day)
          .map(({ name, substituteFor }) =>
            substituteFor === null
              ? name
              : t('cal.holiday.for', { name, date: dateWords(substituteFor) })
          )
      ),
    ]);
  }
}
