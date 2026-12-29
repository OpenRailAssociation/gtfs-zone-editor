/**
 * The days one service runs, on its page: a month, or all its months a year at
 * a time, where a day is a switch that adds the service or takes it away
 * (`setDayOps`), and under it the holidays it can be taken off in one step, its
 * added and removed dates and a field to set any date. In diff mode the days
 * it gained or lost are marked.
 *
 * `load` reads the feed; the `render` methods draw, `mountDays` and
 * `mountExceptions` wire what was drawn. An edit redraws the whole page, so
 * the month and what is folded open live here and survive it.
 * docs/architecture.md#editing-a-services-days
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { renderTriangleIcon } from 'gtfs-zone-web-common/ui/modal-utils';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { SELECTED_ROW_CLASS } from 'gtfs-zone-web-common/ui/selectable-row';
import {
  epochDay,
  type EpochDay,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import type { EditorFeed, FeedRow } from '../feed/editor-feed';
import { t, tHtml } from '../i18n/messages';
import {
  bySize,
  dayAfterKey,
  diffMark,
  focusCell,
  monthEnd,
  monthStart,
  monthsBetween,
  renderKey,
  renderMonth,
  swatch,
  todayDay,
  yearOf,
  type CellTone,
  type DayCell,
} from '../utils/calendar-grid';
import {
  hasYears,
  rememberOpen,
  renderChangeSteps,
  renderMonthNav,
  renderYears,
  yearScreen,
} from '../utils/calendar-nav';
import {
  datesWords,
  dateWords,
  monthWords,
  NAME_CLASS,
  ownDaysWords,
  rangeWords,
} from '../utils/calendar-words';
import { diffDot } from '../utils/diff-field';
import { gtfsDateOfDay } from '../utils/gtfs-date';
import type { ServiceCalendar } from '../utils/service-calendar';
import {
  serviceDays,
  servicesWithSameDays,
} from '../utils/service-day-changes';
import {
  hasPattern,
  patternRunsOn,
  serviceHolidays,
  suggestsExclusion,
  serviceRunsOn,
  setDayOps,
} from '../utils/service-day-edit';
import type { DateRange, DayType } from '../utils/service-day-types';
import { HolidayRegionPicker } from './holiday-region-picker';
import { guardDiffRead, pageDiffOn } from './page-diff';
import { pageStateHref } from './page-state-manager';
import { collator, ownTypeOf } from './service-calendar-model';

interface DaysModel {
  live: ServiceCalendar;
  /** Undefined for an id trips use and no calendar file defines. */
  service: ServiceDates | undefined;
  days: readonly EpochDay[];
  /** Days that differ from the reference, ascending; null out of diff mode. */
  changes: Map<EpochDay, 'added' | 'removed'> | null;
  /** The service's dates, start, end and changed days; null without any. */
  span: DateRange | null;
}

/** Months past the service's dates that can be turned to, to add days there. */
const MONTHS_AROUND = 12;
/** Dates named before they are only counted. */
const NAMED_DATES = 12;

function daysModel(
  live: ServiceCalendar,
  reference: ServiceCalendar | null,
  id: string
): DaysModel {
  const service = live.services.get(id);
  const days = service ? serviceDays(service) : [];
  let changes: DaysModel['changes'] = null;
  if (reference) {
    const old = reference.services.get(id);
    const before = new Set(old ? serviceDays(old) : []);
    const now = new Set(days);
    changes = new Map(
      [
        ...days
          .filter((day) => !before.has(day))
          .map((day) => [day, 'added'] as const),
        ...[...before]
          .filter((day) => !now.has(day))
          .map((day) => [day, 'removed'] as const),
      ].sort(([a], [b]) => a - b)
    );
  }
  const ends = [
    ...(days.length > 0 ? [days[0], days[days.length - 1]] : []),
    ...(service && hasPattern(service) ? [service.first, service.last] : []),
  ];
  const changed = [...(changes?.keys() ?? [])];
  if (changed.length > 0) {
    ends.push(changed[0], changed[changed.length - 1]);
  }
  return {
    live,
    service,
    days,
    changes,
    span:
      ends.length === 0
        ? null
        : { first: Math.min(...ends), last: Math.max(...ends) },
  };
}

/** Today's month, or outside the service's dates the nearest it runs in. */
export function openingMonth(
  days: readonly EpochDay[],
  span: DateRange | null,
  today: EpochDay
): EpochDay {
  if (!span || (span.first <= today && today <= span.last)) {
    return monthStart(today);
  }
  const { first, last } =
    days.length > 0 ? { first: days[0], last: days[days.length - 1] } : span;
  return monthStart(today < span.first ? first : last);
}

export class ServiceDaysView {
  private model: DaysModel | null = null;
  private loads = 0;
  private loaded = 0;
  private id = '';
  private generation = -1;
  private daysRoot: HTMLElement | null = null;
  private exceptionsRoot: HTMLElement | null = null;
  private readonly holidays: HolidayRegionPicker;

  private month: EpochDay = monthStart(todayDay());
  private all = false;
  /** The day last selected or moved to, which Tab lands on again. */
  private cursor: EpochDay | null = null;
  /** Holidays the user ticked or unticked, against what is suggested. */
  private readonly toggled = new Set<EpochDay>();
  /** `<details>` the user opened, by their `data-open` key. */
  private readonly open = new Set<string>();
  /** Edits in the order of the clicks: each reads what the last one wrote. */
  private edits: Promise<void> = Promise.resolve();

  /** `onHolidays` runs when the holidays may differ, to redraw their names. */
  constructor(
    private readonly feed: EditorFeed,
    onHolidays: (service_id: string) => void
  ) {
    this.holidays = new HolidayRegionPicker(feed, () => {
      this.redrawDays();
      onHolidays(this.id);
    });
  }

  /** Read the service's dates and, in diff mode, the reference's. */
  async load(service_id: string): Promise<void> {
    const { feed } = this;
    const at = ++this.loads;
    const [live, reference] = await Promise.all([
      feed.serviceCalendar(),
      pageDiffOn() && feed.referenceOpen
        ? guardDiffRead(feed.serviceCalendar('reference'))
        : null,
    ]);
    // A slower, older read must not replace a newer one.
    if (at < this.loaded) {
      return;
    }
    this.loaded = at;
    this.model = daysModel(live, reference, service_id);
    if (this.id !== service_id || this.generation !== feed.feedGeneration) {
      this.id = service_id;
      this.generation = feed.feedGeneration;
      const { days, span } = this.model;
      this.month = openingMonth(days, span, todayDay());
      this.all = false;
      this.cursor = null;
      this.toggled.clear();
      this.open.clear();
    }
  }

  private need(): DaysModel {
    if (!this.model) {
      throw new Error('[ServiceDaysView] drawn before load()');
    }
    return this.model;
  }

  // ===== The days =====

  renderDays(): string {
    return `<div class="space-y-3" data-service-days>${this.daysHtml()}</div>`;
  }

  /** Wire the `renderDays` under `container`, and load the holidays. */
  mountDays(container: HTMLElement): void {
    const root = container.querySelector<HTMLElement>('[data-service-days]');
    if (!root) {
      return;
    }
    this.daysRoot = root;
    // The page stays on screen while the next service's loads.
    const { id } = this;
    root.addEventListener('click', (event) => this.onDaysClick(event, id));
    root.addEventListener('keydown', (event) => this.onKeydown(event));
    root.addEventListener('change', (event) => {
      const target = event.target as HTMLElement;
      if (
        target instanceof HTMLSelectElement &&
        target.dataset.cal === 'years'
      ) {
        this.goToYear(Number(target.value));
      }
    });
    rememberOpen(root, this.open);
    void this.holidays.load();
  }

  private redrawDays(): void {
    if (this.daysRoot?.isConnected && this.model) {
      this.redraw(this.daysRoot, this.daysHtml());
    }
  }

  /** Replace what is in `root`, keeping the focus. */
  private redraw(root: HTMLElement, html: string): void {
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focus : undefined;
    root.innerHTML = html;
    if (focus !== undefined) {
      root
        .querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)
        ?.focus({ preventScroll: true });
    }
  }

  private daysHtml(): string {
    const { service, changes } = this.need();
    const type = ownTypeOf(this.need().live, this.id);
    const outside = hasPattern(service)
      ? [...service!.added].filter(
          (day) => day < service!.first || day > service!.last
        ).length
      : 0;
    const say = (html: string, mark: string, classes = 'text-sm') =>
      `<p class="${classes}" ${mark}>${html}</p>`;
    return `
      <h2 class="text-lg font-semibold">${escapeHtml(t(changes ? 'diff.serviceDates.title' : 'svc.days'))}</h2>
      ${changes ? this.renderChanges(changes) : ''}
      ${say(
        `${this.runsSentence(type)}${
          outside > 0
            ? ` <strong class="font-semibold">${escapeHtml(t('svc.addedOutside', { count: outside }))}</strong>`
            : ''
        }`,
        'data-service-runs'
      )}
      ${say(
        escapeHtml(
          hasPattern(service)
            ? `${t('svc.selectDay')} ${t('svc.patternStays')}`
            : t('svc.selectDay')
        ),
        '',
        'text-xs opacity-70'
      )}
      <div class="card bg-base-100 shadow-lg"><div class="card-body block space-y-4 p-4 max-sm:px-1 max-sm:py-2">
        ${this.renderControls()}
        ${this.all ? this.renderMonths() : this.renderGrid(this.month, 'normal')}
        ${this.renderLegend()}
      </div></div>`;
  }

  /** When the service runs, as HTML. */
  private runsSentence(type: DayType | null): string {
    if (!type) {
      return this.need().service
        ? escapeHtml(t('svc.neverRuns'))
        : tHtml('svc.notDefined', { id: this.id });
    }
    const days = ownDaysWords(type);
    switch (type.name.kind) {
      case 'weekdays':
        return escapeHtml(
          [
            t('svc.runs', { days }),
            type.extra.length === 0
              ? ''
              : type.extra.length <= NAMED_DATES
                ? `${t('cal.alsoOn', { dates: datesWords(type.extra) })}.`
                : `${t('cal.alsoOnCount', { count: type.extra.length })}.`,
          ]
            .filter(Boolean)
            .join(' ')
        );
      case 'run':
        return escapeHtml(t('svc.runsEveryDay', { range: days }));
      default:
        return escapeHtml(t('svc.runsOn', { days }));
    }
  }

  /** How many days changed, with steps from one to the next. */
  private renderChanges(changes: NonNullable<DaysModel['changes']>): string {
    const days = [...changes.keys()];
    const gained = days.filter((day) => changes.get(day) === 'added').length;
    const lost = days.length - gained;
    const text =
      days.length === 0
        ? t('svc.sameAsReference')
        : [
            gained > 0 ? t('diff.serviceDates.runs', { count: gained }) : '',
            lost > 0 ? t('diff.serviceDates.stopped', { count: lost }) : '',
          ]
            .filter(Boolean)
            .join(', ');
    const { first, last } = this.screen();
    const from =
      this.cursor !== null && first <= this.cursor && this.cursor <= last
        ? this.cursor
        : null;
    return `<div class="flex flex-wrap items-center gap-2 rounded border border-warning/60 bg-warning/10 px-3 py-2 text-sm" data-service-day-changes>
      <span class="flex-1 basis-48">${escapeHtml(text)}</span>
      ${renderChangeSteps(days, first, from)}
    </div>`;
  }

  /** Dates the months can be turned to. */
  private bounds(): DateRange {
    const today = todayDay();
    const span = this.need().span ?? { first: today, last: today };
    return {
      first: monthStart(Math.min(span.first, today), -MONTHS_AROUND),
      last: monthEnd(monthStart(Math.max(span.last, today), MONTHS_AROUND)),
    };
  }

  /** The dates drawn. */
  private screen(): DateRange {
    if (!this.all) {
      return { first: this.month, last: monthEnd(this.month) };
    }
    return yearScreen(this.need().span, this.month);
  }

  private renderControls(): string {
    const { span } = this.need();
    const years = hasYears(span);
    const lead = !this.all
      ? renderMonthNav(this.month, this.bounds(), years)
      : years && span
        ? renderYears(
            yearOf(span.first),
            yearOf(span.last),
            yearOf(this.screen().first)
          )
        : `<span class="text-sm font-semibold">${escapeHtml(rangeWords(this.screen()))}</span>`;
    const show = (all: boolean, label: string) =>
      `<button type="button" class="btn btn-xs join-item${this.all === all ? ' btn-primary' : ''}" data-cal="all" data-value="${all ? 1 : 0}" data-focus="all-${all}" aria-pressed="${this.all === all}">${escapeHtml(label)}</button>`;
    return `<div class="flex flex-wrap items-center justify-between gap-2">
      ${lead}
      <div class="join">${show(false, t('svc.oneMonth'))}${show(true, t(years ? 'svc.wholeYear' : 'svc.allMonths'))}</div>
    </div>`;
  }

  private renderMonths(): string {
    const { first, last } = this.screen();
    return `<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-5">${monthsBetween(
      first,
      last
    )
      .map(
        (month) => `<section class="space-y-1" data-cal-month="${month}">
        <h3 class="text-sm font-semibold"><span class="${NAME_CLASS}">${escapeHtml(monthWords(month))}</span></h3>
        ${this.renderGrid(month, 'small')}
      </section>`
      )
      .join('')}</div>`;
  }

  private renderGrid(month: EpochDay, size: 'normal' | 'small'): string {
    const { first, last } = this.screen();
    const today = todayDay();
    const tabStop =
      [this.cursor, today].find(
        (day) => day !== null && first <= day && day <= last
      ) ?? first;
    return renderMonth(month, {
      size,
      neighbours: false,
      today,
      tabStop,
      cell: (day) => this.cell(day),
    });
  }

  private cell(day: EpochDay): DayCell {
    const { service, changes } = this.need();
    const pattern = hasPattern(service);
    const inPattern = patternRunsOn(service, day);
    const runs = serviceRunsOn(service, day);
    const lines: string[] = [];
    const spoken: string[] = [];
    let tone: CellTone = 'none';
    const say = (word: string, icon: string, words: string) => {
      lines.push(
        `<span class="flex items-center gap-0.5 text-[9px] font-semibold tracking-tighter @min-[380px]/month:text-[length:inherit] @min-[440px]/month:tracking-normal">${icon}<span class="min-w-0">${escapeHtml(word)}</span></span>`
      );
      spoken.push(words);
    };
    if (runs && pattern && !inPattern) {
      tone = 'added';
      say(
        t('svc.cell.added'),
        renderTriangleIcon(
          'size-2.5 shrink-0 -rotate-90 text-success hidden @min-[440px]/month:block'
        ),
        t('svc.say.added')
      );
    } else if (runs) {
      tone = 'runs';
      say(t('svc.cell.runs'), '', t('svc.cell.runs'));
    } else if (inPattern) {
      tone = 'removed';
      say(
        t('svc.cell.removed'),
        renderTriangleIcon(
          'size-2.5 shrink-0 rotate-90 text-error hidden @min-[440px]/month:block'
        ),
        t('svc.say.removed')
      );
    } else {
      spoken.push(t('svc.say.idle'));
      if (pattern && (day < service!.first || day > service!.last)) {
        tone = 'beyond';
        spoken.push(
          t(day < service!.first ? 'svc.say.beforeStart' : 'svc.say.afterEnd')
        );
      }
    }
    if (pattern) {
      for (const [at, word] of [
        [service!.first, t('svc.cell.starts')],
        [service!.last, t('svc.cell.ends')],
      ] as const) {
        if (day === at) {
          lines.push(`<span class="block">${escapeHtml(word)}</span>`);
          spoken.push(word);
        }
      }
    }
    const holidays = this.holidayNames(day);
    if (holidays !== '') {
      lines.push(
        `<span class="line-clamp-3 text-[9px] italic opacity-90 @min-[440px]/month:text-[length:inherit]">${escapeHtml(holidays)}</span>`
      );
      spoken.push(holidays);
    }
    const change = changes?.get(day);
    if (change) {
      const [long, short] =
        change === 'added'
          ? [t('svc.cell.nowRuns'), t('svc.cell.nowRunsShort')]
          : [t('svc.cell.stopped'), t('svc.cell.stoppedShort')];
      lines.push(
        diffMark(change, bySize(escapeHtml(long), escapeHtml(short), 'medium'))
      );
      spoken.push(long);
    }
    return {
      tone,
      body: lines.join(''),
      label: `${dateWords(day)}: ${spoken.join('. ')}`,
      pressed: runs,
    };
  }

  private renderLegend(): string {
    const { service, changes } = this.need();
    const pattern = hasPattern(service);
    return renderKey([
      {
        mark: swatch('runs'),
        text: t(pattern ? 'svc.key.runs' : 'svc.key.runsListed'),
      },
      ...(pattern
        ? [
            { mark: swatch('added'), text: t('svc.key.added') },
            { mark: swatch('removed'), text: t('svc.key.removed') },
            { mark: swatch('beyond'), text: t('svc.key.beyond') },
          ]
        : []),
      ...(changes
        ? [
            {
              mark: `<span class="flex h-5 w-6.5 shrink-0 items-center justify-center gap-1">${diffDot('added', false)}${diffDot('removed', false)}</span>`,
              text: t('svc.key.diff'),
            },
          ]
        : []),
    ]);
  }

  /** The services that run on exactly the same dates, each a link. */
  renderSameDays(): string {
    const { live, days } = this.need();
    if (days.length === 0) {
      return '';
    }
    const ids = servicesWithSameDays(live, this.id).sort(collator.compare);
    if (ids.length === 0) {
      return '';
    }
    const items = ids.map((id) => {
      const href = pageStateHref({ type: 'service', service_id: id });
      const trips = t('count.trips', { count: live.trips.get(id) ?? 0 });
      return `<li><a class="link link-hover font-semibold underline break-words" href="${escapeHtml(href)}">${escapeHtml(id)}</a>, ${escapeHtml(trips)}</li>`;
    });
    return `<details data-open="same"${this.open.has('same') ? ' open' : ''} data-service-same-days>
      <summary class="w-fit cursor-pointer text-sm font-medium" data-focus="same">${escapeHtml(t('svc.sameDays', { count: ids.length }))}</summary>
      <ul class="mt-2 space-y-1 pl-4 text-sm">${items.join('')}</ul>
    </details>`;
  }

  // ===== Events on the days =====

  private onDaysClick(event: MouseEvent, id: string): void {
    const target = event.target as Element;
    const cell = target.closest<HTMLElement>('[data-day]');
    if (cell) {
      this.toggleDay(id, Number(cell.dataset.day));
      return;
    }
    const button = target.closest<HTMLButtonElement>('button[data-cal]');
    if (!button || button.disabled) {
      return;
    }
    const value = Number(button.dataset.value);
    switch (button.dataset.cal) {
      case 'step':
        this.goTo(monthStart(this.month, value));
        return;
      case 'today':
        this.goTo(todayDay());
        return;
      case 'year':
        this.goToYear(value);
        return;
      case 'all':
        this.all = value === 1;
        this.redrawDays();
        return;
      case 'date':
        this.cursor = value;
        this.goTo(value);
        this.daysRoot
          ?.querySelector(`[data-day="${value}"]`)
          ?.scrollIntoView({ block: 'nearest' });
        return;
      default:
        throw new Error(`[ServiceDaysView] no action ${button.dataset.cal}`);
    }
  }

  private onKeydown(event: KeyboardEvent): void {
    const { day } = (event.target as HTMLElement).dataset;
    if (day === undefined || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const next = dayAfterKey(event.key, Number(day));
    if (next === null) {
      return;
    }
    event.preventDefault();
    const { first, last } = this.bounds();
    if (!this.daysRoot || next < first || next > last) {
      return;
    }
    if (!focusCell(this.daysRoot, next)) {
      const span = this.need().span;
      if (this.all && (!span || next < span.first || next > span.last)) {
        return;
      }
      this.month = monthStart(next);
      this.redrawDays();
      focusCell(this.daysRoot, next);
    }
    this.cursor = next;
  }

  private goTo(day: EpochDay): void {
    const { first, last } = this.bounds();
    this.month = monthStart(Math.max(first, Math.min(last, day)));
    this.redrawDays();
  }

  private goToYear(year: number): void {
    this.goTo(epochDay(`${year}${gtfsDateOfDay(this.month).slice(4, 6)}01`));
  }

  private toggleDay(id: string, day: EpochDay): void {
    this.cursor = day;
    this.setDay(id, day, (service) => !serviceRunsOn(service, day));
  }

  /** Make service `id` run on `day` or not, as `wanted` says of it then. */
  private setDay(
    id: string,
    day: EpochDay,
    wanted: (service: ServiceDates | undefined) => boolean
  ): void {
    this.write(id, async (service, rows) => {
      const runs = wanted(service);
      const date = dateWords(day);
      const ops = setDayOps(id, service, rows, day, runs);
      if (id === this.id) {
        this.cursor = day;
        this.showMonthOf(day);
      }
      if (ops.length === 0) {
        notify.info(
          t(runs ? 'svc.dates.runsAlready' : 'svc.dates.idleAlready', { date })
        );
        return;
      }
      await this.feed.apply(
        ops,
        t(runs ? 'svc.addDayLabel' : 'svc.removeDayLabel', { id, date })
      );
      console.log(
        `[ServiceDaysView] ${id} ${runs ? 'runs' : 'does not run'} on ${gtfsDateOfDay(day)}`
      );
    });
  }

  /** Turn to the month of `day`, unless it is on screen. */
  private showMonthOf(day: EpochDay): void {
    const { first, last } = this.screen();
    if (day < first || day > last) {
      this.month = monthStart(day);
      this.redrawDays();
    }
  }

  /**
   * Run an edit of service `id` after the ones before it, on the rows as they
   * left them, also when the user has gone on to another page meanwhile.
   */
  private write(
    id: string,
    edit: (
      service: ServiceDates | undefined,
      rows: readonly FeedRow[]
    ) => Promise<void>
  ): void {
    const { feed } = this;
    const { feedGeneration } = feed;
    this.edits = this.edits.then(async () => {
      try {
        const [{ services, trips }, rows] = await Promise.all([
          feed.serviceCalendar(),
          feed.find('calendar_dates', 'service_id', id),
        ]);
        if (feedGeneration !== feed.feedGeneration) {
          console.warn(`[ServiceDaysView] edit of ${id} dropped: feed closed`);
          return;
        }
        if (id !== this.id && !services.has(id) && !trips.has(id)) {
          throw new Error('the service was renamed or deleted');
        }
        await edit(services.get(id), rows);
      } catch (error) {
        console.error(`[ServiceDaysView] edit of ${id} failed:`, error);
        notify.error(t('svc.daysFailed'));
      }
    });
  }

  // ===== Holidays =====

  /** The public holidays on `day`, '' for none or while they load. */
  holidayNames(day: EpochDay): string {
    return [...new Set(this.holidays.on(day).map(({ name }) => name))].join(
      ', '
    );
  }

  renderHolidays(): string {
    return `<details data-open="holidays"${this.open.has('holidays') ? ' open' : ''}>
      <summary class="btn btn-sm btn-outline" data-focus="holidays">${escapeHtml(t('svc.holidays.title'))}</summary>
      <div class="card bg-base-100 shadow-lg mt-3"><div class="card-body block space-y-3 p-4 max-sm:p-2" data-service-holidays>${this.holidaysHtml()}</div></div>
    </details>`;
  }

  /**
   * The added and removed dates, folded under their number, with `table`
   * listing them and a field to set a date the calendar is far from. Open
   * while a date differs from the reference: that is never hidden (ADR 0001).
   */
  renderDates(
    rows: readonly { exception_type?: unknown }[],
    table: string
  ): string {
    const number = (type: string) =>
      rows.filter((row) => String(row.exception_type) === type).length;
    const [added, removed] = [number('1'), number('2')];
    const summary =
      [
        added > 0
          ? t(
              hasPattern(this.need().service)
                ? 'svc.dates.added'
                : 'svc.dates.listed',
              { count: added }
            )
          : '',
        removed > 0 ? t('svc.dates.removed', { count: removed }) : '',
      ]
        .filter(Boolean)
        .join(', ') || t('svc.dates.none');
    const differs = table.includes('data-diff-dot');
    const open = this.open.has('dates') || differs;
    const set = (runs: 0 | 1, label: string) =>
      `<button type="button" class="btn btn-sm btn-outline" data-set-date="${runs}" data-focus="set-date-${runs}">${escapeHtml(label)}</button>`;
    return `<details data-open="dates"${open ? ' open' : ''} data-service-dates>
      <summary class="w-fit cursor-pointer text-sm font-medium" data-focus="dates">${escapeHtml(summary)}</summary>
      <div class="card bg-base-100 shadow-lg mt-2"><div class="card-body block space-y-3 p-4 max-sm:p-2">
        ${rows.length > 0 || differs ? table : ''}
        <div class="flex flex-wrap items-end gap-2">
          <label class="text-sm"><span class="block pb-1">${escapeHtml(t('svc.dates.date'))}</span>
            <input type="date" class="input input-sm w-40" min="1900-01-01" max="2999-12-31" required data-date-field data-focus="set-date"></label>
          ${set(1, t('svc.dates.run'))}
          ${set(0, t('svc.dates.doNotRun'))}
        </div>
      </div></div>
    </details>`;
  }

  /** Wire what `renderHolidays`, `renderDates` and `renderSameDays` drew. */
  mountExceptions(root: HTMLElement): void {
    this.exceptionsRoot = root;
    const { id } = this;
    this.holidays.bind(root);
    rememberOpen(root, this.open);
    root.addEventListener('click', (event) => {
      const target = event.target as Element;
      const set = target.closest<HTMLButtonElement>('button[data-set-date]');
      if (set) {
        this.setDate(id, root, set.dataset.setDate === '1');
        return;
      }
      const button = target.closest<HTMLButtonElement>('button[data-holiday]');
      if (!button || button.disabled) {
        return;
      }
      const day = Number(button.dataset.value);
      switch (button.dataset.holiday) {
        case 'pick':
          if (!this.toggled.delete(day)) {
            this.toggled.add(day);
          }
          this.redrawHolidays();
          return;
        case 'exclude':
          this.setHolidays(id, false);
          return;
        case 'include':
          this.setHolidays(id, true);
          return;
        default:
          throw new Error(
            `[ServiceDaysView] no action ${button.dataset.holiday}`
          );
      }
    });
  }

  /** Run the service on the date in the field, or not, and show its month. */
  private setDate(id: string, root: HTMLElement, runs: boolean): void {
    const input = root.querySelector<HTMLInputElement>('[data-date-field]');
    if (!input?.reportValidity()) {
      return;
    }
    const day = epochDay(input.value);
    this.setDay(id, day, () => runs);
  }

  private redrawHolidays(): void {
    const root = this.exceptionsRoot?.querySelector<HTMLElement>(
      '[data-service-holidays]'
    );
    if (root?.isConnected) {
      this.redraw(root, this.holidaysHtml());
    }
  }

  /** The service's holidays, between its start and end. */
  private ownHolidays(service: ServiceDates | undefined) {
    return serviceHolidays(
      service,
      service && this.holidays.status === 'ready'
        ? this.holidays.between(service.first, service.last)
        : []
    );
  }

  /** Whether a holiday is ticked: as suggested, unless the user changed it. */
  private picks(
    service: ServiceDates,
    toggled: ReadonlySet<EpochDay>
  ): (day: EpochDay) => boolean {
    return (day) =>
      suggestsExclusion(service, this.holidays.on(day)) !== toggled.has(day);
  }

  private holidaysHtml(): string {
    const { service } = this.need();
    if (!service || service.last < service.first) {
      return `<p class="text-sm" role="status">${escapeHtml(t('svc.setRangeBeforeHolidays'))}</p>`;
    }
    const picker = this.holidays.render();
    if (this.holidays.status !== 'ready') {
      return picker;
    }
    const { running, excluded, idle } = this.ownHolidays(service);
    const parts = [picker];
    if (running.length + excluded.length + idle.length === 0) {
      parts.push(
        `<p class="text-sm">${escapeHtml(t('svc.holidays.none', { range: rangeWords(service) }))}</p>`
      );
    }
    const words = (day: EpochDay) =>
      `${dateWords(day)}, ${this.holidayNames(day)}`;
    if (running.length > 0) {
      const picks = this.picks(service, this.toggled);
      const picked = running.filter(picks).length;
      const rows = running.map((day) => {
        const on = picks(day);
        const note = patternRunsOn(service, day)
          ? ''
          : ` <span class="opacity-70">(${escapeHtml(t('svc.holidays.addedDate'))})</span>`;
        return `<li><button type="button" class="flex w-full cursor-pointer items-baseline justify-between gap-3 rounded px-2 py-1 text-left text-sm focus-visible:outline-2 focus-visible:outline-primary ${on ? SELECTED_ROW_CLASS : 'hover:bg-base-200'}" data-holiday="pick" data-value="${day}" data-focus="holiday-${day}" aria-pressed="${on}"><span class="min-w-0">${escapeHtml(words(day))}${note}</span><span class="shrink-0 text-xs ${on ? 'font-semibold' : 'opacity-70'}">${escapeHtml(t(on ? 'svc.holidays.willExclude' : 'svc.holidays.willKeep'))}</span></button></li>`;
      });
      const none = picked === 0 ? t('svc.holidays.pickOne') : '';
      parts.push(`<div class="space-y-2">
        <p class="text-sm">${escapeHtml(t('svc.holidays.running'))}</p>
        <ul class="space-y-1">${rows.join('')}</ul>
        <span class="inline-block"${none ? ` title="${escapeHtml(none)}"` : ''}><button type="button" class="btn btn-sm btn-primary" data-holiday="exclude" data-focus="holiday-exclude"${none ? ' disabled' : ''}>${escapeHtml(t('svc.holidays.exclude', { count: picked }))}</button></span>
      </div>`);
    }
    if (excluded.length > 0) {
      parts.push(`<div class="space-y-2">
        <p class="text-sm">${escapeHtml(t('svc.holidays.excluded'))}</p>
        <ul class="space-y-1 text-sm">${excluded.map((day) => `<li class="px-2">${escapeHtml(words(day))}</li>`).join('')}</ul>
        <button type="button" class="btn btn-sm btn-outline" data-holiday="include" data-focus="holiday-include">${escapeHtml(t('svc.holidays.include', { count: excluded.length }))}</button>
      </div>`);
    }
    if (idle.length > 0) {
      parts.push(
        `<p class="text-xs opacity-70">${escapeHtml(
          idle.length <= NAMED_DATES
            ? t('svc.holidays.idle', {
                dates: idle.map(words).join('; '),
              })
            : t('svc.holidays.idleCount', { count: idle.length })
        )}</p>`
      );
    }
    return parts.join('');
  }

  /** Take the picked holidays off the service, or put all of them back. */
  private setHolidays(id: string, runs: boolean): void {
    const toggled = new Set(this.toggled);
    this.write(id, async (service, rows) => {
      const { running, excluded } = this.ownHolidays(service);
      const days = runs
        ? excluded
        : service
          ? running.filter(this.picks(service, toggled))
          : [];
      await this.feed.apply(
        days.flatMap((day) => setDayOps(id, service, rows, day, runs)),
        t(runs ? 'svc.holidays.includeLabel' : 'svc.holidays.excludeLabel', {
          count: days.length,
          id,
        })
      );
      console.log(
        `[ServiceDaysView] ${id}: ${runs ? 'included' : 'excluded'} ${days.length} holiday(s)`
      );
    });
  }
}
