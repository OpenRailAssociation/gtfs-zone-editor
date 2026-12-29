/**
 * The service calendar: which services run on which date, as months of day
 * cells coloured by day type. The Service Calendar modal shows it as Month and
 * Year, the feed page as one month in the sidebar. Each surface holds its own
 * view, whose state (month, open day, highlight, filter) survives a redraw.
 *
 * `load` reads the feed, `html` draws it and `mount` wires the drawn root;
 * after that the view redraws itself in place.
 * docs/architecture.md#service-calendar
 */

import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { renderCloseIcon } from 'gtfs-zone-web-common/ui/modal-utils';
import {
  epochDay,
  type EpochDay,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { CONFIG } from '../config';
import type { EditorFeed } from '../feed/editor-feed';
import { t, tHtml } from '../i18n/messages';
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
  yearOf,
  type DayCell,
} from '../utils/calendar-grid';
import {
  comparisonOn,
  dateWords,
  datesWords,
  dayTypeDates,
  dayTypeName,
  differenceSentence,
  listWords,
  monthWords,
  NAME_CLASS,
  rangeWords,
} from '../utils/calendar-words';
import {
  hasYears,
  rememberOpen,
  renderChangeSteps,
  renderMonthNav,
  renderYears,
  yearScreen,
} from '../utils/calendar-nav';
import { diffDot } from '../utils/diff-field';
import { referenceDisplayLabel } from '../utils/diff-mode';
import {
  servicesOnDay,
  type DateRange,
  type DayType,
} from '../utils/service-day-types';
import {
  groupBySameDays,
  serviceDays,
  type DayChange,
} from '../utils/service-day-changes';
import { HolidayRegionPicker } from './holiday-region-picker';
import { calendarCell } from './service-calendar-cell';
import {
  loadCalendarModel,
  type CalendarModel,
} from './service-calendar-model';
import {
  LINK,
  LIST,
  SECTION_TITLE,
  ServiceLists,
} from './service-calendar-services';

/** `page` is the feed page: one month, and the services always listed. */
export type CalendarTab = 'month' | 'year' | 'page';

export interface ServiceCalendarViewDeps {
  feed: EditorFeed;
  onServiceClick(service_id: string): void;
  /** Open what the reference had of a removed service. */
  onRemovedServiceClick(service_id: string): void;
  /** Show another tab; on the feed page that opens the modal on it. */
  onTab(tab: 'month' | 'year', month: EpochDay): void;
}

type Highlight = { by: 'type' | 'service'; id: string };

/** Dates of a type listed before they are left to its highlight. */
const LISTED_DATES = 12;
/** From this width the year's day detail has a column of its own. */
const SIDE_COLUMN = '(min-width: 1024px)';

const MUTED = 'text-xs opacity-70';

export class ServiceCalendarView {
  private model: CalendarModel | null = null;
  private loads = 0;
  private loaded = 0;
  private generation = -1;
  private root: HTMLElement | null = null;
  private readonly holidays: HolidayRegionPicker;

  private month: EpochDay;
  private day: EpochDay | null = null;
  private highlight: Highlight | null = null;
  private filter = '';
  private shown: number = CONFIG.CALENDAR_SERVICE_GROUPS;
  /** `<details>` the user opened, by their `data-open` key. */
  private readonly open = new Set<string>();

  constructor(
    private readonly deps: ServiceCalendarViewDeps,
    private tab: CalendarTab,
    month?: EpochDay
  ) {
    this.month = monthStart(month ?? todayDay());
    this.holidays = new HolidayRegionPicker(deps.feed, () => this.redraw());
  }

  get shownMonth(): EpochDay {
    return this.month;
  }

  /** Read the feed and, in diff mode, the reference. Call before `html`. */
  async load(): Promise<void> {
    const { feed } = this.deps;
    if (this.generation !== feed.feedGeneration) {
      if (this.generation !== -1) {
        this.month = monthStart(todayDay());
        this.day = null;
        this.highlight = null;
        this.filter = '';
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
    const { highlight } = this;
    if (
      highlight &&
      !(highlight.by === 'type'
        ? model.byId.has(highlight.id)
        : model.live.services.has(highlight.id))
    ) {
      this.highlight = null;
    }
  }

  /** The summary line: services, those running today, and the dates. */
  summary(): string {
    const { live, types } = this.need();
    const today = types.byDate.get(todayDay())?.services.length ?? 0;
    return [
      t('count.services', { count: live.services.size }),
      t('page.servicesActiveToday', { count: today }),
      ...(types.range ? [rangeWords(types.range)] : []),
    ].join(', ');
  }

  /** Nothing to draw: no service on either side. */
  get empty(): boolean {
    const { live, types, diff } = this.need();
    return (
      live.services.size === 0 &&
      types.neverRun.length === 0 &&
      (diff?.services.size ?? 0) === 0
    );
  }

  html(): string {
    switch (this.tab) {
      case 'month':
        return this.renderMonthTab();
      case 'year':
        return this.renderYearTab();
      case 'page':
        return this.renderPage();
    }
  }

  setTab(tab: 'month' | 'year'): void {
    if (tab !== this.tab) {
      this.tab = tab;
      this.redraw({ top: true });
    }
  }

  /** Listen on `root`, which holds `html()`, and load the holidays. */
  mount(root: HTMLElement): void {
    this.root = root;
    root.addEventListener('click', (event) => this.onClick(event));
    root.addEventListener('change', (event) => this.onChange(event));
    root.addEventListener('input', (event) => this.onInput(event));
    root.addEventListener('keydown', (event) => this.onKeydown(event));
    rememberOpen(root, this.open, (key) => {
      // The full list is only drawn while it is open.
      if (key === 'services') {
        this.redraw();
      }
    });
    this.holidays.bind(root);
    void this.holidays.load();
    if (this.tab === 'year') {
      this.showMonth();
    }
  }

  private need(): CalendarModel {
    if (!this.model) {
      throw new Error('[ServiceCalendarView] drawn before load()');
    }
    return this.model;
  }

  // ===== Redrawing =====

  /** Draw again in place, keeping focus and scroll; `top` starts over. */
  redraw({ top = false } = {}): void {
    const { root } = this;
    if (!root?.isConnected || !this.model) {
      return;
    }
    const scrolls = [
      ...root.querySelectorAll<HTMLElement>('[data-cal-scroll]'),
    ].map((el) => [el.dataset.calScroll, el.scrollTop] as const);
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focus : undefined;
    const caret =
      active instanceof HTMLInputElement ? active.selectionStart : null;
    root.innerHTML = this.html();
    if (top) {
      if (this.tab === 'year') {
        this.showMonth();
      }
    } else {
      for (const [key, scrollTop] of scrolls) {
        root
          .querySelector(`[data-cal-scroll="${key}"]`)
          ?.scrollTo({ top: scrollTop });
      }
    }
    if (focus !== undefined) {
      this.focus(focus);
      const input = document.activeElement;
      if (caret !== null && input instanceof HTMLInputElement) {
        input.setSelectionRange(caret, caret);
      }
    }
  }

  private focus(key: string): boolean {
    const target = this.root?.querySelector<HTMLElement>(
      `[data-focus="${CSS.escape(key)}"]`
    );
    target?.focus({ preventScroll: true });
    return target !== undefined && target !== null;
  }

  /** The element that scrolls `el`; which one depends on the width. */
  private scroller(el: Element): Element | null {
    for (let at = el.parentElement; at; at = at.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(at).overflowY)) {
        return at;
      }
    }
    return null;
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
    if (
      top < box.top ||
      (top > box.top + box.height / 2 && bottom > box.bottom)
    ) {
      scroller.scrollTop += top - box.top;
    }
  }

  /** Scroll the open day's detail into view, without losing its cell. */
  private showDetail(): void {
    const detail = this.root?.querySelector('[data-cal-detail]');
    const cell = this.root?.querySelector(`[data-day="${this.day}"]`);
    const scroller = detail && this.scroller(detail);
    if (!detail || !cell || !scroller) {
      return;
    }
    if (!detail.closest('[data-cal-inline]')) {
      scroller.scrollTop = 0;
      return;
    }
    const box = scroller.getBoundingClientRect();
    const wanted = Math.min(
      detail.getBoundingClientRect().bottom - box.bottom + 12,
      cell.getBoundingClientRect().top - box.top - 60
    );
    if (wanted > 0) {
      scroller.scrollTop += wanted;
    }
  }

  /** Back up to the grid after a highlight picked in the lists below it. */
  private showGrid(): void {
    const grid = this.root?.querySelector('[data-cal-grid]');
    const scroller = grid && this.scroller(grid);
    if (grid && scroller && this.tab !== 'year') {
      // The highlight's bar sticks to the top, over what scrolls there.
      const bar = this.root?.querySelector('[data-cal-highlight]');
      const above =
        grid.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        (bar ? bar.getBoundingClientRect().height + 16 : 0);
      if (above < 0) {
        scroller.scrollTop += above;
      }
    }
  }

  // ===== Events =====

  private onClick(event: MouseEvent): void {
    const target = event.target as Element;
    const cell = target.closest<HTMLElement>('[data-day], [data-other-day]');
    if (cell) {
      this.selectDay(Number(cell.dataset.day ?? cell.dataset.otherDay));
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
      case 'tab':
        if (this.tab === 'page') {
          // The whole year goes on from the month shown; the calendar opens
          // on today, as it does from the navbar.
          this.deps.onTab(
            value as 'month' | 'year',
            value === 'month' ? monthStart(todayDay()) : this.month
          );
        } else {
          this.deps.onTab(value as 'month' | 'year', this.month);
          this.focus(`tab-${value}`);
        }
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
        this.selectDay(Number(value), true);
        return;
      case 'close-day': {
        const { day } = this;
        this.day = null;
        this.redraw();
        this.focus(`day-${day}`);
        return;
      }
      case 'type':
      case 'service-days':
        this.toggleHighlight(
          button.dataset.cal === 'type' ? 'type' : 'service',
          value
        );
        return;
      case 'clear':
        this.highlight = null;
        this.redraw();
        return;
      case 'service':
        this.deps.onServiceClick(value);
        return;
      case 'removed-service':
        this.deps.onRemovedServiceClick(value);
        return;
      case 'more':
        this.shown += CONFIG.CALENDAR_SERVICE_GROUPS;
        this.redraw();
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

  private onInput(event: Event): void {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement && target.dataset.cal === 'filter') {
      this.filter = target.value;
      this.shown = CONFIG.CALENDAR_SERVICE_GROUPS;
      const list = this.root?.querySelector('[data-cal-services]');
      if (list) {
        list.innerHTML = this.renderServiceRows();
      }
    }
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === 'Escape' && this.day !== null) {
      // The first Escape closes the day, not the modal around it.
      event.preventDefault();
      event.stopPropagation();
      const { day } = this;
      this.day = null;
      this.redraw();
      this.focus(`day-${day}`);
      return;
    }
    const target = event.target as HTMLElement;
    if (target.matches('[role="tab"]')) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const tab = this.tab === 'month' ? 'year' : 'month';
        this.deps.onTab(tab, this.month);
        this.focus(`tab-${tab}`);
      }
      return;
    }
    if (target.dataset.day === undefined) {
      return;
    }
    const day = Number(target.dataset.day);
    const next = dayAfterKey(event.key, day);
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
    if (this.root && !focusCell(this.root, day)) {
      this.month = monthStart(day);
      this.redraw();
      focusCell(this.root, day);
    }
  }

  private goTo(day: EpochDay): void {
    const { first, last } = this.bounds();
    this.month = monthStart(Math.max(first, Math.min(last, day)));
    this.day = null;
    this.redraw();
    if (this.tab === 'year') {
      this.showMonth();
    }
  }

  private goToYear(year: number): void {
    const month = String(new Date(this.month * 86_400_000).getUTCMonth() + 1);
    this.goTo(epochDay(`${year}${month.padStart(2, '0')}01`));
  }

  /** Open a day, or close it when it is open and not `keep`. */
  private selectDay(day: EpochDay, keep = false): void {
    this.day = this.day === day && !keep ? null : day;
    this.month = monthStart(day);
    this.redraw();
    this.focus(`day-${day}`);
    this.showDetail();
  }

  private toggleHighlight(by: Highlight['by'], id: string): void {
    const same = this.highlight?.by === by && this.highlight.id === id;
    this.highlight = same ? null : { by, id };
    this.redraw();
    this.showGrid();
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
    if (this.tab !== 'year') {
      return { first: this.month, last: monthEnd(this.month) };
    }
    return yearScreen(this.need().span, this.month);
  }

  private hasYears(): boolean {
    return hasYears(this.need().span);
  }

  private screenWords(): string {
    return this.tab !== 'year'
      ? monthWords(this.month)
      : this.hasYears()
        ? String(yearOf(this.screen().first))
        : rangeWords(this.screen());
  }

  private onScreen(day: EpochDay): boolean {
    const { first, last } = this.screen();
    return first <= day && day <= last;
  }

  /** The dates the highlight stands for. */
  private highlighted(): readonly EpochDay[] | null {
    const { live, byId } = this.need();
    if (!this.highlight) {
      return null;
    }
    const { by, id } = this.highlight;
    return by === 'type'
      ? (byId.get(id)?.dates ?? [])
      : serviceDays(live.services.get(id)!);
  }

  private detailInline(): boolean {
    return this.tab !== 'year' || !window.matchMedia(SIDE_COLUMN).matches;
  }

  // ===== Tabs =====

  private renderMonthTab(): string {
    return `
      ${this.renderHeader(this.renderMonthNav())}
      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-1" data-cal-scroll="month" role="tabpanel" aria-label="${escapeHtml(t('cal.month'))}">
        ${this.renderHighlight()}
        ${this.renderDiffBar()}
        ${this.renderNothingHere()}
        ${this.renderMonthGrid()}
        ${this.renderHint()}
        ${this.renderHolidays()}
        ${this.renderTypes()}
        ${this.renderWholeYear()}
        ${this.lists().renderChanged()}
        ${this.renderAllServices(true)}
        ${this.renderOtherServices()}
      </div>`;
  }

  private renderYearTab(): string {
    const inline = this.detailInline();
    const lead = this.hasYears()
      ? this.renderYears()
      : `<span class="font-semibold">${escapeHtml(this.need().span ? rangeWords(this.need().span!) : monthWords(this.month))}</span>`;
    const side = `
      ${inline ? '' : this.day === null ? '' : this.renderDetail(this.day)}
      ${this.renderHint()}
      ${this.renderHolidays()}
      ${this.renderTypes()}
      ${this.lists().renderChanged()}
      ${this.renderAllServices(true)}
      ${this.renderOtherServices()}`;
    // Beside a year taller than the window the bars stay put.
    const bars = `${this.renderHighlight()}${this.renderDiffBar()}`;
    return `
      ${this.renderHeader(`${lead}<span class="${MUTED}">${escapeHtml(this.typeCount())}</span>`)}
      ${inline || bars === '' ? '' : `<div class="shrink-0 space-y-2 pb-2">${bars}</div>`}
      <div class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-5 lg:overflow-hidden" data-cal-scroll="year" role="tabpanel" aria-label="${escapeHtml(t('cal.year'))}">
        <div class="min-h-0 space-y-4 p-1 lg:overflow-y-auto lg:overflow-x-hidden" data-cal-scroll="months">
          ${inline ? bars : ''}
          ${this.renderNothingHere()}
          ${this.renderYearGrid(inline)}
        </div>
        <aside class="min-h-0 space-y-4 p-1 pt-4 lg:overflow-y-auto lg:overflow-x-hidden lg:border-l lg:border-base-300 lg:pt-1 lg:pr-3 lg:pl-4" data-cal-scroll="side">${side}</aside>
      </div>`;
  }

  private renderPage(): string {
    const card = (body: string) =>
      body.trim() === ''
        ? ''
        : `<div class="card bg-base-100 shadow-lg"><div class="card-body block space-y-4 p-4 max-sm:px-1 max-sm:py-2">${body}</div></div>`;
    return `<div class="space-y-4" data-diff-slot data-service-calendar>
      ${card(`
        <div class="flex flex-wrap items-center gap-2">
          ${this.renderMonthNav()}
          <span class="flex-1"></span>
          <button type="button" class="btn btn-xs btn-outline" data-cal="tab" data-value="month" data-focus="open-month">${escapeHtml(t('cal.openCalendar'))}</button>
        </div>
        ${this.renderHighlight()}
        ${this.renderDiffBar()}
        ${this.renderNothingHere()}
        ${this.renderMonthGrid()}
        ${this.renderHint()}`)}
      ${card(this.renderHolidays())}
      ${card(`${this.renderTypes()}${this.renderWholeYear()}`)}
      ${card(this.lists().renderChanged())}
      ${card(`${this.renderAllServices(false)}${this.renderOtherServices()}`)}
    </div>`;
  }

  /** `lead`, then the tabs. */
  private renderHeader(lead: string): string {
    const tab = (key: 'month' | 'year') => {
      const active = this.tab === key;
      return `<button type="button" role="tab" class="tab${active ? ' tab-active' : ''}" aria-selected="${active}" tabindex="${active ? 0 : -1}" data-cal="tab" data-value="${key}" data-focus="tab-${key}">${escapeHtml(t(key === 'month' ? 'cal.month' : 'cal.year'))}</button>`;
    };
    return `<div class="flex shrink-0 flex-wrap items-center gap-2 pb-3">
      ${lead}
      <span class="flex-1"></span>
      <div role="tablist" class="tabs tabs-border tabs-sm" aria-label="${escapeHtml(t('cal.title'))}">${tab('month')}${tab('year')}</div>
    </div>`;
  }

  private renderMonthNav(): string {
    const bounds = this.bounds();
    return renderMonthNav(
      this.month,
      bounds,
      monthsBetween(bounds.first, bounds.last).length > 12
    );
  }

  /** The year picker of a feed longer than a year. */
  private renderYears(): string {
    const { first, last } = this.need().span!;
    return renderYears(
      yearOf(first),
      yearOf(last),
      yearOf(this.screen().first)
    );
  }

  // ===== The grids =====

  /** The day Tab lands on: the open one, today, or the first on screen. */
  private tabStop(): EpochDay {
    const days = [this.day, todayDay()];
    return (
      days.find((day) => day !== null && this.onScreen(day)) ??
      this.screen().first
    );
  }

  private renderMonthGrid(): string {
    const { day } = this;
    return `<div data-cal-grid data-cal-inline>${renderMonth(this.month, {
      size: 'normal',
      today: todayDay(),
      tabStop: this.tabStop(),
      cell: (d) => this.cell(d, false),
      under: day === null ? null : { day, html: this.renderDetail(day) },
    })}</div>`;
  }

  private renderYearGrid(inline: boolean): string {
    const { types } = this.need();
    const { first, last } = this.screen();
    const { day } = this;
    const html = day !== null && inline ? this.renderDetail(day) : '';
    const tabStop = this.tabStop();
    const today = todayDay();
    const cell = (d: EpochDay) => this.cell(d, true);
    const months = monthsBetween(first, last).map((month) => {
      const starts = types.periods
        .slice(1)
        .filter(({ range }) => monthStart(range.first) === month)
        .map(
          ({ range }) =>
            `<p class="text-xs opacity-80">${escapeHtml(t('cal.newPeriodFrom', { date: dateWords(range.first) }))}</p>`
        );
      return `<section data-cal-month="${month}" class="space-y-1">
        <h4 class="text-base font-semibold"><span class="${NAME_CLASS}">${escapeHtml(monthWords(month))}</span></h4>
        ${starts.join('')}
        ${renderMonth(month, {
          size: 'small',
          today,
          tabStop,
          cell,
          under: html === '' || day === null ? null : { day, html },
        })}
      </section>`;
    });
    return `<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-x-5 gap-y-5" data-cal-grid ${inline ? 'data-cal-inline' : ''}>${months.join('')}</div>`;
  }

  private cell(day: EpochDay, small: boolean): DayCell {
    const highlighted = this.highlightSet();
    return calendarCell(this.need(), day, {
      small,
      holidays: this.holidays.on(day),
      selected: day === this.day,
      highlighted: highlighted ? highlighted.has(day) : null,
    });
  }

  private highlightCache: {
    days: readonly EpochDay[];
    set: Set<EpochDay>;
  } | null = null;

  private highlightSet(): Set<EpochDay> | null {
    const days = this.highlighted();
    if (!days) {
      return null;
    }
    if (this.highlightCache?.days !== days) {
      this.highlightCache = { days, set: new Set(days) };
    }
    return this.highlightCache.set;
  }

  // ===== Around the grid =====

  private renderHint(): string {
    const { types, diff } = this.need();
    const special = types.types.some((type) => !type.regular);
    const key = [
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
    ];
    return `<div class="space-y-2"><p class="${MUTED}">${escapeHtml(t('cal.selectDay'))}</p>${renderKey(key)}</div>`;
  }

  /** Says so when no service runs on the dates shown, and where some does. */
  private renderNothingHere(): string {
    const { types } = this.need();
    const { first, last } = this.screen();
    const { range } = types;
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

  /** What is highlighted, with steps to its dates that are off screen. */
  private renderHighlight(): string {
    const days = this.highlighted();
    if (!this.highlight || !days) {
      return '';
    }
    const { byId } = this.need();
    const { by, id } = this.highlight;
    const { first, last } = this.screen();
    const type = byId.get(id);
    const what =
      by === 'type' && type
        ? t('cal.highlightedType', {
            name: dayTypeName(type.name),
            dates: t('cal.dates', { count: days.length }),
          })
        : t('cal.highlightedService', {
            id,
            days: this.lists().daysText(id),
          });
    const earlier = days.filter((day) => day < first).pop();
    const later = days.find((day) => day > last);
    const here = days.some((day) => first <= day && day <= last);
    const go = (day: EpochDay | undefined, key: string, label: string) =>
      `<button type="button" class="btn btn-xs" data-cal="month" data-value="${day ?? ''}" data-focus="${key}"${day === undefined ? ' disabled' : ''}>${escapeHtml(label)}</button>`;
    const off = earlier !== undefined || later !== undefined;
    return `<div class="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded border border-primary/50 bg-[color-mix(in_oklab,var(--color-primary)_10%,var(--color-base-100))] px-3 py-2 text-sm" role="status" data-cal-highlight>
      <span class="min-w-48 flex-1 break-words">${escapeHtml(what)}${here ? '' : ` ${escapeHtml(t('cal.noneHere', { period: this.screenWords() }))}`}</span>
      ${off ? go(earlier, 'earlier', t('cal.earlierDates')) + go(later, 'later', t('cal.laterDates')) : ''}
      ${by === 'service' ? `<button type="button" class="btn btn-xs" data-cal="service" data-value="${escapeHtml(id)}">${escapeHtml(t('cal.openService'))}</button>` : ''}
      <button type="button" class="btn btn-xs" data-cal="clear" data-focus="clear">${escapeHtml(t('cal.clearHighlight'))}</button>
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

  // ===== The open day =====

  private renderDetail(day: EpochDay): string {
    const { live, types, diff } = this.need();
    const type = types.byDate.get(day);
    const change = diff?.days.get(day);
    const holidays = this.holidays.on(day);
    const covering = servicesOnDay(live, day).filter(
      (id) => (live.trips.get(id) ?? 0) === 0
    );
    const parts: string[] = [];
    if (holidays.length > 0) {
      parts.push(
        `<p>${escapeHtml(t('cal.holiday.isHoliday', { name: this.holidayNames(day) }))}</p>`
      );
    }
    if (type) {
      parts.push(
        `<div class="flex items-start gap-3">${this.typeSwatch(type)}<div class="min-w-0 space-y-1">${this.renderDayType(day, type)}</div></div>`
      );
    }
    if (change) {
      parts.push(this.renderDayChange(day, change));
    }
    if (type) {
      parts.push(
        `<h4 class="text-sm font-semibold">${escapeHtml(t('cal.servicesRun', { count: type.services.length }))}</h4>`,
        this.lists().renderGroups(type.services)
      );
    } else {
      const { range } = types;
      const outside = range !== null && (day < range.first || day > range.last);
      parts.push(
        `<p>${escapeHtml(outside ? t('cal.dayOutsideFeed', { range: rangeWords(range) }) : this.noServiceText(day))}</p>`
      );
    }
    if (covering.length > 0) {
      parts.push(
        `<p>${escapeHtml(t('cal.alsoCovered', { count: covering.length }))}</p>${this.lists().renderLinks(covering)}`
      );
    }
    return `<section class="my-1.5 space-y-3 rounded-lg border border-base-content/25 bg-base-200 p-4 text-sm max-sm:p-2.5" data-cal-detail aria-label="${escapeHtml(dateWords(day))}">
      <div class="flex items-start justify-between gap-2">
        <h3 class="${SECTION_TITLE}"><span class="${NAME_CLASS}">${escapeHtml(dateWords(day))}</span></h3>
        <button type="button" class="btn btn-xs" data-cal="close-day" data-focus="close-day">${renderCloseIcon()}${escapeHtml(t('cal.closeDay'))}</button>
      </div>
      ${parts.join('')}
    </section>`;
  }

  /** The day's type, or for a special day what differs from the usual one. */
  private renderDayType(day: EpochDay, type: DayType): string {
    const count = t('cal.dates', { count: type.dates.length });
    if (type.regular) {
      const lead = type.extra.includes(day)
        ? t('cal.sameServicesAs')
        : t('cal.dayType');
      return `<p>${escapeHtml(lead)} ${this.typeLink(type, 'detail')}, ${escapeHtml(count)}.</p>`;
    }
    const same =
      type.dates.length === 1
        ? t('cal.onlyDate')
        : t('cal.sameServicesOn', { dates: this.typeDates(type) });
    return `<p>${escapeHtml(t('cal.specialDay'))}. ${escapeHtml(same)}</p>${this.renderComparisons(type, 'detail', day)}`;
  }

  /** That nothing runs, and what usually would. */
  private noServiceText(day: EpochDay): string {
    const usual = this.need().types.noService.find(
      ({ date }) => date === day
    )?.usual;
    return usual
      ? t('cal.usuallyRuns', {
          name: dayTypeName(usual.name),
          services: t('count.services', { count: usual.services.length }),
        })
      : t('cal.dayNoService');
  }

  private typeDates(type: DayType): string {
    return type.name.kind === 'count' && type.dates.length <= LISTED_DATES
      ? datesWords(type.dates)
      : dayTypeName(type.name);
  }

  /** A special type against the usual ones; only the one for `day` if given. */
  private renderComparisons(
    type: DayType,
    where: string,
    day?: EpochDay
  ): string {
    return type.comparisons
      .filter(({ dates }) => day === undefined || dates.includes(day))
      .map((comparison) => {
        const { usual, dates, off, added } = comparison;
        const on =
          type.comparisons.length > 1 && day === undefined
            ? `${datesWords(dates)}: `
            : '';
        if (!usual) {
          return `<p>${escapeHtml(on + t('cal.nothingUsual'))}</p>`;
        }
        const key = `compare-${where}-${type.id}-${usual.id}`;
        const list = (title: string, ids: string[]) =>
          ids.length === 0
            ? ''
            : `<p class="mt-2 text-xs font-semibold">${escapeHtml(title)}</p>${this.lists().renderLinks(ids)}`;
        return `<p>${escapeHtml(`${on}${t('cal.comparedWith', { name: dayTypeName(usual.name) })}:`)} <strong class="font-semibold">${escapeHtml(differenceSentence(comparison))}</strong>.</p>
          <details data-open="${escapeHtml(key)}"${this.open.has(key) ? ' open' : ''}>
            <summary class="w-fit cursor-pointer text-xs font-medium" data-focus="${escapeHtml(key)}">${escapeHtml(t('cal.showWhich'))}</summary>
            ${list(t('cal.doNotRunTitle'), off)}
            ${list(t(off.length > 0 ? 'cal.runInsteadTitle' : 'cal.runInAdditionTitle'), added)}
          </details>`;
      })
      .join('');
  }

  private renderDayChange(day: EpochDay, change: DayChange): string {
    const list = (
      state: 'added' | 'removed' | 'changed',
      title: string,
      ids: string[]
    ) =>
      ids.length === 0
        ? ''
        : `<div><p class="flex items-baseline gap-2 font-semibold">${diffDot(state, false)}${escapeHtml(title)}</p>${this.lists().renderLinks(ids)}</div>`;
    return `<div class="space-y-2 rounded border border-warning/60 bg-base-100 p-3" data-cal-change="${day}">
      <p>${escapeHtml(t('cal.diff.dayDiffers', { name: referenceDisplayLabel(this.deps.feed.referenceLabel) }))}</p>
      ${list('added', t('cal.diff.nowRunTitle'), change.runs)}
      ${list('removed', t('cal.diff.stoppedTitle'), change.stopped)}
      ${list('changed', t('cal.diff.withoutTripsTitle'), change.withoutTrips)}
    </div>`;
  }

  // ===== Holidays =====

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

  private holidayStatus(day: EpochDay): string {
    const { types } = this.need();
    const type = types.byDate.get(day);
    const { range } = types;
    if (!type) {
      return range && range.first <= day && day <= range.last
        ? t('cal.holiday.noService')
        : t('cal.holiday.outsideFeed');
    }
    if (type.regular) {
      return t(
        type.extra.includes(day)
          ? 'cal.holiday.sameAs'
          : 'cal.holiday.ordinary',
        { name: dayTypeName(type.name) }
      );
    }
    const comparison = comparisonOn(type, day);
    return comparison?.usual
      ? t('cal.holiday.special', {
          difference: differenceSentence(comparison),
          name: dayTypeName(comparison.usual.name),
        })
      : t('cal.holiday.specialAlone', {
          services: t('count.services', { count: type.services.length }),
        });
  }

  private renderHolidays(): string {
    const { first, last } = this.screen();
    const days =
      this.holidays.status === 'ready'
        ? this.holidays.between(first, last)
        : [];
    const { types } = this.need();
    const rows = days
      .map((day) => {
        const type = types.byDate.get(day);
        return `<li class="flex items-start gap-3 py-2 text-sm">${type ? this.typeSwatch(type) : swatch('none')}
          <div class="min-w-0"><button type="button" class="${LINK}" data-cal="date" data-value="${day}" data-focus="holiday-${day}">${escapeHtml(`${dateWords(day)}, ${this.holidayNames(day)}`)}</button>
          <p class="text-xs opacity-80">${escapeHtml(this.holidayStatus(day))}</p></div></li>`;
      })
      .join('');
    const list =
      this.holidays.status !== 'ready'
        ? ''
        : days.length === 0
          ? `<p class="text-sm">${escapeHtml(t('cal.holiday.none', { period: this.screenWords() }))}</p>`
          : `<ul class="${LIST}">${rows}</ul>`;
    return `<section class="space-y-2" data-cal-holidays>
      <h3 class="${SECTION_TITLE}">${escapeHtml(t('cal.holiday.title', { period: this.screenWords() }))}</h3>
      ${this.holidays.render()}
      ${list}
    </section>`;
  }

  // ===== Day types =====

  private typeSwatch(type: DayType): string {
    return type.regular
      ? swatch('pattern', this.need().colors.get(type.id))
      : swatch('special');
  }

  private typeLink(type: DayType, where: string): string {
    const on = this.highlight?.by === 'type' && this.highlight.id === type.id;
    return `<button type="button" class="${LINK}" data-cal="type" data-value="${type.id}" data-focus="type-${where}-${type.id}" aria-pressed="${on}" title="${escapeHtml(t('cal.highlightDates'))}"><span class="${where === 'detail' ? '' : `${NAME_CLASS} underline`}">${escapeHtml(dayTypeName(type.name))}</span></button>`;
  }

  private typeCount(): string {
    const { types } = this.need().types;
    const regular = types.filter((type) => type.regular).length;
    return t('cal.typeCount', {
      count: types.length,
      regular,
      special: types.length - regular,
    });
  }

  private renderWholeYear(): string {
    const { types } = this.need().types;
    return types.length === 0
      ? ''
      : `<p class="flex flex-wrap items-center gap-2"><button type="button" class="btn btn-sm" data-cal="tab" data-value="year" data-focus="whole-year">${escapeHtml(t('cal.wholeYear'))}</button><span class="${MUTED}">${escapeHtml(this.typeCount())}</span></p>`;
  }

  private renderType(type: DayType): string {
    const on = this.highlight?.by === 'type' && this.highlight.id === type.id;
    const dates = dayTypeDates(type);
    const services = t('count.services', { count: type.services.length });
    const listed =
      type.name.kind === 'count' && type.dates.length <= LISTED_DATES
        ? `<p class="opacity-70">${escapeHtml(datesWords(type.dates))}</p>`
        : '';
    const extra =
      type.extra.length === 0
        ? ''
        : `<p class="opacity-70">${escapeHtml(
            type.extra.length <= LISTED_DATES
              ? t('cal.alsoOn', { dates: datesWords(type.extra) })
              : t('cal.alsoOnCount', { count: type.extra.length })
          )}</p>`;
    return `<li class="flex items-start gap-3 py-2.5 text-xs${on ? ' -mx-1.5 rounded bg-primary/10 px-1.5' : ''}">${this.typeSwatch(type)}
      <div class="min-w-0 space-y-0.5"><div class="text-sm">${this.typeLink(type, 'list')}</div>
      <p>${escapeHtml([dates, services].filter(Boolean).join(', '))}</p>
      ${listed}${extra}${type.regular ? '' : this.renderComparisons(type, 'list')}</div></li>`;
  }

  /** The day types with a date on screen, in words. */
  private renderTypes(): string {
    const { types, colorsShared } = this.need();
    const here = (type: DayType) =>
      type.dates.some((day) => this.onScreen(day));
    const regular = types.types.filter((type) => type.regular && here(type));
    const special = types.types.filter((type) => !type.regular && here(type));
    const without = types.noService.filter(({ date }) => this.onScreen(date));
    if (regular.length + special.length + without.length === 0) {
      return '';
    }
    const list = (items: DayType[]) =>
      `<ul class="${LIST}">${items.map((type) => this.renderType(type)).join('')}</ul>`;
    const heading = (text: string) =>
      `<h4 class="text-sm font-semibold opacity-80">${escapeHtml(text)}</h4>`;
    const { first, last } = this.screen();
    const periods = types.periods.filter(
      ({ range }) => range.first <= last && first <= range.last
    );
    const regularHtml =
      regular.length === 0
        ? ''
        : heading(t('cal.regularTypes', { count: regular.length })) +
          (periods.length < 2
            ? list(regular)
            : periods
                .map(({ range, types: own }) => {
                  const shown = own.filter(here);
                  return shown.length === 0
                    ? ''
                    : `<h5 class="mt-3 text-xs font-semibold opacity-80">${escapeHtml(t('cal.period', { range: rangeWords(range) }))}</h5>${list(shown)}`;
                })
                .join(''));
    return `<section class="space-y-2">
      <h3 class="${SECTION_TITLE}">${escapeHtml(t('cal.typesIn', { period: this.screenWords() }))}</h3>
      <p class="${MUTED}">${escapeHtml(t('cal.typesIntro'))}</p>
      ${colorsShared ? `<p class="${MUTED}">${escapeHtml(t('cal.colorsShared'))}</p>` : ''}
      ${regularHtml}
      ${special.length === 0 ? '' : heading(t('cal.specialTypes', { count: special.length })) + list(special)}
      ${
        without.length === 0
          ? ''
          : `${heading(t('cal.daysWithout', { count: without.length }))}<ul class="${LIST}">${without
              .map(
                ({ date, usual }) =>
                  `<li class="flex items-start gap-3 py-2.5 text-xs">${swatch('none')}<div class="min-w-0"><button type="button" class="${LINK} text-sm" data-cal="date" data-value="${date}" data-focus="without-${date}"><span class="${NAME_CLASS} underline">${escapeHtml(dateWords(date))}</span></button><p>${escapeHtml(t('cal.usuallyRuns', { name: dayTypeName(usual.name), services: t('count.services', { count: usual.services.length }) }))}</p></div></li>`
              )
              .join('')}</ul>`
      }
    </section>`;
  }

  // ===== Services =====

  private lists(): ServiceLists {
    return new ServiceLists(this.need(), {
      highlighted: this.highlight?.by === 'service' ? this.highlight.id : null,
      dayOpen: this.day !== null,
    });
  }

  /** Every service with trips that runs, filtered. */
  private renderServiceRows(): string {
    const { live, types } = this.need();
    const never = new Set(types.neverRun);
    const needle = this.filter.trim().toLowerCase();
    const ids = [...live.services.keys()].filter(
      (id) =>
        (live.trips.get(id) ?? 0) > 0 &&
        !never.has(id) &&
        id.toLowerCase().includes(needle)
    );
    return ids.length === 0
      ? `<p class="text-sm">${needle === '' ? escapeHtml(t('cal.noServicesWithTrips')) : tHtml('page.noServiceMatch', { filter: this.filter.trim() })}</p>`
      : this.lists().renderGroups(ids, this.shown);
  }

  private renderAllServices(folded: boolean): string {
    const { live, types } = this.need();
    const count =
      [...live.services.keys()].filter((id) => (live.trips.get(id) ?? 0) > 0)
        .length - types.neverRun.filter((id) => live.services.has(id)).length;
    const label = escapeHtml(t('page.filterServices'));
    const list = () => `
      ${count > 3 ? `<input type="search" class="input input-sm w-56 max-w-full" data-cal="filter" data-focus="filter" placeholder="${label}" aria-label="${label}" value="${escapeHtml(this.filter)}" />` : ''}
      <div data-cal-services>${this.renderServiceRows()}</div>`;
    const title = `<h3 class="${SECTION_TITLE}">${escapeHtml(t('cal.allServices', { count: formatNumber(count) }))}</h3>`;
    if (!folded) {
      return `<section class="space-y-3">${title}${list()}</section>`;
    }
    const open = this.open.has('services');
    return `<details data-open="services"${open ? ' open' : ''}>
      <summary class="cursor-pointer" data-focus="services"><div class="inline-block">${title}</div></summary>
      <div class="space-y-3 pt-2">${open ? list() : ''}</div>
    </details>`;
  }

  /** Services the day types leave out, each kind said in words. */
  private renderOtherServices(): string {
    const { withoutTrips, neverRun } = this.need().types;
    const section = (title: string, text: string, ids: string[]) =>
      ids.length === 0
        ? ''
        : `<section class="space-y-1">
            <h3 class="${SECTION_TITLE}">${escapeHtml(title)}</h3>
            <p class="${MUTED}">${text}</p>
            <div class="${LIST}">${groupBySameDays(this.need().live, ids)
              .map((group) => this.lists().renderSameDays(group))
              .join('')}</div>
          </section>`;
    return (
      section(
        t('cal.withoutTripsTitle', {
          count: formatNumber(withoutTrips.length),
        }),
        escapeHtml(t('cal.withoutTripsText')),
        withoutTrips
      ) +
      section(
        t('cal.neverRunTitle', { count: formatNumber(neverRun.length) }),
        tHtml('cal.neverRunText'),
        neverRun
      )
    );
  }
}
