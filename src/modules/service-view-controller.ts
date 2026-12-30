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
  showOptionPickerModal,
  type OptionPickerItem,
} from 'gtfs-zone-web-common/ui/option-picker';
import { t } from '../i18n/messages';
import { diffBadge, diffHeaderActions } from '../utils/diff-field';
import { deleteButton, entityHeader } from '../utils/entity-header';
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
      const [trips, diffs] = await Promise.all([
        feed.find('trips', 'service_id', service_id),
        pageDiffOn() ? loadServiceData(feed, [service_id]) : null,
        this.days.load(service_id),
      ]);
      const diff = diffs?.get(service_id)?.diff;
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

      const html = `
        <div class="p-4 space-y-4" data-diff-slot>
          ${await this.renderServiceProperties(service_id, diff)}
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
   * The service's header and its fields
   */
  private async renderServiceProperties(
    service_id: string,
    diff: ServiceDiff | undefined
  ): Promise<string> {
    // A service in calendar_dates only is one calendar_dates entry by its id.
    const renameBack = this.dependencies.feed.byKey('calendar', service_id)
      ? { table: 'calendar', key: service_id, fields: ['service_id'] }
      : { table: 'calendar_dates', key: service_id };

    return `
      <div class="space-y-4">
        ${entityHeader({
          titleHtml: escapeHtml(t('view.serviceProperties')),
          diffBadge: diff && diffBadge(diff),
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
