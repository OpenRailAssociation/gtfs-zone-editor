/**
 * The days one service is active, on its page, one month at a time. A day is a
 * switch that adds the service or takes it away (`setDayOps`), a weekday over the days one for the weekly pattern, and the
 * start and end date are set by picking a day. In diff mode the days it gained
 * or lost are marked, and what changed in the feed can be reverted.
 *
 * `load` reads the feed, `render` draws and `mount` wires what was drawn. An
 * edit redraws the whole page, so the month lives here and survives it.
 * docs/architecture.md#editing-a-services-days
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { renderTriangleIcon } from 'gtfs-zone-web-common/ui/modal-utils';
import { weekdayName } from 'gtfs-zone-web-common/i18n/fmt';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import {
  epochDay,
  type EpochDay,
  type ServiceDates,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import type { EditorFeed, FeedRow } from '../feed/editor-feed';
import { insertOp, updateOp } from '../feed/patch-build';
import type { SingleGTFSPatch } from '../types/patch';
import { t, tHtml } from '../i18n/messages';
import {
  bySize,
  dayAfterKey,
  diffMark,
  focusCell,
  HIDE_NARROW,
  monthStart,
  renderKey,
  renderMonth,
  swatch,
  todayDay,
  yearOf,
  type CellTone,
  type DayCell,
} from '../utils/calendar-grid';
import { renderChangeSteps, renderMonthNav } from '../utils/calendar-nav';
import {
  datesWords,
  dateWords,
  ownDaysWords,
  weekdaysWords,
} from '../utils/calendar-words';
import { defaultServiceRange } from '../utils/default-values';
import { feedServiceWindow } from '../utils/service-window';
import {
  diffDot,
  diffOldValueHtml,
  diffRowRevertButton,
} from '../utils/diff-field';
import type { DiffEntry } from '../feed/feed-diff';
import {
  formatGtfsDateWithWeekday,
  gtfsDateOfDay,
  parseGtfsDate,
} from '../utils/gtfs-date';
import { calendarDateKeyService } from '../utils/gtfs-primary-keys';
import {
  WEEKDAY_COLUMNS,
  type ServiceCalendar,
} from '../utils/service-calendar';
import { serviceDays } from '../utils/service-day-changes';
import {
  hasPattern,
  patternRunsOn,
  serviceRunsOn,
  setDayOps,
} from '../utils/service-day-edit';
import type { DateRange, DayType } from '../utils/service-day-types';
import { HolidayRegionPicker } from './holiday-region-picker';
import {
  fieldIssueMarker,
  getServiceDateIssues,
  markIssues,
  rowIssuesSlotAttrs,
  type RowIssue,
} from './feed-issues';
import { GTFS_TABLES } from '../types/gtfs';
import {
  diffEntries,
  fieldDiff,
  guardDiffRead,
  loadDiff,
  pageDiffOn,
} from './page-diff';
import { ownTypeOf } from './service-calendar-model';

type Bound = 'start_date' | 'end_date';
type Weekday = (typeof WEEKDAY_COLUMNS)[number];

interface DaysModel {
  live: ServiceCalendar;
  /** Undefined for an id trips use and no calendar file defines. */
  service: ServiceDates | undefined;
  days: readonly EpochDay[];
  /** Days that differ from the reference, ascending; null out of diff mode. */
  changes: Map<EpochDay, 'added' | 'removed'> | null;
  /** The service's `calendar_dates` rows that differ, by date. */
  datesDiff: [key: string, entry: DiffEntry][];
  /** The service's dates, start, end and changed days; null without any. */
  span: DateRange | null;
}

/** Years past the service's dates that can be turned to, to add days there. */
const YEARS_AROUND = 1;
/** Dates named before they are only counted. */
const NAMED_DATES = 12;

function daysModel(
  live: ServiceCalendar,
  reference: ServiceCalendar | null,
  datesDiff: [key: string, entry: DiffEntry][],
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
    datesDiff,
    span:
      ends.length === 0
        ? null
        : { first: Math.min(...ends), last: Math.max(...ends) },
  };
}

function parseDay(date: string | undefined): EpochDay | null {
  return date && parseGtfsDate(date) ? epochDay(date) : null;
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
  private readonly holidays: HolidayRegionPicker;

  private month: EpochDay = monthStart(todayDay());
  /** The day last selected or moved to, which Tab lands on again. */
  private cursor: EpochDay | null = null;
  /** The date the next selected day sets. */
  private picking: Bound | null = null;
  /** Edits in the order of the clicks: each reads what the last one wrote. */
  private edits: Promise<void> = Promise.resolve();

  constructor(private readonly feed: EditorFeed) {
    this.holidays = new HolidayRegionPicker(feed, () => this.redrawDays());
  }

  /** Read the service's dates and, in diff mode, the reference's. */
  async load(service_id: string): Promise<void> {
    const { feed } = this;
    const at = ++this.loads;
    const [live, reference, dates] = await Promise.all([
      feed.serviceCalendar(),
      pageDiffOn() && feed.referenceOpen
        ? guardDiffRead(feed.serviceCalendar('reference'))
        : null,
      diffEntries('calendar_dates'),
      loadDiff('calendar', [service_id]),
    ]);
    // A slower, older read must not replace a newer one.
    if (at < this.loaded) {
      return;
    }
    this.loaded = at;
    this.model = daysModel(
      live,
      reference,
      [...(dates ?? [])]
        .filter(
          ([key]) =>
            key !== service_id && calendarDateKeyService(key) === service_id
        )
        .sort(([a], [b]) => (a < b ? -1 : 1)),
      service_id
    );
    if (this.id !== service_id || this.generation !== feed.feedGeneration) {
      this.id = service_id;
      this.generation = feed.feedGeneration;
      const { days, span } = this.model;
      this.month = openingMonth(days, span, todayDay());
      this.cursor = null;
      this.picking = null;
    }
  }

  private need(): DaysModel {
    if (!this.model) {
      throw new Error('[ServiceDaysView] drawn before load()');
    }
    return this.model;
  }

  // ===== The days =====

  render(): string {
    return `<div class="space-y-3" data-service-days ${rowIssuesSlotAttrs(GTFS_TABLES.CALENDAR_DATES, this.id)}>${this.daysHtml()}</div>`;
  }

  /** Wire the `render` under `container`, and load the holidays. */
  mount(container: HTMLElement): void {
    const root = container.querySelector<HTMLElement>('[data-service-days]');
    if (!root) {
      return;
    }
    this.daysRoot = root;
    // The page stays on screen while the next service's loads.
    const { id } = this;
    root.addEventListener('click', (event) => this.onDaysClick(event, id));
    root.addEventListener('keydown', (event) => this.onKeydown(event));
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
      ${this.renderOldPattern()}
      ${this.renderChangedDates()}
      ${say(
        `${this.runsSentence(type)}${
          outside > 0
            ? ` <strong class="font-semibold">${escapeHtml(t('svc.addedOutside', { count: outside }))}</strong>`
            : ''
        }`,
        'data-service-runs'
      )}
      ${say(escapeHtml(t('svc.selectDay')), '', 'text-xs opacity-70')}
      <div class="@container/card card bg-base-100 shadow-lg"><div class="card-body block space-y-4 p-4 max-sm:px-1 max-sm:py-2 @max-[20rem]/card:px-1">
        ${renderMonthNav(this.month, this.bounds(), 'centered')}
        ${this.renderBounds()}
        ${this.renderDateIssues()}
        ${this.renderGrid()}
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
        ? t(
            this.need().datesDiff.length > 0
              ? 'svc.sameDaysOtherRows'
              : 'svc.sameAsReference'
          )
        : [
            gained > 0 ? t('diff.serviceDates.runs', { count: gained }) : '',
            lost > 0 ? t('diff.serviceDates.stopped', { count: lost }) : '',
          ]
            .filter(Boolean)
            .join(', ');
    const { cursor, month } = this;
    const from =
      cursor !== null && monthStart(cursor) === month ? cursor : null;
    return `<div class="flex flex-wrap items-center gap-2 rounded border border-warning/60 bg-warning/10 px-3 py-2 text-sm" data-service-day-changes>
      <span class="flex-1 basis-48">${escapeHtml(text)}</span>
      ${renderChangeSteps(days, month, from)}
    </div>`;
  }

  /** Every added or removed date that differs, each with its revert. */
  private renderChangedDates(): string {
    const { datesDiff } = this.need();
    if (datesDiff.length === 0) {
      return '';
    }
    const actions = {
      added: 'remove',
      changed: 'revert',
      removed: 'restore',
    } as const;
    const items = datesDiff.map(([key, { kind, formatting }]) => {
      const date = key.slice(this.id.length + 1).replace(/#\d+$/, '');
      return `<li class="flex items-center gap-1">${diffDot(kind, formatting)}<span${kind === 'removed' ? ' class="line-through opacity-60"' : ''}>${escapeHtml(formatGtfsDateWithWeekday(date))}</span>${diffRowRevertButton('calendar_dates', key, actions[kind])}</li>`;
    });
    return `<div class="space-y-1 px-1 text-xs" data-service-changed-dates>
      <p>${escapeHtml(t('svc.changedDates'))}</p>
      <ul class="flex flex-wrap gap-x-4 gap-y-1">${items.join('')}</ul>
    </div>`;
  }

  private calendarRow(): FeedRow | null {
    return this.feed.byKey('calendar', this.id);
  }

  /** The reference's weekdays, struck, when they are others than now. */
  private renderOldPattern(): string {
    const calendar = this.calendarRow();
    const diffs = WEEKDAY_COLUMNS.map((day) =>
      fieldDiff('calendar', this.id, day)
    );
    if (!calendar || !diffs.some((diff) => diff && !diff.formatting)) {
      return '';
    }
    const old = WEEKDAY_COLUMNS.flatMap((day, i) =>
      Number(diffs[i] ? diffs[i].old : calendar[day]) === 1 ? [i] : []
    );
    return diffOldValueHtml(
      old.length === 0 ? t('svc.noWeekdays') : weekdaysWords(old, 'short'),
      {
        prefix: t('svc.weekdaysWere'),
        revert: {
          table: 'calendar',
          key: this.id,
          field: WEEKDAY_COLUMNS.filter((_, i) => diffs[i]),
          title: t('svc.revertWeekdays'),
        },
      }
    );
  }

  /**
   * The start and end date, each a button after which a day is picked. A
   * service of `calendar_dates` alone has neither.
   */
  private renderBounds(): string {
    const calendar = this.calendarRow();
    if (!calendar) {
      return `<p class="text-xs opacity-70">${tHtml('svc.noCalendarRow')}</p>`;
    }
    const bound = (field: Bound, label: string) => {
      const value = String(calendar[field] ?? '');
      const diff = fieldDiff('calendar', this.id, field);
      const { marker, fieldClass } = fieldIssueMarker(
        GTFS_TABLES.CALENDAR,
        this.id,
        field
      );
      const on = this.picking === field;
      const old =
        diff && diff.old !== null
          ? diffOldValueHtml(
              diff.formatting ? diff.old : formatGtfsDateWithWeekday(diff.old),
              {
                now: diff.formatting ? value : undefined,
                revert: { table: 'calendar', key: this.id, field },
              }
            )
          : '';
      return `<div><div class="flex items-center gap-1">
        <button type="button" class="btn btn-sm h-auto min-h-8 shrink flex-wrap justify-start gap-y-0 py-1 ${on ? 'btn-primary' : `btn-outline ${fieldClass}`}" data-cal="pick" data-value="${field}" data-focus="pick-${field}" aria-pressed="${on}"><span class="font-normal">${escapeHtml(label)}</span> ${escapeHtml(value === '' ? t('svc.notSet') : formatGtfsDateWithWeekday(value))}</button>${marker}${diff ? diffDot(diff.state, diff.formatting) : ''}
      </div>${old}</div>`;
    };
    const markers = WEEKDAY_COLUMNS.map(
      (day) => fieldIssueMarker(GTFS_TABLES.CALENDAR, this.id, day).marker
    ).join('');
    return `<div class="space-y-2">
      <div class="flex flex-wrap items-start gap-2">
        ${bound('start_date', t('svc.changeStart'))}
        ${bound('end_date', t('svc.changeEnd'))}
        ${markers === '' ? '' : `<span class="flex items-center gap-1 text-sm">${escapeHtml(t('svc.weekdays'))}${markers}</span>`}
      </div>
      ${
        this.picking
          ? `<p class="flex flex-wrap items-center gap-2 text-sm" role="status">${escapeHtml(t(this.picking === 'start_date' ? 'svc.pickStart' : 'svc.pickEnd'))}
        <button type="button" class="btn btn-xs" data-cal="cancel" data-focus="cancel">${escapeHtml(t('common.cancel'))}</button></p>`
          : ''
      }
    </div>`;
  }

  /** The dates with Check issues, each a step to its day. */
  private renderDateIssues(): string {
    const dates = [...getServiceDateIssues(this.id)];
    if (dates.length === 0) {
      return '';
    }
    const items = dates.slice(0, NAMED_DATES).map(([date, issues]) => {
      const day = parseDay(date);
      const name = escapeHtml(
        date === '' ? t('svc.notSet') : formatGtfsDateWithWeekday(date)
      );
      const step =
        day === null
          ? `<span>${name}</span>`
          : `<button type="button" class="link" data-cal="date" data-value="${day}" data-focus="issue-${day}">${name}</button>`;
      return `<li class="flex items-center gap-1">${step}${markIssues(issues).marker}</li>`;
    });
    const more = dates.length - items.length;
    return `<div class="space-y-1 text-xs" data-service-date-issues>
      <p>${escapeHtml(t('svc.issueDates'))}</p>
      <ul class="flex flex-wrap gap-x-4 gap-y-1">${items.join('')}${
        more > 0
          ? `<li>${escapeHtml(t('svc.issueDatesMore', { count: more }))}</li>`
          : ''
      }</ul>
    </div>`;
  }

  /** Dates the months can be turned to. */
  private bounds(): DateRange {
    const today = todayDay();
    const span = this.need().span ?? { first: today, last: today };
    return {
      first: epochDay(
        `${yearOf(Math.min(span.first, today)) - YEARS_AROUND}0101`
      ),
      last: epochDay(
        `${yearOf(Math.max(span.last, today)) + YEARS_AROUND}1231`
      ),
    };
  }

  private renderGrid(): string {
    const { month } = this;
    const today = todayDay();
    const issues = getServiceDateIssues(this.id);
    const tabStop =
      [this.cursor, today].find(
        (day) => day !== null && monthStart(day) === month
      ) ?? month;
    return renderMonth(month, {
      today,
      tabStop,
      weekday: (weekday, name) => this.weekday(weekday, name),
      cell: (day) => this.cell(day, issues.get(gtfsDateOfDay(day)) ?? []),
    });
  }

  /** A weekday over its days: a switch of the weekly pattern. */
  private weekday(weekday: number, name: string): string {
    const day = WEEKDAY_COLUMNS[(weekday + 6) % 7];
    const on = Number(this.calendarRow()?.[day]) === 1;
    const diff = fieldDiff('calendar', this.id, day);
    const title = t(on ? 'svc.weekdayOff' : 'svc.weekdayOn', {
      day: weekdayName(weekday, 'long'),
    });
    return `<button type="button" class="btn btn-xs min-w-0 gap-0.5 px-0 ${on ? 'btn-primary' : 'btn-outline border-base-content/25'}" data-cal="weekday" data-value="${day}" data-focus="weekday-${day}" aria-pressed="${on}" aria-label="${escapeHtml(weekdayName(weekday, 'long'))}" title="${escapeHtml(title)}">${diff ? diffDot(diff.state, diff.formatting) : ''}${escapeHtml(name)}</button>`;
  }

  private cell(day: EpochDay, issues: RowIssue[]): DayCell {
    const { service, changes } = this.need();
    const pattern = hasPattern(service);
    const inPattern = patternRunsOn(service, day);
    const runs = serviceRunsOn(service, day);
    const lines: string[] = [];
    const spoken: string[] = [];
    let tone: CellTone = 'none';
    const say = (word: string, icon: string, words: string) => {
      lines.push(
        `<span class="flex items-center gap-0.5 text-[9px] font-semibold tracking-tighter @min-[380px]/month:text-[length:inherit] @min-[440px]/month:tracking-normal">${icon}<span class="min-w-0 ${HIDE_NARROW}">${escapeHtml(word)}</span></span>`
      );
      spoken.push(words);
    };
    if (runs && pattern && !inPattern) {
      tone = 'added';
      say(
        t('svc.cell.added'),
        renderTriangleIcon(
          'size-2.5 shrink-0 -rotate-90 text-success hidden @min-[760px]/month:block @max-[300px]/month:block'
        ),
        t('svc.say.added')
      );
    } else if (runs) {
      tone = 'runs';
      spoken.push(t('svc.cell.runs'));
    } else if (inPattern) {
      tone = 'removed';
      say(
        t('svc.cell.removed'),
        renderTriangleIcon(
          'size-2.5 shrink-0 rotate-90 text-error hidden @min-[760px]/month:block @max-[300px]/month:block'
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
      for (const [at, field, word, short, action] of [
        [
          service!.first,
          'start_date',
          t('svc.cell.starts'),
          t('svc.cell.startsShort'),
          t('svc.changeStart'),
        ],
        [
          service!.last,
          'end_date',
          t('svc.cell.ends'),
          t('svc.cell.endsShort'),
          t('svc.changeEnd'),
        ],
      ] as const) {
        if (day === at) {
          lines.push(
            `<span class="block w-fit font-semibold underline decoration-dotted" data-bound="${field}"${this.picking ? '' : ` title="${escapeHtml(action)}"`}>${bySize(escapeHtml(word), escapeHtml(short), 'narrow')}</span>`
          );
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
    if (issues.length > 0) {
      const { badgeClass } = markIssues(issues);
      lines.push(
        `<span class="badge badge-xs ${badgeClass}" aria-hidden="true">!</span>`
      );
      spoken.push(t('svc.say.issue'));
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
      hint: this.picking
        ? undefined
        : t(runs ? 'svc.clickRemove' : 'svc.clickAdd'),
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

  // ===== Events on the days =====

  private onDaysClick(event: MouseEvent, id: string): void {
    const target = event.target as Element;
    const cell = target.closest<HTMLElement>('[data-day]');
    if (cell) {
      const day = Number(cell.dataset.day);
      const bound = target.closest<HTMLElement>('[data-bound]')?.dataset.bound;
      if (this.picking) {
        this.setBound(id, this.picking, day);
      } else if (bound) {
        this.pick(bound as Bound);
      } else {
        this.toggleDay(id, day);
      }
      return;
    }
    const button = target.closest<HTMLButtonElement>('button[data-cal]');
    if (!button || button.disabled) {
      return;
    }
    const value = Number(button.dataset.value);
    switch (button.dataset.cal) {
      case 'weekday':
        this.toggleWeekday(id, button.dataset.value as Weekday);
        return;
      case 'pick': {
        const bound = button.dataset.value as Bound;
        this.pick(this.picking === bound ? null : bound);
        return;
      }
      case 'cancel':
        this.pick(null);
        return;
      case 'step':
        this.goTo(monthStart(this.month, value));
        return;
      case 'today':
        this.goTo(todayDay());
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
    if (event.key === 'Escape' && this.picking) {
      event.preventDefault();
      event.stopPropagation();
      this.pick(null);
      return;
    }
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

  /** Let the next selected day be the start or end, from the one it has. */
  private pick(bound: Bound | null): void {
    const was = this.picking;
    this.picking = bound;
    const at = bound && parseDay(this.calendarRow()?.[bound]);
    if (at) {
      this.goTo(at);
    } else {
      this.redrawDays();
    }
    this.daysRoot
      ?.querySelector<HTMLElement>(`[data-focus="pick-${bound ?? was}"]`)
      ?.focus({ preventScroll: true });
    if (at) {
      this.daysRoot
        ?.querySelector(`[data-day="${at}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    }
  }

  private setBound(id: string, field: Bound, day: EpochDay): void {
    const start = field === 'start_date';
    this.write(id, async () => {
      const calendar = this.feed.byKey('calendar', id);
      if (!calendar) {
        throw new Error('no calendar row to set a date of');
      }
      const other = parseDay(calendar[start ? 'end_date' : 'start_date']);
      if (other !== null && (start ? day > other : day < other)) {
        notify.error(
          t(start ? 'svc.startAfterEnd' : 'svc.endBeforeStart', {
            date: dateWords(other),
          })
        );
        return;
      }
      this.picking = null;
      this.cursor = day;
      const op = updateOp('calendar', calendar, {
        [field]: gtfsDateOfDay(day),
      });
      if (!op) {
        this.redrawDays();
        return;
      }
      await this.feed.apply(
        [op],
        t(start ? 'svc.startLabel' : 'svc.endLabel', {
          id,
          date: dateWords(day),
        })
      );
      console.log(`[ServiceDaysView] ${id} ${field} is ${gtfsDateOfDay(day)}`);
    });
  }

  /** Switch a weekday of the pattern, with a `calendar` row if it has none. */
  private toggleWeekday(id: string, weekday: Weekday): void {
    this.write(id, async (_service, rows) => {
      const calendar = this.feed.byKey('calendar', id);
      const op = calendar
        ? updateOp('calendar', calendar, {
            [weekday]: Number(calendar[weekday]) === 1 ? '0' : '1',
          })
        : await this.newCalendarRow(id, weekday, rows);
      if (op) {
        await this.feed.apply([op]);
        console.log(`[ServiceDaysView] ${id} ${weekday} switched`);
      }
    });
  }

  /** From the first to the last date listed, or without any the default. */
  private async newCalendarRow(
    service_id: string,
    weekday: Weekday,
    rows: readonly FeedRow[]
  ): Promise<SingleGTFSPatch> {
    const dates = rows.map((row) => String(row.date)).sort();
    const range =
      dates.length > 0
        ? { start: dates[0], end: dates[dates.length - 1] }
        : defaultServiceRange(this.feed, await feedServiceWindow(this.feed));
    return insertOp('calendar', {
      service_id,
      ...Object.fromEntries(
        WEEKDAY_COLUMNS.map((day) => [day, day === weekday ? '1' : '0'])
      ),
      start_date: range.start,
      end_date: range.end,
    });
  }

  private toggleDay(id: string, day: EpochDay): void {
    this.cursor = day;
    this.write(id, async (service, rows) => {
      const runs = !serviceRunsOn(service, day);
      await this.feed.apply(
        setDayOps(id, service, rows, day, runs),
        t(runs ? 'svc.addDayLabel' : 'svc.removeDayLabel', {
          id,
          date: dateWords(day),
        })
      );
      console.log(
        `[ServiceDaysView] ${id} ${runs ? 'active' : 'inactive'} on ${gtfsDateOfDay(day)}`
      );
    });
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

  /** The public holidays on `day`, '' for none or while they load. */
  private holidayNames(day: EpochDay): string {
    return [...new Set(this.holidays.on(day).map(({ name }) => name))].join(
      ', '
    );
  }
}
