/**
 * The differing rows of one table, a page at a time, for the Files grid's
 * "Only changed rows" view (runs in the feed worker).
 *
 * Reads the diff's entries, never the table: rows with a live side come
 * first, then the removed ones. For stop_times and shapes an entry is a trip
 * or a shape, so a page's `limit` counts its rows, not its entries, and a
 * page may end in the middle of a group.
 */

import { GROUP_COLUMNS } from '../utils/diff-group-rows';
import type {
  DiffEntity,
  DiffEntry,
  DiffGroupEntity,
  DiffKind,
} from './feed-diff';

/** One differing row with both sides. */
export interface DiffRow extends DiffEntity {
  /** stop_times and shapes: how the row's trip or shape differs. */
  group?: DiffKind;
}

/** Where the next page starts; only valid until the next edit. */
export interface DiffRowCursor {
  /** In the removed rows, which follow every live one. */
  removed: boolean;
  /** Index of the entry in the table's list. */
  entry: number;
  /** Rows of that entry already given. */
  row: number;
}

export interface DiffRowPage {
  rows: DiffRow[];
  /** Null when no differing row is left. */
  next: DiffRowCursor | null;
  /** The table's live columns, then those only the reference has values in. */
  columns: string[];
}

interface DiffRowSource {
  entries(table: string): [string, DiffEntry][];
  entity(table: string, key: string): DiffEntity | DiffGroupEntity | null;
}

/**
 * True for a renamed service with no calendar row: its calendar_dates entry
 * stands for the service_id alone, so there is no stored row to edit.
 */
export function isRowless(
  table: string,
  entry: Pick<DiffEntry, 'renamedFrom'>
): boolean {
  return table === 'calendar_dates' && entry.renamedFrom !== undefined;
}

/** The group was renamed in the table that defines its id (a shape). */
function idRenamed(table: string, entry: DiffEntry): boolean {
  return (
    entry.renamedFrom !== undefined &&
    entry.changed.includes(GROUP_COLUMNS[table].id)
  );
}

/** Whether an entry has rows in the live part, or in the removed one. */
function hasRows(table: string, entry: DiffEntry, removed: boolean): boolean {
  if (!entry.rows) {
    return removed === (entry.kind === 'removed' || isRowless(table, entry));
  }
  return removed
    ? entry.rows.removed > 0
    : entry.rows.added + entry.rows.changed > 0 || idRenamed(table, entry);
}

/** A group's differing rows on one part. */
function groupRows(
  table: string,
  entity: DiffGroupEntity,
  removed: boolean
): DiffRow[] {
  const renamed = idRenamed(table, entity);
  return entity.pairs.flatMap((pair): DiffRow[] => {
    if (removed !== (pair.live === null)) {
      return [];
    }
    const own = pair.kind !== 'unchanged';
    if (!own && !renamed) {
      return [];
    }
    const { reference, live } = pair;
    const base = { key: entity.key, group: entity.kind, reference, live };
    if (renamed && reference && live) {
      return [
        {
          ...base,
          kind: 'changed',
          changed: [GROUP_COLUMNS[table].id, ...pair.changed],
          formatting: false,
          renamedFrom: entity.renamedFrom,
        },
      ];
    }
    return [
      {
        ...base,
        kind: pair.kind as DiffKind,
        changed: pair.changed,
        formatting: pair.formatting,
      },
    ];
  });
}

/** At most `limit` differing rows of `table` from `cursor` (null: the start). */
export function diffRowPage(
  source: DiffRowSource,
  table: string,
  cursor: DiffRowCursor | null,
  limit: number
): Omit<DiffRowPage, 'columns'> {
  const entries = source.entries(table);
  const rows: DiffRow[] = [];
  let { removed, entry, row } = cursor ?? { removed: false, entry: 0, row: 0 };
  for (;;) {
    for (; entry < entries.length; entry++, row = 0) {
      const [key, at] = entries[entry];
      if (!hasRows(table, at, removed)) {
        continue;
      }
      if (rows.length >= limit) {
        return { rows, next: { removed, entry, row } };
      }
      const entity = source.entity(table, key);
      if (!entity) {
        continue;
      }
      const found =
        'pairs' in entity ? groupRows(table, entity, removed) : [entity];
      const end = row + limit - rows.length;
      for (const r of found.slice(row, end)) {
        rows.push(r);
      }
      if (end < found.length) {
        return { rows, next: { removed, entry, row: end } };
      }
    }
    if (removed) {
      return { rows, next: null };
    }
    removed = true;
    entry = 0;
    row = 0;
  }
}
