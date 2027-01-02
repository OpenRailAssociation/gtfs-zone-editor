/**
 * The Files grid's "Only changed rows" view (ADR 0001): which rows of a
 * worker page the grid can edit, how each finds its diff again after an edit,
 * and the read-only rows after them.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { isRowless, type DiffRow } from '../feed/diff-rows';
import type { RevertRow } from '../feed/diff-revert';
import { t } from '../i18n/messages';
import { diffDot, diffRowRevertButton, type DiffRowAction } from './diff-field';
import { GROUP_COLUMNS, groupRowRevert } from './diff-group-rows';
import { diffRowKey } from './diff-table';

type Row = Record<string, unknown>;

/**
 * The rows the grid edits and the read-only ones under them: removed rows,
 * and a calendar_dates entry with no stored row behind it.
 */
export function splitChangedRows(
  store: string,
  rows: DiffRow[]
): { live: DiffRow[]; ghosts: DiffRow[] } {
  const live: DiffRow[] = [];
  const ghosts: DiffRow[] = [];
  for (const row of rows) {
    (row.live && !isRowless(store, row) ? live : ghosts).push(row);
  }
  return { live, ghosts };
}

/**
 * The diff of each shown row among freshly read ones, null once it stopped
 * differing. Rows sharing a key take that key's diffs in order.
 */
export function rematchChangedRows(
  store: string,
  shown: Row[],
  fresh: DiffRow[]
): (DiffRow | null)[] {
  const byKey = new Map<string, DiffRow[]>();
  for (const row of splitChangedRows(store, fresh).live) {
    const key = diffRowKey(store, row.live!);
    const list = byKey.get(key);
    if (list) {
      list.push(row);
    } else {
      byKey.set(key, [row]);
    }
  }
  return shown.map((row) => byKey.get(diffRowKey(store, row))?.shift() ?? null);
}

/** The revert a live row offers; null for none. */
export function changedRowRevert(
  store: string,
  row: DiffRow
): {
  key: string;
  action: DiffRowAction | 'renameBack';
  rows?: RevertRow[];
} | null {
  if (!row.group) {
    return {
      key: row.key,
      action: row.kind === 'added' ? 'remove' : 'revert',
    };
  }
  const id = GROUP_COLUMNS[store].id;
  const changed = row.changed.filter((col) => col !== id);
  const revert = groupRowRevert(store, row.group, {
    kind: row.kind,
    formatting: row.formatting,
    pair:
      row.kind === 'changed' && changed.length === 0
        ? null
        : {
            kind: row.kind,
            reference: row.reference,
            live: row.live,
            changed,
            formatting: row.formatting,
          },
    renamedId: row.changed.includes(id),
  });
  return revert && { key: row.key, ...revert };
}

/**
 * A removed stop time of a live trip comes back alone; a removed point only
 * with its whole shape, and a row of a removed group only with the group.
 */
function ghostRevert(store: string, row: DiffRow): string {
  if (row.renamedFrom !== undefined) {
    return diffRowRevertButton(store, row.key, 'revert', {
      title: t('diff.renameBack', { id: row.renamedFrom }),
    });
  }
  if (!row.group) {
    return diffRowRevertButton(store, row.key, 'restore');
  }
  if (row.group === 'removed') {
    return diffRowRevertButton(store, row.key, 'restore', {
      title: t('diff.restoreTitle'),
    });
  }
  if (store === 'shapes') {
    return diffRowRevertButton(store, row.key, 'revertShape');
  }
  return diffRowRevertButton(store, row.key, 'restore', {
    rows: [{ reference: row.reference?.[GROUP_COLUMNS[store].seq] ?? '' }],
  });
}

/**
 * A read-only grid row: a removed one struck, with its Restore button. It has
 * no `data-row`, so no edit can name it.
 */
export function ghostRowHtml(
  store: string,
  columns: string[],
  row: DiffRow
): string {
  const values = row.reference ?? {};
  const removed = row.kind === 'removed';
  const shown = removed ? values : (row.live ?? {});
  const cells = columns
    .map((col, i) => {
      const dot =
        i === 0
          ? `<span class="absolute left-1.5 top-1/2 -translate-y-1/2 inline-flex">${diffDot(row.kind, row.formatting)}</span>`
          : '';
      const title =
        !removed && row.changed.includes(col)
          ? ` title="${escapeHtml(`${t('diff.fieldRenamedFrom')} ${values[col] ?? ''}`)}"`
          : '';
      return `<td class="${i === 0 ? 'relative ' : ''}px-2 select-text"${title}>${dot}<span class="font-mono text-sm${removed ? ' line-through opacity-60' : ''}">${escapeHtml(shown[col] ?? '')}</span></td>`;
    })
    .join('');
  return `<tr${removed ? ' data-diff-removed' : ''} data-diff-ghost>${cells}<td class="px-1">${ghostRevert(store, row)}</td></tr>`;
}
