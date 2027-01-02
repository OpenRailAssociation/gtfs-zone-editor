/**
 * How transfers name their stops, routes and trips, and which transfers join
 * two stops.
 *
 * The platforms of a station usually share one name, so a transfer's stop
 * shows its id and what tells it apart from the others too. Each id is a link
 * to its object.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { stopRowIcon } from 'gtfs-zone-web-common/gtfs/stop-mark';
import type { OptionPickerItem } from 'gtfs-zone-web-common/ui/option-picker';
import type {
  EditableTableColumnOverride,
  EditableTableConfig,
} from '../modules/editable-table';
import type { EditorFeed, FeedRow } from '../feed/editor-feed';
import { removedEntities } from '../modules/page-diff';
import {
  getPageStateManager,
  pageStateHref,
} from '../modules/page-state-manager';
import { timetableModalState, type PageState } from '../types/page-state';
import { getEntityDisplay } from './entity-display';
import { t } from '../i18n/messages';

type StopRow = Readonly<Record<string, string | undefined>>;

/** Two stops a transfer joins, whichever way it goes. */
export interface TransferConnection {
  from_stop_id: string;
  to_stop_id: string;
}

/** False for types 4 and 5, which join two trips rather than two stops. */
export function isStopTransfer(
  row: Readonly<Record<string, unknown>>
): boolean {
  const type = Number(row.transfer_type ?? 0) || 0;
  return type !== 4 && type !== 5;
}

/** Whether a row joins the connection's two stops, in either direction. */
export function isConnectionTransfer(
  row: Readonly<Record<string, unknown>>,
  { from_stop_id: a, to_stop_id: b }: TransferConnection
): boolean {
  const from = String(row.from_stop_id ?? '');
  const to = String(row.to_stop_id ?? '');
  return (
    isStopTransfer(row) &&
    ((from === a && to === b) || (from === b && to === a))
  );
}

/** What tells a stop apart from others of its name, or '' for nothing. */
export function stopDetail(stop: StopRow, levelName = ''): string {
  const desc = (stop.stop_desc ?? '').trim();
  if (desc !== '' && desc !== (stop.stop_name ?? '').trim()) {
    return desc;
  }
  const platform = (stop.platform_code ?? '').trim();
  return platform !== ''
    ? t('transfers.platform', { code: platform })
    : levelName.trim();
}

/** `stopDetail` with the stop's level read from the feed. */
export function feedStopDetail(feed: EditorFeed, stop: FeedRow): string {
  const level = stop.level_id ? feed.byKey('levels', stop.level_id) : null;
  return stopDetail(stop, level?.level_name);
}

/** An id that opens its object, closing the modal it is in. HTML. */
export function objectLink(page: PageState, id: string): string {
  return `<a class="link" href="${escapeHtml(pageStateHref(page))}">${escapeHtml(id)}</a>`;
}

/**
 * A name over a muted, linked id and detail, wrapping within its column. HTML
 * but for the name, id and detail.
 */
function linkedLabel(
  page: PageState,
  {
    id,
    name,
    detail = '',
    icon,
  }: Record<'id' | 'name', string> & {
    detail?: string;
    icon?: string;
  }
): string {
  const link = objectLink(page, id);
  const second = [name === '' ? '' : link, escapeHtml(detail)]
    .filter(Boolean)
    .join(' · ');
  return `<span class="flex max-w-72 items-start gap-1.5 text-left whitespace-normal">
    ${icon ? `<span class="mt-0.5 shrink-0">${icon}</span>` : ''}
    <span class="min-w-0 wrap-anywhere">
      <span class="block text-sm">${name === '' ? link : escapeHtml(name)}</span>
      ${second ? `<span class="block text-xs text-base-content/70">${second}</span>` : ''}
    </span>
  </span>`;
}

/** A stop's icon and name over `stop_id · detail`. HTML. */
export function transferStopLabel(stop: StopRow, detail: string): string {
  const id = stop.stop_id ?? '';
  return linkedLabel(
    { type: 'stop', stop_id: id },
    {
      id,
      name: (stop.stop_name ?? '').trim(),
      detail,
      icon: stopRowIcon(stop),
    }
  );
}

/**
 * The labels of the given stops by id. In diff mode a stop only the reference
 * has takes its label from there; an id neither side has is left out.
 */
async function transferStopLabels(
  feed: EditorFeed,
  ids: string[]
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const missing = new Set<string>();
  for (const id of ids) {
    const stop = feed.byKey('stops', id);
    if (stop) {
      labels.set(id, transferStopLabel(stop, feedStopDetail(feed, stop)));
    } else {
      missing.add(id);
    }
  }
  if (missing.size > 0) {
    for (const { key, row } of await removedEntities('stops')) {
      if (missing.has(key)) {
        labels.set(key, transferStopLabel(row, feedStopDetail(feed, row)));
      }
    }
  }
  return labels;
}

function transferStopOptions(feed: EditorFeed): OptionPickerItem[] {
  return feed.table('stops').flatMap((stop) => {
    const id = stop.stop_id ?? '';
    const name = (stop.stop_name ?? '').trim();
    const detail = feedStopDetail(feed, stop);
    return id === ''
      ? []
      : {
          value: id,
          primary: name || id,
          ...(name !== '' && { secondary: id }),
          ...(detail !== '' && { detail }),
          icon: stopRowIcon(stop),
        };
  });
}

/** Labels of routes, or of trips, whose link opens their timetable on them. */
async function linkedLabels(
  feed: EditorFeed,
  table: 'routes' | 'trips',
  ids: string[]
): Promise<Map<string, string>> {
  const rows = await feed.byKeys(table, ids);
  const labels = new Map<string, string>();
  ids.forEach((id, i) => {
    const row = rows[i];
    if (!row) {
      return;
    }
    const { primary, secondary } = getEntityDisplay(table, row);
    const page: PageState =
      table === 'routes'
        ? { type: 'route', route_id: id }
        : {
            ...getPageStateManager().getPageState(),
            modal: timetableModalState(
              row.route_id ?? '',
              row.service_id ?? '',
              row.direction_id,
              id
            ),
          };
    labels.set(id, linkedLabel(page, { id, name: secondary ? primary : '' }));
  });
  return labels;
}

/**
 * How every transfers table shows and picks what its rows join. The type and
 * time come before the routes and trips, which are mostly empty.
 */
export function transferColumns(
  feed: EditorFeed,
  stopWidthClass: string
): Pick<EditableTableConfig, 'columnOverrides' | 'leadingFields'> {
  const stop: EditableTableColumnOverride = {
    widthClass: stopWidthClass,
    labelsHtml: (ids) => transferStopLabels(feed, ids),
    options: () => Promise.resolve(transferStopOptions(feed)),
  };
  const route: EditableTableColumnOverride = {
    labelsHtml: (ids) => linkedLabels(feed, 'routes', ids),
  };
  const trip: EditableTableColumnOverride = {
    labelsHtml: (ids) => linkedLabels(feed, 'trips', ids),
  };
  return {
    columnOverrides: {
      from_stop_id: stop,
      to_stop_id: stop,
      from_route_id: route,
      to_route_id: route,
      from_trip_id: trip,
      to_trip_id: trip,
    },
    leadingFields: [
      'from_stop_id',
      'to_stop_id',
      'transfer_type',
      'min_transfer_time',
    ],
  };
}
