/**
 * How transfers name their stops, and which transfers join two of them.
 *
 * The platforms of a station usually share one name, so a transfer's stop
 * shows its id and what tells it apart from the others too.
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

/**
 * A stop as icon and name over a muted `stop_id · detail`, wrapping within its
 * column. HTML.
 */
export function transferStopLabel(stop: StopRow, detail: string): string {
  const id = stop.stop_id ?? '';
  const name = (stop.stop_name ?? '').trim();
  const second = [name === '' ? '' : id, detail].filter(Boolean).join(' · ');
  return `<span class="flex max-w-72 items-start gap-1.5 text-left whitespace-normal">
    <span class="mt-0.5 shrink-0">${stopRowIcon(stop)}</span>
    <span class="min-w-0 wrap-anywhere">
      <span class="block text-sm">${escapeHtml(name || id)}</span>
      ${second ? `<span class="block text-xs opacity-60">${escapeHtml(second)}</span>` : ''}
    </span>
  </span>`;
}

/**
 * The labels of the given stops by id. In diff mode a stop only the reference
 * has takes its label from there; an id neither side has is left out.
 */
export async function transferStopLabels(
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

/**
 * How every transfers table shows and picks the stops of its rows. The type and
 * time come before the routes and trips, which are mostly empty.
 */
export function transferStopColumns(
  feed: EditorFeed,
  widthClass: string
): Pick<EditableTableConfig, 'columnOverrides' | 'leadingFields'> {
  const column: EditableTableColumnOverride = {
    widthClass,
    labelsHtml: (ids) => transferStopLabels(feed, ids),
    options: () => Promise.resolve(transferStopOptions(feed)),
  };
  return {
    columnOverrides: { from_stop_id: column, to_stop_id: column },
    leadingFields: [
      'from_stop_id',
      'to_stop_id',
      'transfer_type',
      'min_transfer_time',
    ],
  };
}
