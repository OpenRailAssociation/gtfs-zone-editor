/**
 * The list of services beside the service calendar: every service of the
 * feed, or those of one day, and in diff mode the ones only the reference has
 * or that no longer run that day, struck.
 * docs/architecture.md#service-calendar
 */

import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { runsOn, type EpochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import { t, tHtml } from '../i18n/messages';
import { listWords, NAME_CLASS, ownDaysWords } from '../utils/calendar-words';
import { diffDot } from '../utils/diff-field';
import type { ServiceCalendar } from '../utils/service-calendar';
import { servicesOnDay } from '../utils/service-day-types';
import { pageStateHref } from './page-state-manager';
import {
  collator,
  ownTypeOf,
  type CalendarModel,
  type ServiceChange,
} from './service-calendar-model';

/** Routes a service names before "and n more". */
const NAMED_ROUTES = 8;

/** Whether live has the service, if only by the trips that use it. */
function isLive({ live }: CalendarModel, id: string): boolean {
  return live.services.has(id) || live.trips.has(id);
}

/** The services of the live feed, by id. */
export function liveServices({ live }: CalendarModel): string[] {
  return [...new Set([...live.services.keys(), ...live.trips.keys()])];
}

/** The side a service is on, live when on both. */
function calendarOf(model: CalendarModel, id: string): ServiceCalendar {
  return isLive(model, id) ? model.live : model.diff!.reference;
}

/** Trips of a service, a removed one's from the reference. */
function tripCount(model: CalendarModel, id: string): number {
  return calendarOf(model, id).trips.get(id) ?? 0;
}

/** Most trips first, then by id. */
function byTrips(model: CalendarModel, ids: Iterable<string>): string[] {
  return [...ids].sort(
    (a, b) =>
      tripCount(model, b) - tripCount(model, a) || collator.compare(a, b)
  );
}

/** How a service differs on one day, by its dates or by having trips. */
function changeOn(
  { live, diff }: CalendarModel,
  id: string,
  day: EpochDay
): 'added' | 'removed' | null {
  const change = diff?.days.get(day);
  if (change?.runs.includes(id)) {
    return 'added';
  }
  if (change?.stopped.includes(id)) {
    return 'removed';
  }
  if (!change?.withoutTrips.includes(id)) {
    return null;
  }
  const dates = live.services.get(id);
  return dates && runsOn(dates, day) ? 'added' : 'removed';
}

/**
 * The ids to list: all services, or with `day` those whose dates include it.
 * Those with the most trips come first. What the reference had and live has
 * not follows, as in the editable tables, in the same order.
 */
export function listedServices(
  model: CalendarModel,
  day: EpochDay | null
): string[] {
  const { live, diff } = model;
  if (day === null) {
    const removed = [...(diff?.services.keys() ?? [])].filter(
      (id) => !isLive(model, id)
    );
    return [...byTrips(model, liveServices(model)), ...byTrips(model, removed)];
  }
  const change = diff?.days.get(day);
  const gone = [
    ...(change?.stopped ?? []),
    ...(change?.withoutTrips ?? []),
  ].filter((id) => changeOn(model, id, day) === 'removed');
  return [
    ...byTrips(
      model,
      servicesOnDay(live, day).filter((id) => !gone.includes(id))
    ),
    ...byTrips(model, gone),
  ];
}

/** The days a service runs, or why it never does. HTML. */
export function serviceDaysHtml(calendar: ServiceCalendar, id: string): string {
  const type = ownTypeOf(calendar, id);
  return type
    ? escapeHtml(ownDaysWords(type))
    : tHtml(calendar.services.has(id) ? 'cal.neverRuns' : 'cal.notDefined');
}

function routesText(model: CalendarModel, id: string): string {
  const names = model.routes.get(id) ?? [];
  if (names.length === 0) {
    return '';
  }
  const shown = names.slice(0, NAMED_ROUTES);
  const more = names.length - shown.length;
  return t('cal.routes', {
    count: names.length,
    routes: listWords([
      ...shown,
      ...(more > 0 ? [t('cal.moreRoutes', { count: more })] : []),
    ]),
  });
}

function changeWords(change: ServiceChange): string[] {
  const { kind, formatting, renamedFrom, runs, stopped } = change;
  return [
    renamedFrom !== undefined
      ? t('diff.badgeRenamed', { id: renamedFrom })
      : kind === 'added'
        ? t('diff.badgeAdded')
        : kind === 'removed'
          ? t('diff.badgeRemoved')
          : t(formatting ? 'diff.badgeFormatting' : 'diff.badgeChanged'),
    ...(runs > 0 ? [t('diff.serviceDates.runs', { count: runs })] : []),
    ...(stopped > 0
      ? [t('diff.serviceDates.stopped', { count: stopped })]
      : []),
  ];
}

/** One service, on `day` if the list is of one day. */
export function renderServiceRow(
  model: CalendarModel,
  id: string,
  day: EpochDay | null
): string {
  const { diff } = model;
  const change = diff?.services.get(id);
  const onDay = day === null ? null : changeOn(model, id, day);
  const removed = !isLive(model, id);
  const dot = onDay
    ? diffDot(onDay, false)
    : change
      ? diffDot(change.kind, change.formatting)
      : '';
  const struck =
    removed || onDay === 'removed' ? ' line-through opacity-60' : '';
  const href = pageStateHref(
    removed
      ? { type: 'removed', table: 'calendar', key: id }
      : { type: 'service', service_id: id }
  );
  const name =
    removed && !change?.hasRemovedPage
      ? `<span class="${struck}">${escapeHtml(id)}</span>`
      : `<a class="link link-hover${struck}" href="${escapeHtml(href)}" data-cal="${removed ? 'removed-service' : 'service'}" data-value="${escapeHtml(id)}">${escapeHtml(id)}</a>`;
  const trips = tripCount(model, id);
  const old = removed ? ' line-through' : '';
  const onDayText = onDay
    ? t(onDay === 'added' ? 'cal.diff.nowRuns' : 'cal.diff.noLongerRuns')
    : '';
  const changeText = change ? changeWords(change).join(', ') : '';
  const line = (html: string, classes: string) =>
    html === '' ? '' : `<p class="text-xs break-words ${classes}">${html}</p>`;
  return `
    <tr data-service-row="${escapeHtml(id)}">
      <td>
        <div class="flex items-center gap-1 font-mono text-sm wrap-anywhere">${name}${dot}</div>
        ${line(`<span class="${NAME_CLASS}${old}">${serviceDaysHtml(calendarOf(model, id), id)}</span>`, 'opacity-70')}
        ${line(escapeHtml(routesText(model, id)), 'opacity-70')}
        ${trips === 0 ? line(escapeHtml(t('cal.noTrips')), 'opacity-70') : ''}
        ${line(escapeHtml(onDayText), 'font-medium')}
        ${line(escapeHtml(changeText), 'font-medium')}
      </td>
      <td class="${removed ? 'line-through opacity-60' : ''}">${formatNumber(trips)}</td>
    </tr>`;
}
