/**
 * Service Days Controller Module
 * Handles editing of GTFS calendar patterns and calendar exceptions
 * Provides auto-save functionality for service day modifications
 */

import type { Calendar, CalendarDates } from '../types/gtfs-entities';
import type { EditorFeed, FeedRow } from '../feed/editor-feed';
import { insertOp, updateOp } from '../feed/patch-build';
import { GTFSSchemas, GTFS_TABLES } from '../types/gtfs';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { formatGtfsDateWithWeekday, fromInputValue } from '../utils/gtfs-date';
import {
  installEditableTableHandlers,
  renderEditableTable,
  type EditableTableConfig,
  type EditableTableDeps,
} from './editable-table';
import {
  renderInlineEditableField,
  readOnlyValueClass,
  renderInlineEntityFields,
} from '../utils/inline-editable-field';
import {
  generateFieldConfigsFromSchema,
  renderFieldLabel,
} from '../utils/field-component';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { fieldIssueMarker, rowIssuesSlotAttrs } from './feed-issues';
import {
  DAYS_OF_WEEK,
  renderWeekdayToggles,
  setWeekdayToggle,
} from '../utils/weekday-toggles';
import { defaultServiceRange } from '../utils/default-values';
import { CONFIG } from '../config';
import { t, tHtml } from '../i18n/messages';
import { fieldDiff, loadDiff } from './page-diff';
import { diffDot, diffOldValueHtml } from '../utils/diff-field';
import { weekdaysWords } from '../utils/calendar-words';
import { WEEKDAY_COLUMNS } from '../utils/service-calendar';
import { isRedundantException } from '../utils/redundant-exceptions';
import { epochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import { ServiceDaysView } from './service-days-view';

/**
 * ServiceDaysController - Manages GTFS calendar and calendar_dates editing
 *
 * This controller provides inline editing capabilities for:
 * - Weekly service patterns (calendar.txt)
 * - Service exceptions (calendar_dates.txt), as lists and as days of a
 *   calendar (`ServiceDaysView`)
 * - Auto-save functionality following existing patterns
 *
 * Follows the Enhanced GTFS Object pattern and FAIL HARD error handling policy.
 */
export class ServiceDaysController {
  private savingIndicators: Set<string> = new Set();

  private readonly days: ServiceDaysView;

  constructor(private readonly feed: EditorFeed) {
    this.days = new ServiceDaysView(
      feed,
      (service_id) => void this.redrawHolidayNames(service_id)
    );
  }

  private calendarRow(service_id: string): Calendar | null {
    return this.feed.byKey('calendar', service_id) as Calendar | null;
  }

  private async exceptionsFor(service_id: string): Promise<CalendarDates[]> {
    return (await this.feed.find(
      'calendar_dates',
      'service_id',
      service_id
    )) as unknown as CalendarDates[];
  }

  // ===== PUBLIC RENDERING METHODS =====

  /** Read what `renderDays` draws. Call before the render methods. */
  loadDays(service_id: string): Promise<void> {
    return this.days.load(service_id);
  }

  /** The service's id, weekly pattern and date range. */
  async renderServiceEditor(service_id: string): Promise<string> {
    try {
      return await this.renderServiceEditorHTML(
        service_id,
        this.calendarRow(service_id)
      );
    } catch (error) {
      console.error('Error rendering service editor:', error);
      return this.renderErrorHTML(t('svc.loadFailed'));
    }
  }

  /** The calendar of the days the service runs. */
  renderDays(): string {
    return this.days.renderDays();
  }

  /** The service's exceptions, with the holidays to exclude. */
  async renderExceptionsEditor(
    service_id: string,
    exceptions: readonly FeedRow[]
  ): Promise<string> {
    return `
      <div class="exceptions bg-base-200/50 p-4 rounded-lg max-sm:p-2 [&_.editable-cell]:whitespace-normal">
        <h4 class="text-sm font-semibold mb-2 text-base-content/80">${t('svc.exceptions')}</h4>
        ${await this.renderExceptions(
          service_id,
          this.calendarRow(service_id),
          exceptions as unknown as CalendarDates[]
        )}
      </div>`;
  }

  /** Wire the service page drawn in `container`. */
  addEventListeners(container: HTMLElement): void {
    this.days.mountDays(container);
    const exceptions = container.querySelector<HTMLElement>(
      '[data-service-exceptions]'
    );
    if (exceptions) {
      this.days.mountExceptions(exceptions);
    }
  }

  // ===== PUBLIC EDITING METHODS =====

  /**
   * Toggle a day of the week for a service
   *
   * @param service_id - GTFS service identifier
   * @param dayKey - Day key (sunday, monday, etc.)
   */
  async toggleDay(service_id: string, dayKey: string): Promise<void> {
    try {
      this.showSavingIndicator(`day-${dayKey}-${service_id}`);

      // Get current calendar entry
      const calendar = this.calendarRow(service_id);

      if (!calendar) {
        // Derive date range from existing calendar_dates, fall back to the
        // default service range
        const existingDates = await this.exceptionsFor(service_id);
        let startDate: string;
        let endDate: string;
        if (existingDates.length > 0) {
          const sorted = existingDates.map((e) => e.date).sort();
          startDate = sorted[0];
          endDate = sorted[sorted.length - 1];
        } else {
          const range = defaultServiceRange(this.feed);
          startDate = range.start;
          endDate = range.end;
        }

        const created: Record<string, string> = {
          service_id,
          monday: '0',
          tuesday: '0',
          wednesday: '0',
          thursday: '0',
          friday: '0',
          saturday: '0',
          sunday: '0',
          start_date: startDate,
          end_date: endDate,
        };
        created[dayKey] = '1';
        await this.feed.apply([insertOp('calendar', created)]);
        // The service just gained a date range, which both the range editor
        // and the holidays checkbox render from.
        await this.refreshDateRangeDisplay(service_id);
        await this.refreshExceptionsDisplay(service_id);
      } else {
        // Toggle the day - handle both string and number values from database
        const currentValue = Number(
          (calendar as Record<string, unknown>)[dayKey]
        );
        const newValue = currentValue === 1 ? 0 : 1;

        await this.feed.apply([
          updateOp('calendar', calendar, { [dayKey]: newValue }),
        ]);
      }

      this.showSaveSuccess(`day-${dayKey}-${service_id}`);

      // Update button UI immediately to reflect new state
      this.updateDayButtonUI(service_id, dayKey);
    } catch (error) {
      console.error(`Failed to toggle ${dayKey}:`, error);
      this.showSaveError(
        `day-${dayKey}-${service_id}`,
        t('svc.dayFailed', { day: dayKey })
      );
    }
  }

  /**
   * Add a service exception
   *
   * @param service_id - GTFS service identifier
   * @param date - Date in YYYY-MM-DD format
   * @param exception_type - 1 for add service, 2 for remove service
   */
  async addException(
    service_id: string,
    date: string,
    exception_type: 1 | 2
  ): Promise<void> {
    try {
      this.showSavingIndicator('exceptions');

      const gtfsDate = fromInputValue(date);

      const existingRecord =
        (await this.exceptionsFor(service_id)).find(
          (e) => e.date === gtfsDate
        ) ?? null;

      if (existingRecord) {
        if (Number(existingRecord.exception_type) === exception_type) {
          // Already the correct type, no-op
          this.showSaveSuccess('exceptions');
          return;
        }
        // Different type, update in place
        await this.feed.apply([
          updateOp('calendar_dates', existingRecord, { exception_type }),
        ]);
        this.showSaveSuccess('exceptions');
        console.log(
          `[ServiceDaysController] Updated exception for service ${service_id} on ${gtfsDate} (type ${existingRecord.exception_type} -> ${exception_type})`
        );
      } else {
        const exceptionData: CalendarDates = {
          service_id,
          date: gtfsDate,
          exception_type,
        };
        await this.feed.apply([insertOp('calendar_dates', exceptionData)]);
        this.showSaveSuccess('exceptions');
        console.log(
          `[ServiceDaysController] Added exception for service ${service_id} on ${gtfsDate} (type ${exception_type})`
        );
      }
    } catch (error) {
      console.error('Failed to add exception:', error);
      this.showSaveError('exceptions', t('svc.addExceptionFailed'));
    }
  }

  // ===== PRIVATE HELPER METHODS =====

  /**
   * Render the main service editor HTML
   */
  private async renderServiceEditorHTML(
    service_id: string,
    calendar: Calendar | null
  ): Promise<string> {
    // The weekday toggles read the row's diff synchronously.
    await loadDiff('calendar', [service_id]);
    const serviceIdHTML = await this.renderServiceId(service_id, calendar);
    const weeklyPatternHTML = this.renderWeeklyPattern(service_id, calendar);
    const dateRangeHTML = await this.renderDateRange(service_id, calendar);
    return `
      <div class="service-days-editor bg-base-200/50 p-4 rounded-lg">
        <div class="space-y-4">
          <div class="max-w-md">${serviceIdHTML}</div>

          <!-- Weekly Pattern -->
          <div class="weekly-pattern">
            <h4 class="text-sm font-semibold mb-2 text-base-content/80">${t('svc.weeklyPattern')}</h4>
            ${weeklyPatternHTML}
          </div>

          <!-- Date Range -->
          <div class="date-range" id="service-date-range-${escapeHtml(service_id)}">
            <h4 class="text-sm font-semibold mb-2 text-base-content/80">${t('svc.dateRange')}</h4>
            ${dateRangeHTML}
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Render weekly day pattern toggles
   */
  private renderWeeklyPattern(
    service_id: string,
    calendar: Calendar | null
  ): string {
    // Handle both string and number values from database
    const active = new Set<string>(
      DAYS_OF_WEEK.filter(
        ({ key }) =>
          calendar && Number((calendar as Record<string, unknown>)[key]) === 1
      ).map(({ key }) => key)
    );
    const toggles = renderWeekdayToggles(
      active,
      (key) =>
        `data-service-id="${escapeHtml(service_id)}" onclick="window.gtfsEditor.serviceDaysController.toggleDay(this.dataset.serviceId, '${key}')"`,
      (key) => {
        const diff = fieldDiff('calendar', service_id, key);
        return `
        ${diff ? diffDot(diff.state, diff.formatting) : ''}
        <span class="saving-indicator" id="saving-day-${key}-${escapeHtml(service_id)}" style="display: none;">
          <span class="loading loading-spinner loading-xs"></span>
        </span>
      `;
      }
    );
    return toggles + this.renderOldWeekdays(service_id, calendar);
  }

  /** The reference's weekdays, struck, when they are others than now. */
  private renderOldWeekdays(
    service_id: string,
    calendar: Calendar | null
  ): string {
    const diffs = WEEKDAY_COLUMNS.map((day) =>
      fieldDiff('calendar', service_id, day)
    );
    const changed = WEEKDAY_COLUMNS.filter((_, i) => diffs[i]);
    if (!calendar || !diffs.some((diff) => diff && !diff.formatting)) {
      return '';
    }
    const old = WEEKDAY_COLUMNS.flatMap((day, i) =>
      Number(diffs[i] ? diffs[i].old : calendar[day]) === 1 ? [i] : []
    );
    return diffOldValueHtml(
      old.length === 0 ? t('svc.noWeekdays') : weekdaysWords(old, 'short'),
      {
        revert: {
          table: 'calendar',
          key: service_id,
          field: changed,
          title: t('svc.revertWeekdays'),
        },
      }
    );
  }

  /**
   * The service_id field, as a rename trigger.
   *
   * The rename cascade starts from the calendar.txt row, so a service that
   * lives only in calendar_dates.txt shows its ID read-only.
   */
  private async renderServiceId(
    service_id: string,
    calendar: Calendar | null
  ): Promise<string> {
    const config = generateFieldConfigsFromSchema(
      GTFSSchemas[GTFS_TABLES.CALENDAR],
      { service_id },
      GTFS_TABLES.CALENDAR
    ).find((c) => c.field === 'service_id');
    if (!config) {
      throw new Error('[ServiceDaysController] calendar has no service_id');
    }

    if (calendar) {
      return renderInlineEditableField({ ...config, recordId: service_id });
    }

    console.log(
      `[ServiceDaysController] ${service_id} has no calendar.txt row, so its service_id renders read-only`
    );
    // Issues on the service still key on calendar.txt; the slot lets a pass
    // that changes them redraw the page.
    const { marker, fieldClass } = fieldIssueMarker(
      GTFS_TABLES.CALENDAR,
      service_id,
      'service_id'
    );
    const label = marker
      ? `<div class="flex items-center gap-1">${renderFieldLabel(config)}${marker}</div>`
      : renderFieldLabel(config);
    return `
      <fieldset class="fieldset isolate" ${rowIssuesSlotAttrs(GTFS_TABLES.CALENDAR, service_id)}>
        ${label}
        <span
          class="${readOnlyValueClass(fieldClass)}"
          title="${t('svc.renameNeedsRow')}"
        >${escapeHtml(service_id)}</span>
      </fieldset>
    `;
  }

  /**
   * Start and end date, as the entity fields every other page uses, side by
   * side where there is room.
   *
   * A service with no calendar.txt row has no range of its own to edit, and a
   * field editor has no row to write to, so it says so instead.
   */
  private async renderDateRange(
    service_id: string,
    calendar: Calendar | null
  ): Promise<string> {
    if (!calendar) {
      return `
        <div class="text-xs text-base-content/60">
          ${tHtml('svc.noCalendarRow')}
        </div>
      `;
    }

    const fieldsHtml = await renderInlineEntityFields(
      GTFS_TABLES.CALENDAR,
      calendar as unknown as Record<string, string | number | undefined>,
      service_id,
      [...DAYS_OF_WEEK.map((day) => day.key), 'service_id']
    );
    return `<div class="@container/range"><div class="@min-[400px]/range:[&>div]:grid @min-[400px]/range:[&>div]:grid-cols-2 @min-[400px]/range:[&>div]:items-start @min-[400px]/range:[&>div]:gap-3 @min-[400px]/range:[&>div]:space-y-0 [&_.divider]:col-span-full">${fieldsHtml}</div></div>`;
  }

  /**
   * The exceptions, split by what they do: one list of dates that add service,
   * one of dates that remove it. The heading carries the meaning, so no row
   * needs a badge.
   */
  private async renderExceptions(
    service_id: string,
    calendar: Calendar | null,
    exceptions: CalendarDates[]
  ): Promise<string> {
    const byDate = (a: CalendarDates, b: CalendarDates) =>
      String(a.date).localeCompare(String(b.date));
    const added = exceptions
      .filter((e) => Number(e.exception_type) === 1)
      .sort(byDate);
    const removed = exceptions
      .filter((e) => Number(e.exception_type) === 2)
      .sort(byDate);

    const addedHTML = this.foldLong(
      'added',
      added.length,
      t('svc.added'),
      await this.renderExceptionTable(service_id, calendar, 1, added)
    );
    const removedHTML = this.foldLong(
      'removed',
      removed.length,
      t('svc.removed'),
      await this.renderExceptionTable(service_id, calendar, 2, removed)
    );

    return `
      <div id="service-exceptions-${escapeHtml(service_id)}" class="space-y-4" data-service-exceptions>
        <div class="saving-indicator" id="saving-exceptions" style="display: none;">
          <span class="loading loading-spinner loading-xs"></span>
        </div>
        ${addedHTML}
        ${removedHTML}
        ${this.days.renderHolidays()}
      </div>
    `;
  }

  /**
   * A list under its heading, folded when it is long. One with differences
   * from the reference stays open: they are never hidden (ADR 0001).
   */
  private foldLong(
    key: string,
    count: number,
    title: string,
    table: string
  ): string {
    const heading = 'text-xs font-semibold text-base-content/70';
    if (count <= CONFIG.SERVICE_EXCEPTIONS_SHOWN) {
      return `<div class="space-y-1"><h5 class="${heading}">${title}</h5>${table}</div>`;
    }
    const open = this.days.isOpen(key) || table.includes('data-diff-dot');
    return `<details data-open="${key}"${open ? ' open' : ''}>
      <summary class="w-fit cursor-pointer ${heading}" data-focus="exceptions-${key}">${title}, ${t('cal.dates', { count })}</summary>
      ${table}
    </details>`;
  }

  /**
   * One exception list as an editable table over `calendar_dates`.
   *
   * Only the date is a column: the service and the exception type are what the
   * list is, so they ride along as fixed values on every row it inserts. The
   * insert itself goes through `addException`, which reconciles a date that is
   * already in the other list instead of colliding with it.
   */
  private async renderExceptionTable(
    service_id: string,
    calendar: Calendar | null,
    exception_type: 1 | 2,
    rows: CalendarDates[]
  ): Promise<string> {
    const deps: EditableTableDeps = { feed: this.feed };
    const config: EditableTableConfig = {
      instanceId: `calendar-dates-${exception_type}-${service_id}`,
      tableName: GTFS_TABLES.CALENDAR_DATES,
      fields: ['date'],
      rows: rows as unknown as Record<string, unknown>[],
      deps,
      columnOverrides: {
        date: {
          format: (value) => {
            const date = String(value ?? '');
            if (!/^\d{8}$/.test(date)) {
              return date;
            }
            const name = this.days.holidayNames(epochDay(date));
            const redundant =
              calendar &&
              isRedundantException(
                calendar as unknown as Record<string, string>,
                { date, exception_type: String(exception_type) }
              );
            return [
              formatGtfsDateWithWeekday(date),
              name ? ` - ${name}` : '',
              redundant
                ? ` (${t(exception_type === 1 ? 'svc.alreadyInPattern' : 'svc.notInPattern')})`
                : '',
            ].join('');
          },
        },
      },
      fixedValues: { service_id, exception_type },
      emptyMessage:
        exception_type === 1 ? t('svc.noAdded') : t('svc.noRemoved'),
      insertRow: async (record) => {
        const date = fromInputValue(String(record.date ?? ''));
        if (!/^\d{8}$/.test(date)) {
          return t('svc.enterDate');
        }
        await this.addException(service_id, date, exception_type);
        return null;
      },
      onInsert: () => void this.refreshExceptionsDisplay(service_id),
      onDelete: () => void this.refreshExceptionsDisplay(service_id),
      onRowsChanged: () => void this.refreshExceptionsDisplay(service_id),
    };

    // Re-registered on every render, so the handlers always hold the rows on
    // screen. The instance outlives the panel, but its cells do not.
    installEditableTableHandlers(config);
    return renderEditableTable(config);
  }

  /**
   * Re-render the date range section after the calendar row appears.
   */
  private async refreshDateRangeDisplay(service_id: string): Promise<void> {
    const container = document.getElementById(
      `service-date-range-${service_id}`
    );
    if (!container) {
      return;
    }
    const calendar = this.calendarRow(service_id);
    container.innerHTML = `
      <h4 class="text-sm font-semibold mb-2 text-base-content/80">${t('svc.dateRange')}</h4>
      ${await this.renderDateRange(service_id, calendar)}
    `;
  }

  /**
   * Refresh exceptions display after changes
   */
  async refreshExceptionsDisplay(service_id: string): Promise<void> {
    try {
      const calendar = this.calendarRow(service_id);
      const exceptions = await this.exceptionsFor(service_id);
      const container = document.getElementById(
        `service-exceptions-${service_id}`
      );
      if (container) {
        container.outerHTML = await this.renderExceptions(
          service_id,
          calendar,
          exceptions
        );
        const drawn = document.getElementById(
          `service-exceptions-${service_id}`
        );
        if (drawn) {
          this.days.mountExceptions(drawn);
        }
      }
    } catch (error) {
      console.error(
        '[ServiceDaysController] Failed to refresh exceptions display:',
        error
      );
    }
  }

  /**
   * Draw the lists again with the names of the holidays that came or changed,
   * unless a date in them is being typed.
   */
  private async redrawHolidayNames(service_id: string): Promise<void> {
    const container = document.getElementById(
      `service-exceptions-${service_id}`
    );
    const active = document.activeElement as HTMLElement | null;
    const within = container?.contains(active) ? active : null;
    if (within instanceof HTMLInputElement) {
      return;
    }
    const focus = within?.dataset.focus;
    await this.refreshExceptionsDisplay(service_id);
    if (focus !== undefined) {
      document
        .querySelector<HTMLElement>(
          `[data-service-exceptions] [data-focus="${CSS.escape(focus)}"]`
        )
        ?.focus({ preventScroll: true });
    }
  }

  /**
   * Update day button UI to reflect current database state
   */
  private async updateDayButtonUI(
    service_id: string,
    dayKey: string
  ): Promise<void> {
    try {
      const calendar = this.calendarRow(service_id);

      if (!calendar) {
        return;
      }

      // Get current value from database
      const isActive =
        Number((calendar as Record<string, unknown>)[dayKey]) === 1;

      // Find the button and update its classes
      const button = document.querySelector(
        `button[data-service-id="${CSS.escape(service_id)}"][data-day="${dayKey}"]`
      ) as HTMLButtonElement;

      if (button) {
        setWeekdayToggle(button, isActive);
      }
    } catch (error) {
      console.error(`Failed to update day button UI for ${dayKey}:`, error);
    }
  }

  /**
   * Show saving indicator
   */
  private showSavingIndicator(elementId: string): void {
    this.savingIndicators.add(elementId);
    const indicator = document.getElementById(`saving-${elementId}`);
    if (indicator) {
      indicator.style.display = 'inline-block';
    }
  }

  /**
   * Show save success
   */
  private showSaveSuccess(elementId: string): void {
    this.savingIndicators.delete(elementId);
    const indicator = document.getElementById(`saving-${elementId}`);
    if (indicator) {
      indicator.style.display = 'none';
    }
  }

  /**
   * Show save error
   */
  private showSaveError(elementId: string, message: string): void {
    this.savingIndicators.delete(elementId);
    const indicator = document.getElementById(`saving-${elementId}`);
    if (indicator) {
      indicator.style.display = 'none';
    }
    notify.error(message, { duration: 5000 });
  }

  /**
   * Render error HTML
   */
  private renderErrorHTML(message: string): string {
    return `
      <div class="alert alert-error">
        <span>${message}</span>
      </div>
    `;
  }
}
