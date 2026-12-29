/**
 * Lists of services in the service calendar: grouped by the mode of their
 * routes and by the days they run, each a link to its page, and in diff mode
 * those that differ from the reference.
 * docs/architecture.md#service-calendar
 */

import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { routeTypeLabel } from 'gtfs-zone-web-common/gtfs/entity-render';
import { routeTypeRank } from 'gtfs-zone-web-common/gtfs/route-sort';
import { t } from '../i18n/messages';
import { listWords, NAME_CLASS, ownDaysWords } from '../utils/calendar-words';
import { diffDot } from '../utils/diff-field';
import { groupBySameDays, serviceDays } from '../utils/service-day-changes';
import { pageStateHref } from './page-state-manager';
import {
  collator,
  ownTypeOf,
  type CalendarModel,
} from './service-calendar-model';

/** Routes a service names before "and n more". */
const NAMED_ROUTES = 8;

export const LINK =
  'link link-hover text-left font-semibold underline break-words';
export const SECTION_TITLE = 'text-base font-semibold';
export const LIST = 'divide-y divide-base-content/10';

export class ServiceLists {
  constructor(
    private readonly model: CalendarModel,
    private readonly state: {
      /** The service whose days are highlighted. */
      highlighted: string | null;
      /** A day is open: every mode has its heading, even a single one. */
      dayOpen: boolean;
    }
  ) {}

  /** The days a service runs, in words. */
  daysText(id: string): string {
    const { live } = this.model;
    const type = ownTypeOf(live, id);
    return type
      ? ownDaysWords(type)
      : t(live.services.has(id) ? 'cal.neverRuns' : 'cal.notDefined');
  }

  private routesText(id: string): string {
    const names = this.model.routes.names.get(id) ?? [];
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

  /** The service's id as a link to its page; a removed one is struck. */
  private serviceLink(id: string): string {
    const { live, diff } = this.model;
    const change = diff?.services.get(id);
    const dot = change ? ` ${diffDot(change.kind, change.formatting)}` : '';
    const removed = !live.services.has(id) && !live.trips.has(id);
    if (removed && !change?.hasRemovedPage) {
      return `<s class="break-words opacity-70">${escapeHtml(id)}</s>${dot}`;
    }
    const href = pageStateHref(
      removed
        ? { type: 'removed', table: 'calendar', key: id }
        : { type: 'service', service_id: id }
    );
    return `<a class="${LINK}${removed ? ' line-through opacity-70' : ''}" href="${escapeHtml(href)}" data-cal="${removed ? 'removed-service' : 'service'}" data-value="${escapeHtml(id)}">${escapeHtml(id)}</a>${dot}`;
  }

  /** Service ids, each with its trips and routes on the same line. */
  renderLinks(ids: readonly string[]): string {
    const { live } = this.model;
    return `<ul class="mt-1 space-y-1 text-xs">${ids
      .map((id) => {
        const trips = live.trips.get(id) ?? 0;
        const facts = [
          trips > 0 ? t('count.trips', { count: trips }) : '',
          this.routesText(id),
        ].filter(Boolean);
        return `<li>${this.serviceLink(id)}${facts.length > 0 ? `, ${escapeHtml(facts.join(', '))}` : ''}</li>`;
      })
      .join('')}</ul>`;
  }

  private renderRow(id: string): string {
    const { live } = this.model;
    const on = this.state.highlighted === id;
    const trips = live.trips.get(id) ?? 0;
    const facts = [t('count.trips', { count: trips }), this.routesText(id)]
      .filter(Boolean)
      .join(', ');
    const days = live.services.get(id);
    return `<li class="flex items-start justify-between gap-3 py-1.5${on ? ' -mx-1.5 rounded bg-primary/10 px-1.5' : ''}">
      <div class="min-w-0"><div class="text-sm">${this.serviceLink(id)}</div><p class="text-xs opacity-70">${escapeHtml(facts)}</p></div>
      ${
        days && serviceDays(days).length > 0
          ? `<button type="button" class="btn btn-ghost btn-xs shrink-0" data-cal="service-days" data-value="${escapeHtml(id)}" data-focus="days-${escapeHtml(id)}" aria-pressed="${on}" aria-label="${escapeHtml(t('cal.showDaysOf', { id }))}">${escapeHtml(t('cal.showDays'))}</button>`
          : ''
      }
    </li>`;
  }

  /** Services with the same dates, under those dates in words. */
  renderSameDays(ids: string[]): string {
    const days = this.daysText(ids[0]);
    const title =
      ids.length === 1 ? days : t('cal.sameDays', { count: ids.length, days });
    return `<div class="py-2" data-cal-same-days="${ids.length}">
      <p class="text-xs font-medium"><span class="${NAME_CLASS}">${escapeHtml(title)}</span></p>
      <ul>${ids.map((id) => this.renderRow(id)).join('')}</ul>
    </div>`;
  }

  /** The kind of route a service runs on, from `route_type`. */
  private modeOf(id: string): { name: string; rank: number } {
    const codes = [...(this.model.routes.types.get(id) ?? [])];
    const names = new Set(
      codes.map((code) =>
        code === ''
          ? t('cal.unknownMode')
          : (routeTypeLabel(Number(code)) ?? t('cal.modeCode', { code }))
      )
    );
    if (names.size === 0) {
      return { name: t('cal.noRoutes'), rank: -2 };
    }
    return names.size > 1
      ? { name: t('cal.severalModes'), rank: -1 }
      : { name: [...names][0], rank: routeTypeRank(codes[0]) };
  }

  /**
   * Services by the mode of their routes, then those with the same dates
   * together. `limit` cuts the list after that many groups of dates.
   */
  renderGroups(
    ids: readonly string[],
    limit = Number.POSITIVE_INFINITY
  ): string {
    const { live } = this.model;
    const modes = new Map<string, { rank: number; ids: string[] }>();
    for (const id of ids) {
      const { name, rank } = this.modeOf(id);
      const mode = modes.get(name) ?? { rank, ids: [] };
      mode.ids.push(id);
      modes.set(name, mode);
    }
    let left = limit;
    let html = '';
    for (const [name, mode] of [...modes].sort(
      ([a, x], [b, y]) => y.rank - x.rank || collator.compare(a, b)
    )) {
      if (left <= 0) {
        break;
      }
      const groups = groupBySameDays(
        live,
        [...mode.ids].sort(collator.compare)
      );
      const count = t('count.services', { count: mode.ids.length });
      html += `<div>${
        modes.size > 1 || this.state.dayOpen
          ? `<h5 class="text-sm font-semibold opacity-80">${escapeHtml(`${name}, ${count}`)}</h5>`
          : ''
      }<div class="${LIST}">${groups
        .slice(0, left)
        .map((group) => this.renderSameDays(group))
        .join('')}</div></div>`;
      left -= groups.length;
    }
    if (left < 0) {
      html += `<p class="flex flex-wrap items-center gap-2 pt-1"><button type="button" class="btn btn-sm" data-cal="more" data-focus="more">${escapeHtml(t('cal.showMore'))}</button></p>`;
    }
    return `<div class="space-y-3">${html}</div>`;
  }

  /** In diff mode: the services that differ, removed ones struck. */
  renderChanged(): string {
    const { diff } = this.model;
    if (!diff || diff.services.size === 0) {
      return '';
    }
    const gained = new Map<string, number>();
    const lost = new Map<string, number>();
    const countUp = (map: Map<string, number>, ids: string[]) =>
      ids.forEach((id) => map.set(id, (map.get(id) ?? 0) + 1));
    for (const { runs, stopped } of diff.days.values()) {
      countUp(gained, runs);
      countUp(lost, stopped);
    }
    const rows = [...diff.services].map(([id, change]) => {
      const runs = gained.get(id) ?? 0;
      const stopped = lost.get(id) ?? 0;
      const what = [
        change.renamedFrom !== undefined
          ? t('diff.badgeRenamed', { id: change.renamedFrom })
          : change.kind === 'added'
            ? t('diff.badgeAdded')
            : change.kind === 'removed'
              ? t('diff.badgeRemoved')
              : t(
                  change.formatting
                    ? 'diff.badgeFormatting'
                    : 'diff.badgeChanged'
                ),
        runs > 0 ? t('diff.serviceDates.runs', { count: runs }) : '',
        stopped > 0 ? t('diff.serviceDates.stopped', { count: stopped }) : '',
      ].filter(Boolean);
      return `<li class="py-2 text-sm" data-cal-changed="${escapeHtml(id)}">${this.serviceLink(id)}<p class="text-xs opacity-80">${escapeHtml(what.join(', '))}</p></li>`;
    });
    return `<section class="space-y-1">
      <h3 class="${SECTION_TITLE}">${escapeHtml(t('cal.diff.servicesTitle', { count: formatNumber(diff.services.size) }))}</h3>
      <ul class="${LIST}">${rows.join('')}</ul>
    </section>`;
  }
}
