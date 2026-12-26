/**
 * The stop page's diff pieces that do not read the cache: which removed or
 * moved stops were children of a stop, and the row such a stop is listed with.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { pageStateHref } from '../modules/page-state-manager';
import { diffEntryPage } from './diff-changes';
import type { DiffEntity } from '../feed/feed-diff';
import { diffDot } from './diff-field';
import { stopRowIcon } from 'gtfs-zone-web-common/gtfs/stop-mark';
import { t } from '../i18n/messages';
import { getStopDisplay, renderCardLabel } from './entity-display';

export interface RemovedStop {
  key: string;
  reference: Record<string, string>;
  /**
   * Set when the stop is still live under another parent (or none): the
   * label of its live parent, '' when it has none.
   */
  movedTo?: string;
}

/** Removed stops whose reference row had `parentId` as `parent_station`. */
export function removedChildStops(
  removed: ReadonlyArray<{
    key: string;
    row: Readonly<Record<string, unknown>>;
  }>,
  parentId: string
): RemovedStop[] {
  return removed.flatMap(({ key, row }) =>
    String(row.parent_station ?? '') === parentId
      ? [{ key, reference: row as Record<string, string> }]
      : []
  );
}

/**
 * Changed stops whose reference row had `parentId` as `parent_station` and
 * whose live row has another one. `parentLabel` names the new parent.
 */
export function movedChildStops(
  changed: ReadonlyArray<Pick<DiffEntity, 'key' | 'reference' | 'live'>>,
  parentId: string,
  parentLabel: (id: string) => string
): RemovedStop[] {
  return changed.flatMap(({ key, reference, live }) => {
    const now = String(live?.parent_station ?? '');
    return reference &&
      String(reference.parent_station ?? '') === parentId &&
      now !== parentId
      ? [{ key, reference, movedTo: now === '' ? '' : parentLabel(now) }]
      : [];
  });
}

/**
 * A removed stop, struck, linking to its read-only page; a moved one links to
 * its live page and says where it went. It is not a stop
 * reference row, so a click never opens a live stop; the page's click
 * handler follows the link through the page state, keeping `diff=1`.
 */
export function renderRemovedStopRow(stop: RemovedStop): string {
  const moved = stop.movedTo !== undefined;
  const page = diffEntryPage(
    'stops',
    { kind: moved ? 'changed' : 'removed', key: stop.key },
    null
  );
  const struck = `<span class="line-through opacity-60">${renderCardLabel(getStopDisplay(stop.reference))}</span>`;
  const where = moved
    ? `<span class="block text-xs opacity-70" data-diff-moved-to>${escapeHtml(stop.movedTo ? t('diff.movedTo', { name: stop.movedTo }) : t('diff.movedOut'))}</span>`
    : '';
  const label = `<span class="flex-1 min-w-0">${struck}${where}</span>`;
  const body = `${stopRowIcon(stop.reference)}${diffDot('removed', false)}${label}`;
  const rowClass = 'flex items-center gap-3 p-3 rounded-lg';
  const data = `${moved ? 'data-diff-moved' : 'data-diff-removed'}="${escapeHtml(stop.key)}"`;
  return page
    ? `<li><a class="${rowClass} hover:bg-base-200" href="${escapeHtml(pageStateHref(page))}" ${data}>${body}</a></li>`
    : `<li><div class="${rowClass}" ${data}>${body}</div></li>`;
}
