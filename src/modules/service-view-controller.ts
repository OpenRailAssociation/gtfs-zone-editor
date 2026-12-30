/**
 * The page of one service: its `service_id` as the fields of any other entity,
 * the calendar of its days (`ServiceDaysView`) and its timetables.
 */

import type { Agency, Routes } from '../types/gtfs';
import type { EditorFeed } from '../feed/editor-feed';
import { normalizeAgencyId } from '../utils/agency-helpers';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import {
  renderRouteReference,
  ROUTE_REF_ROW,
} from '../utils/entity-references';
import { getRouteDisplay } from '../utils/entity-display';
import {
  feedBounds,
  trimOrExtendServices,
  type FeedBounds,
} from '../utils/feed-bounds';
import {
  showOptionPickerModal,
  type OptionPickerItem,
} from 'gtfs-zone-web-common/ui/option-picker';
import { t } from '../i18n/messages';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { diffBadge, diffHeaderActions } from '../utils/diff-field';
import {
  deleteButton,
  entityHeader,
  headerButton,
} from '../utils/entity-header';
import { pageDiffOn } from './page-diff';
import { fieldIssueMarker, rowIssuesSlotAttrs } from './feed-issues';
import type { ListBoxSlots } from './list-box-slots';
import { ServiceDaysView } from './service-days-view';
import { loadServiceData, type ServiceDiff } from './service-timeline';
import { GTFSSchemas, GTFS_TABLES } from '../types/gtfs';
import {
  generateFieldConfigsFromSchema,
  renderFieldLabel,
} from '../utils/field-component';
import {
  readOnlyValueClass,
  renderInlineEntityFields,
} from '../utils/inline-editable-field';
import { WEEKDAY_COLUMNS } from '../utils/service-calendar';

const CREATE_TIMETABLE_BTN = 'create-timetable-btn';
const TRIM_TO_FEED_START_BTN = 'trim-to-feed-start-btn';
const EXTEND_TO_FEED_END_BTN = 'extend-to-feed-end-btn';

/** An arrow against a bar: the feed's start on the left, its end on the right. */
function boundIcon(path: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="${path}" /></svg>`;
}

const TRIM_ICON = boundIcon('M4 5v14M20 12H9m0 0 4-4m-4 4 4 4');
const EXTEND_ICON = boundIcon('M20 5v14M4 12h11m0 0-4-4m4 4-4 4');

export interface ServiceViewDependencies {
  feed: EditorFeed;
  listBoxes: ListBoxSlots;
  onAgencyClick?: (agency_id: string) => void;
  onRouteClick: (route_id: string) => void;
  onTimetableClick: (
    route_id: string,
    service_id: string,
    direction_id?: string
  ) => void;
  onDeleteService?: (service_id: string) => void;
  /** Re-render the page after the service's calendar row is trimmed/extended. */
  onServiceChanged?: (service_id: string) => void;
}

export class ServiceViewController {
  private dependencies: ServiceViewDependencies;
  private readonly days: ServiceDaysView;

  constructor(dependencies: ServiceViewDependencies) {
    this.dependencies = dependencies;
    this.days = new ServiceDaysView(dependencies.feed);
  }

  /**
   * Render comprehensive service view
   */
  async renderServiceView(service_id: string): Promise<string> {
    console.log(
      'ServiceViewController: Rendering service view for:',
      service_id
    );

    try {
      const { feed } = this.dependencies;
      // Asked for together: the worker answers in order and may be validating,
      // so every read that waits for the one before waits for that again.
      const [trips, exceptions, diffs] = await Promise.all([
        feed.find('trips', 'service_id', service_id),
        feed.find('calendar_dates', 'service_id', service_id),
        pageDiffOn() ? loadServiceData(feed, [service_id]) : null,
        this.days.load(service_id),
      ]);
      const calendarDates = exceptions as unknown as {
        date: string;
        exception_type: string;
      }[];
      const diff = diffs?.get(service_id)?.diff;
      // A service may live only in calendar_dates.txt.
      const calendar = feed.byKey('calendar', service_id) ?? { service_id };
      const routes = this.routesOfTrips(trips);
      const agencies = this.getAgenciesForRoutes(routes);

      const tripCountByRoute = new Map<string, number>();
      for (const trip of trips) {
        const rid = trip.route_id;
        tripCountByRoute.set(rid, (tripCountByRoute.get(rid) ?? 0) + 1);
      }

      const agencyNameByNormalizedId = new Map<string, string>();
      for (const agency of agencies) {
        agencyNameByNormalizedId.set(
          normalizeAgencyId(agency.agency_id),
          agency.agency_name || agency.agency_id
        );
      }

      const bounds = feedBounds(feed);

      const html = `
        <div class="p-4 space-y-4" data-diff-slot>
          ${await this.renderServiceProperties(service_id, calendar, calendarDates, bounds, diff)}
          ${this.days.render()}
          ${this.renderTimetablesSection(service_id, routes, agencyNameByNormalizedId, tripCountByRoute)}
        </div>
      `;
      console.log('Service view HTML length:', html.length);
      return html;
    } catch (error) {
      console.error('Error rendering service view:', error);
      return this.renderError(t('view.serviceFailed'));
    }
  }

  /** The routes `trips` run on, in routes.txt order. */
  private routesOfTrips(trips: readonly Record<string, unknown>[]): Routes[] {
    const route_ids = new Set(trips.map((trip) => String(trip.route_id)));
    return this.dependencies.feed
      .table('routes')
      .filter((route) => route_ids.has(route.route_id));
  }

  /** Agencies of the given routes. */
  private getAgenciesForRoutes(routes: Routes[]): Agency[] {
    const agency_ids = new Set(
      routes.map((route) => route.agency_id).filter((id) => id !== undefined)
    );
    if (agency_ids.size === 0) {
      return [];
    }
    return this.dependencies.feed
      .table('agency')
      .filter((agency) => agency_ids.has(agency.agency_id));
  }

  /**
   * Render service properties section (weekly pattern editor)
   */
  private async renderServiceProperties(
    service_id: string,
    calendar: Record<string, unknown>,
    calendarDates: Array<{ date: string; exception_type: string | number }>,
    bounds: FeedBounds,
    diff: ServiceDiff | undefined
  ): Promise<string> {
    const startDate =
      calendar.start_date !== undefined ? String(calendar.start_date) : null;
    const endDate =
      calendar.end_date !== undefined ? String(calendar.end_date) : null;
    // A service that lives only in calendar_dates.txt has no calendar row at
    // all, so there is nothing for either button to trim or extend.
    const hasCalendarRow = startDate !== null || endDate !== null;

    // A service already at the bound can still carry exceptions past it, so the
    // buttons stay live while there is anything to prune.
    const strayBefore = bounds.start
      ? calendarDates.filter((d) => String(d.date) < bounds.start!).length
      : 0;
    const strayAfter = bounds.end
      ? calendarDates.filter((d) => String(d.date) > bounds.end!).length
      : 0;
    // Both only move a date later, and trim never inverts the range (see
    // trimOrExtendServices).
    const canTrim =
      hasCalendarRow &&
      !!bounds.start &&
      (startDate ?? '') < bounds.start &&
      (endDate ?? '') >= bounds.start;
    const canExtend =
      hasCalendarRow && !!bounds.end && (endDate ?? '') < bounds.end;

    // A service in calendar_dates only is one calendar_dates entry by its id.
    const renameBack = hasCalendarRow
      ? { table: 'calendar', key: service_id, fields: ['service_id'] }
      : { table: 'calendar_dates', key: service_id };

    const trimDisabled = !bounds.start || (!canTrim && strayBefore === 0);
    const trimTitle = !bounds.start
      ? t('page.noFeedStart')
      : !canTrim && strayBefore === 0
        ? hasCalendarRow
          ? t('view.alreadyAtStart')
          : t('view.noEarlyExceptions')
        : canTrim
          ? t('view.trimTitle', { date: bounds.start })
          : t('view.trimTitleNoRow');

    const extendDisabled = !bounds.end || (!canExtend && strayAfter === 0);
    const extendTitle = !bounds.end
      ? t('page.noFeedEnd')
      : !canExtend && strayAfter === 0
        ? hasCalendarRow
          ? t('view.alreadyAtEnd')
          : t('view.noLateExceptions')
        : canExtend
          ? t('view.extendTitle', { date: bounds.end })
          : t('view.extendTitleNoRow');

    return `
      <div class="space-y-4">
        ${entityHeader({
          titleHtml: escapeHtml(t('view.serviceProperties')),
          diffBadge: diff && diffBadge(diff),
          tools: [
            headerButton({
              label: t('view.trimToStart'),
              icon: TRIM_ICON,
              hook: TRIM_TO_FEED_START_BTN,
              data: { 'service-id': service_id },
              title: trimTitle,
              disabled: trimDisabled,
            }),
            headerButton({
              label: t('view.extendToEnd'),
              icon: EXTEND_ICON,
              hook: EXTEND_TO_FEED_END_BTN,
              data: { 'service-id': service_id },
              title: extendTitle,
              disabled: extendDisabled,
            }),
          ],
          diffActions: diff && diffHeaderActions(diff, { renameBack }),
          remove: deleteButton('delete-service-btn', {
            'service-id': service_id,
          }),
        })}
        <div class="card bg-base-100 shadow-lg">
          <div class="card-body p-4">
            <div class="max-w-md">
              ${await this.renderFields(service_id)}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * The service's fields but its dates, which the calendar edits. Renaming
   * starts from the `calendar` row, so a service of `calendar_dates` alone
   * shows its id read-only.
   */
  private async renderFields(service_id: string): Promise<string> {
    const calendar = this.dependencies.feed.byKey('calendar', service_id);
    if (calendar) {
      return renderInlineEntityFields(
        GTFS_TABLES.CALENDAR,
        calendar as Record<string, string | number | undefined>,
        service_id,
        [...WEEKDAY_COLUMNS, 'start_date', 'end_date']
      );
    }
    const config = generateFieldConfigsFromSchema(
      GTFSSchemas[GTFS_TABLES.CALENDAR],
      { service_id },
      GTFS_TABLES.CALENDAR
    ).find((c) => c.field === 'service_id');
    if (!config) {
      throw new Error('[ServiceViewController] calendar has no service_id');
    }
    const { marker, fieldClass } = fieldIssueMarker(
      GTFS_TABLES.CALENDAR,
      service_id,
      'service_id'
    );
    return `
      <fieldset class="fieldset isolate" ${rowIssuesSlotAttrs(GTFS_TABLES.CALENDAR, service_id)}>
        <div class="flex items-center gap-1">${renderFieldLabel(config)}${marker}</div>
        <span class="${readOnlyValueClass(fieldClass)}" title="${escapeHtml(t('svc.renameNeedsRow'))}">${escapeHtml(service_id)}</span>
      </fieldset>`;
  }

  private renderTimetablesHeader(service_id: string): string {
    return `
      <div class="flex items-center justify-between gap-4">
        <h2 class="text-lg font-semibold">${t('view.timetables')}</h2>
        <button
          type="button"
          class="btn btn-sm btn-outline ${CREATE_TIMETABLE_BTN}"
          data-service-id="${escapeHtml(service_id)}"
        >${t('view.addTimetable')}</button>
      </div>
    `;
  }

  private renderTimetablesSection(
    service_id: string,
    routes: Routes[],
    agencyNameByNormalizedId: Map<string, string>,
    tripCountByRoute: Map<string, number>
  ): string {
    if (routes.length === 0) {
      return `
        <div class="space-y-4">
          ${this.renderTimetablesHeader(service_id)}
          <div class="card bg-base-100 shadow-lg">
            <div class="card-body p-4">
              <div class="text-center py-6 opacity-70">
                ${t('view.noRoutesUsingService')}
                <div>
                  <button
                    type="button"
                    class="btn btn-sm btn-primary ${CREATE_TIMETABLE_BTN} mt-2"
                    data-service-id="${escapeHtml(service_id)}"
                  >${t('view.createTimetable')}</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const agencyName = (route: Routes) =>
      agencyNameByNormalizedId.get(normalizeAgencyId(route.agency_id));
    const box = this.dependencies.listBoxes.slot(
      `service-timetables:${service_id}`,
      {
        name: 'service timetables',
        items: routes,
        row: (route) =>
          `<li>${renderRouteReference(route as Record<string, unknown>, {
            agencyName: agencyName(route),
            tripCount: tripCountByRoute.get(route.route_id),
            service_id,
          })}</li>`,
        searchText: (route) =>
          [
            route.route_short_name,
            route.route_long_name,
            route.route_id,
            agencyName(route),
          ].join(' '),
        empty: t('view.noRoutesUsingService'),
      },
      {
        selector: `.${ROUTE_REF_ROW}`,
        onClick: (row) => {
          const { routeId } = row.dataset;
          if (routeId) {
            this.dependencies.onTimetableClick(routeId, service_id);
          }
        },
      }
    );

    return `
      <div class="space-y-4">
        ${this.renderTimetablesHeader(service_id)}
        <div class="card bg-base-100 shadow-lg">
          <div class="card-body p-4">
            ${box}
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Route picker for creating a timetable on this service: excludes routes
   * that already have one, and hands the choice off to onTimetableClick, the
   * same navigation the Route page's service dropdown uses.
   */
  private async openCreateTimetablePicker(service_id: string): Promise<void> {
    const feed = this.dependencies.feed;
    const existingRoutes = this.routesOfTrips(
      await feed.find('trips', 'service_id', service_id)
    );
    const existingRouteIds = new Set(
      existingRoutes.map((route) => route.route_id)
    );
    const options: OptionPickerItem[] = feed
      .table('routes')
      .filter((route) => !existingRouteIds.has(route.route_id))
      .map((route) => {
        const display = getRouteDisplay(route as Record<string, string>);
        return {
          value: route.route_id,
          primary: display.primary,
          secondary: display.secondary,
        };
      });

    const route_id = await showOptionPickerModal({
      title: t('view.createTimetableTitle'),
      options,
      searchable: true,
    });
    if (route_id) {
      this.dependencies.onTimetableClick(route_id, service_id);
    }
  }

  /**
   * Set the one service's `start_date` or `end_date` to the matching
   * `feed_info` bound and drop its exceptions past that edge, as one batch so
   * a single undo reverts both.
   */
  private async trimOrExtendService(
    service_id: string,
    field: 'start_date' | 'end_date'
  ): Promise<void> {
    const feed = this.dependencies.feed;
    const bounds = feedBounds(feed);
    const value = field === 'start_date' ? bounds.start : bounds.end;
    if (!value) {
      return;
    }
    const { services, exceptions } = await trimOrExtendServices(
      feed,
      field,
      value,
      new Set([service_id])
    );
    if (services === 0 && exceptions === 0) {
      notify.info(t('page.serviceAtBound'));
      return;
    }
    this.dependencies.onServiceChanged?.(service_id);
  }

  /**
   * Render error state
   */
  private renderError(message: string): string {
    return `
      <div class="alert alert-error m-4">
        <svg xmlns="http://www.w3.org/2000/svg" class="stroke-current shrink-0 h-6 w-6" fill="none" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <span>${message}</span>
      </div>
    `;
  }

  /**
   * Add event listeners for interactive elements
   * This should be called after the content is inserted into the DOM
   */
  addEventListeners(container: HTMLElement): void {
    this.days.mount(container);

    // Delete service button
    const deleteServiceBtn = container.querySelector('.delete-service-btn');
    if (deleteServiceBtn) {
      deleteServiceBtn.addEventListener('click', () => {
        const service_id = deleteServiceBtn.getAttribute('data-service-id');
        if (service_id && this.dependencies.onDeleteService) {
          this.dependencies.onDeleteService(service_id);
        }
      });
    }

    // Trim/extend this service's calendar row to the feed's declared bounds
    const trimBtn = container.querySelector(`.${TRIM_TO_FEED_START_BTN}`);
    trimBtn?.addEventListener('click', () => {
      const service_id = trimBtn.getAttribute('data-service-id');
      if (service_id) {
        void this.trimOrExtendService(service_id, 'start_date');
      }
    });

    const extendBtn = container.querySelector(`.${EXTEND_TO_FEED_END_BTN}`);
    extendBtn?.addEventListener('click', () => {
      const service_id = extendBtn.getAttribute('data-service-id');
      if (service_id) {
        void this.trimOrExtendService(service_id, 'end_date');
      }
    });

    // "+ Timetable" / "Create a timetable" open the route picker
    const createTimetableBtns = container.querySelectorAll(
      `.${CREATE_TIMETABLE_BTN}`
    );
    createTimetableBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const service_id = btn.getAttribute('data-service-id');
        if (service_id) {
          void this.openCreateTimetablePicker(service_id);
        }
      });
    });
  }
}
