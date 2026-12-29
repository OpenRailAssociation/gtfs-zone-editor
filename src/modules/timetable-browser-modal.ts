/**
 * Timetable Browser Modal
 *
 * Every timetable of the feed at a glance, in the services timeline of the
 * route, stop and home pages: one table whose rows are grouped under their
 * route, and under its agency when the feed has several. All of them share the
 * week axis, so services can be compared across routes. A page of routes is
 * appended as it scrolls, and one search filters routes and agencies.
 *
 * A row opens that timetable. The timetable is a different modal type, so the
 * router closes this one when the page state switches to it.
 */

import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { SELECTED_ROW_CLASS } from 'gtfs-zone-web-common/ui/selectable-row';
import {
  bindListSearch,
  mountLazyList,
} from 'gtfs-zone-web-common/ui/lazy-list';
import { objectIcon } from 'gtfs-zone-web-common/marks/svg';
import type { EditorFeed } from '../feed/editor-feed';
import type { ScheduleController } from './schedule-controller';
import {
  navigateToRoute,
  navigateToService,
  openTimetable,
} from './navigation-actions';
import {
  attachServiceTimelineListeners,
  filterServiceDataMap,
  loadServiceData,
  renderServiceTimelineFrame,
  renderServiceTimelineRows,
  sortServiceEntries,
  timelineColumns,
  timelineFrame,
  timelineSpan,
} from './service-timeline';
import { diffEntries } from './page-diff';
import { diffDot } from '../utils/diff-field';
import { getAgencyDisplay } from '../utils/entity-display';
import { ROUTE_HEADING, renderRouteHeading } from '../utils/entity-references';
import { sortRoutes } from '../utils/route-order';
import { t } from '../i18n/messages';
import { CONFIG } from '../config';
import { renderModalLoading } from '../utils/modal-loading';
import { EDGE_TO_EDGE_MODAL_BOX } from '../utils/modal-box';

export interface TimetableBrowserDeps {
  feed: EditorFeed;
  scheduleController: ScheduleController;
}

type Row = Record<string, string>;

interface AgencySection {
  /** Null for the routes whose agency_id resolves to no agency. */
  agency: Row | null;
  routes: Row[];
}

/** What the list pages through: an agency's heading, then its routes. */
export type BrowserItem = (
  { kind: 'agency'; agency: Row | null } | { kind: 'route'; route: Row }
) & {
  /** Lowercased names and ids. An agency's hold its routes', and theirs its. */
  searchText: string;
};

/**
 * Group routes by agency. A route without agency_id belongs to the only
 * agency of a single-agency feed; any other route whose agency_id names no
 * agency lands in the "No agency" section.
 */
function groupByAgency(agencies: Row[], routes: Row[]): AgencySection[] {
  const byId = new Map<string, AgencySection>();
  for (const agency of agencies) {
    byId.set(agency.agency_id ?? '', { agency, routes: [] });
  }
  const orphans: AgencySection = { agency: null, routes: [] };
  const soleAgency = agencies.length === 1 ? agencies[0] : null;

  for (const route of routes) {
    const agency_id = route.agency_id ?? '';
    const section =
      byId.get(agency_id) ??
      (agency_id === '' && soleAgency
        ? byId.get(soleAgency.agency_id ?? '')
        : undefined);
    if (section) {
      section.routes.push(route);
    } else {
      console.warn(
        `[TimetableBrowser] route ${route.route_id} has agency_id "${agency_id}", which names no agency`
      );
      orphans.routes.push(route);
    }
  }

  const sections = [...byId.values()].sort(
    (a, b) =>
      b.routes.length - a.routes.length ||
      getAgencyDisplay(a.agency!).primary.localeCompare(
        getAgencyDisplay(b.agency!).primary
      )
  );
  if (orphans.routes.length > 0) {
    sections.push(orphans);
  }
  return sections.filter((section) => section.routes.length > 0);
}

/** The rows of the browser in order. One group of routes gets no heading. */
export function browserItems(
  agencies: Row[],
  routes: Row[],
  tripCount: (route_id: string) => number
): BrowserItem[] {
  const text = (...parts: Array<string | undefined>): string =>
    parts.filter(Boolean).join('\n').toLowerCase();
  const sections = groupByAgency(agencies, routes);
  return sections.flatMap(({ agency, routes: own }) => {
    const agencyText = text(agency?.agency_name, agency?.agency_id);
    const items = sortRoutes(own, tripCount).map((route): BrowserItem => ({
      kind: 'route',
      route,
      searchText: text(
        route.route_id,
        route.route_short_name,
        route.route_long_name,
        sections.length > 1 ? agencyText : ''
      ),
    }));
    return sections.length > 1
      ? [
          {
            kind: 'agency',
            agency,
            searchText: text(
              agencyText,
              ...items.map((item) => item.searchText)
            ),
          },
          ...items,
        ]
      : items;
  });
}

/** A row over the whole timeline whose content stays put as weeks scroll. */
function renderSpanningRow(
  content: string,
  columns: number,
  attrs: string
): string {
  return `<tr ${attrs}><td colspan="${columns}" class="p-0">
    <div class="sticky left-0 w-fit max-w-[calc(98vw-4rem)] px-2 flex items-center gap-2">${content}</div>
  </td></tr>`;
}

function renderAgencyRow(agency: Row | null, columns: number): string {
  const { primary, secondary } = agency
    ? getAgencyDisplay(agency)
    : { primary: t('tt.noAgency'), secondary: undefined };
  const id = secondary
    ? `<span class="truncate text-xs font-normal opacity-60">${escapeHtml(secondary)}</span>`
    : '';
  return renderSpanningRow(
    `<h4 class="flex min-w-0 items-center gap-2 pt-6 pb-1 text-base font-semibold">${objectIcon('agency')}<span class="truncate">${escapeHtml(primary)}</span>${id}</h4>`,
    columns,
    'data-browser-agency'
  );
}

/** Load the counts and the services, and draw the timeline into `root`. */
async function fillBrowser(
  root: HTMLElement,
  feed: EditorFeed,
  currentRouteId: string | null
): Promise<void> {
  const t0 = performance.now();
  const agencies = feed.table('agency') as Row[];
  const routes = feed.table('routes') as Row[];
  if (routes.length === 0) {
    root.innerHTML = `<p class="opacity-70">${t('tt.feedNoRoutes')}</p>`;
    return;
  }
  const [counts, services, routeDiff] = await Promise.all([
    feed.countBy2('trips', 'route_id', 'service_id'),
    loadServiceData(feed),
    diffEntries('routes'),
  ]);
  if (!root.isConnected) {
    console.log('[TimetableBrowser] closed before counts landed, dropped');
    return;
  }

  /** service_id -> trip count, per route. */
  const perRoute = new Map(
    Object.entries(counts).map(([route_id, perService]) => [
      route_id,
      new Map(Object.entries(perService)),
    ])
  );
  const items = browserItems(agencies, routes, (route_id) =>
    [...(perRoute.get(route_id)?.values() ?? [])].reduce((a, n) => a + n, 0)
  );
  const run = filterServiceDataMap(
    services,
    [...perRoute.values()].flatMap((perService) => [...perService.keys()])
  );
  // A feed whose services never run still lists them, around today.
  const now = Date.now();
  const frame = timelineFrame(
    timelineSpan(run) ?? { minTs: now, maxTs: now },
    run.keys()
  );
  const columns = timelineColumns(frame, { tripCounts: new Map() });

  const renderRoute = (route: Row): string => {
    const route_id = route.route_id ?? '';
    const entry = routeDiff?.get(route_id);
    const tripCounts = perRoute.get(route_id);
    const heading = renderRouteHeading(
      route_id,
      route,
      entry ? diffDot(entry.kind, entry.formatting) : ''
    );
    const create = tripCounts
      ? ''
      : `<button type="button" class="btn btn-xs btn-ghost" data-new-timetable data-route-id="${escapeHtml(route_id)}">${t('tt.newTimetable')}</button>`;
    return (
      renderSpanningRow(
        `<div class="flex min-w-0 items-center gap-2 pt-4 pb-1 text-sm">${heading}${create}</div>`,
        columns,
        `data-browser-route="${escapeHtml(route_id)}"${route_id === currentRouteId ? ` class="${SELECTED_ROW_CLASS}"` : ''}`
      ) +
      (tripCounts
        ? renderServiceTimelineRows(
            frame,
            sortServiceEntries(
              filterServiceDataMap(run, tripCounts.keys()),
              tripCounts
            ),
            { route_id, tripCounts }
          )
        : '')
    );
  };

  root.innerHTML = `
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 pb-3">
      <input type="search" class="input input-sm w-64" data-browser-search
        placeholder="${escapeHtml(t('tt.searchRoutes'))}" />
      <span class="text-xs opacity-70">${t('timeline.hint')}</span>
    </div>
    ${renderServiceTimelineFrame(frame, {
      tripCounts: new Map(),
      scrollRows: true,
      fillWidth: true,
    })}`;

  const currentIndex = items.findIndex(
    (item) => item.kind === 'route' && item.route.route_id === currentRouteId
  );
  let scrolled = currentIndex <= 0;
  const list = mountLazyList<BrowserItem>(
    root.querySelector<HTMLElement>('[data-timeline-rows]')!,
    {
      name: 'timetables',
      items,
      initialRows: currentIndex + 1,
      pageSize: CONFIG.TIMETABLE_BROWSER_ROUTES,
      renderPage: (slice) =>
        slice
          .map((item) =>
            item.kind === 'agency'
              ? renderAgencyRow(item.agency, columns)
              : renderRoute(item.route)
          )
          .join(''),
      afterAppend: (nodes) => {
        for (const node of nodes) {
          attachServiceTimelineListeners(node, (service_id, route_id) => {
            if (route_id === undefined) {
              void navigateToService(service_id);
              return;
            }
            console.log(
              `[TimetableBrowser] opening timetable ${route_id} / ${service_id}`
            );
            void openTimetable(route_id, service_id);
          });
        }
        if (!scrolled) {
          scrolled = true;
          nodes
            .find(
              (node) =>
                node.getAttribute('data-browser-route') === currentRouteId
            )
            ?.scrollIntoView({ block: 'center' });
        }
      },
      match: (item, needle) => item.searchText.includes(needle),
      noMatch: (needle) => t('tt.noRouteMatch', { filter: needle }),
    }
  );
  bindListSearch(
    root.querySelector<HTMLInputElement>('[data-browser-search]')!,
    (needle) => list.setNeedle(needle)
  );

  console.log(
    `[TimetableBrowser] ${routes.length} routes, ${run.size} services ` +
      `in ${Math.round(performance.now() - t0)}ms`
  );
}

/**
 * Open the timetable browser and resolve once it closes. `currentRouteId` is
 * the route page the browser was opened from, if any; its row is highlighted.
 */
export async function showTimetableBrowserModal(
  deps: TimetableBrowserDeps,
  currentRouteId: string | null
): Promise<void> {
  await showModal({
    title: t('tt.browserTitle'),
    body: `<div id="timetable-browser">${renderModalLoading()}</div>`,
    actions: [],
    escapeAction: 0,
    boxClassName: EDGE_TO_EDGE_MODAL_BOX,
    onMount: () => {
      const root = document.getElementById('timetable-browser');
      if (!root) {
        return;
      }
      root.addEventListener('click', (event) => {
        const target = event.target as Element;
        const create = target.closest<HTMLElement>('[data-new-timetable]');
        if (create) {
          const route_id = create.dataset.routeId ?? '';
          console.log(`[TimetableBrowser] new timetable for route ${route_id}`);
          void deps.scheduleController.pickTimetableService(route_id);
          return;
        }
        const heading = target.closest<HTMLElement>(`.${ROUTE_HEADING}`);
        if (heading) {
          void navigateToRoute(heading.dataset.routeId ?? '');
        }
      });
      fillBrowser(root, deps.feed, currentRouteId).catch((error: unknown) => {
        console.error('[TimetableBrowser] load failed:', error);
        root.innerHTML = `<div class="alert alert-error">${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`;
      });
    },
  });
}
