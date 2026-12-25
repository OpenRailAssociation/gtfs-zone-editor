/**
 * How one live row of stop_times or shapes finds its diff inside the entity
 * of its trip or shape (ADR 0001).
 */

import type { DiffGroupRow } from '../feed/diff-groups';
import type { RevertRow } from '../feed/diff-revert';
import type { DiffGroupEntity, DiffKind } from '../feed/feed-diff';

/** The group id and sequence columns of each table diffed per group. */
export const GROUP_COLUMNS: Readonly<
  Record<string, { id: string; seq: string }>
> = {
  stop_times: { id: 'trip_id', seq: 'stop_sequence' },
  shapes: { id: 'shape_id', seq: 'shape_pt_sequence' },
};

/** What a live row of a differing group shows. */
export interface GroupRowDiff {
  kind: DiffKind;
  formatting: boolean;
  /** The row's pair; null when only the group's id was renamed. */
  pair: DiffGroupRow | null;
  /** The group was renamed, so the id column differs on every row. */
  renamedId: boolean;
}

function seqNumber(v: unknown): number {
  const s = v === undefined || v === null ? '' : String(v);
  const n = Number(s);
  return s !== '' && Number.isFinite(n) ? n : Infinity;
}

const indexes = new WeakMap<DiffGroupEntity, Map<number, DiffGroupRow[]>>();

/** Pairs with a live row by sequence number, built once per entity. */
function pairsBySeq(
  entity: DiffGroupEntity,
  seqCol: string
): Map<number, DiffGroupRow[]> {
  let index = indexes.get(entity);
  if (!index) {
    index = new Map();
    for (const pair of entity.pairs) {
      if (!pair.live) {
        continue;
      }
      const n = seqNumber(pair.live[seqCol]);
      const list = index.get(n);
      if (list) {
        list.push(pair);
      } else {
        index.set(n, [pair]);
      }
    }
    indexes.set(entity, index);
  }
  return index;
}

function sameRow(
  live: Record<string, string>,
  row: Record<string, unknown>
): boolean {
  return Object.entries(live).every(([col, v]) => String(row[col] ?? '') === v);
}

/**
 * The diff of live `row` of `table` within its group's `entity`; null when
 * the row is unchanged. A repeated sequence has several pairs, so the row
 * takes the one whose live row it equals, else the first.
 */
export function groupRowDiff(
  table: string,
  entity: DiffGroupEntity,
  row: Record<string, unknown>
): GroupRowDiff | null {
  const cols = GROUP_COLUMNS[table];
  if (!cols) {
    throw new Error(`[DiffGroupRows] ${table} is not diffed per group`);
  }
  const renamedId =
    entity.renamedFrom !== undefined && entity.changed.includes(cols.id);
  const list = pairsBySeq(entity, cols.seq).get(seqNumber(row[cols.seq]));
  const pair =
    list?.find((p) => p.live !== null && sameRow(p.live, row)) ??
    list?.[0] ??
    null;
  if (pair && pair.kind !== 'unchanged') {
    return { kind: pair.kind, formatting: pair.formatting, pair, renamedId };
  }
  return renamedId
    ? { kind: 'changed', formatting: false, pair: null, renamedId }
    : null;
}

/**
 * True for a stop_times row that differs only in its number: taken back alone
 * it could collide with the trip's other rows, so its trip reverts instead.
 */
export function onlyRenumbered(
  changed: readonly string[],
  live: string,
  reference: string
): boolean {
  return (
    changed.length === 1 &&
    changed[0] === 'stop_sequence' &&
    seqNumber(live) !== seqNumber(reference)
  );
}

/**
 * The revert a raw-grid row of stop_times or shapes offers, from its group's
 * kind and its own diff. A stop_times row reverts alone, by its pair's
 * stop_sequence on each side; a shape reverts whole. A row of an added trip offers none:
 * its revert would delete the whole trip's stop_times. Nor does a row that
 * only has another number (`onlyRenumbered`). A row whose only
 * difference is its group's renamed id renames the group back: a shape by
 * reverting it whole, a trip's stop_times by renaming the trip
 * (`renameBack`).
 */
export function groupRowRevert(
  table: string,
  groupKind: DiffKind,
  row: GroupRowDiff | null
): {
  action: 'revert' | 'remove' | 'revertShape' | 'removeShape' | 'renameBack';
  rows?: RevertRow[];
} | null {
  const cols = GROUP_COLUMNS[table];
  if (!cols) {
    throw new Error(`[DiffGroupRows] ${table} is not diffed per group`);
  }
  if (table === 'shapes') {
    if (groupKind === 'added') {
      return { action: 'removeShape' };
    }
    return groupKind === 'changed' && (row?.pair || row?.renamedId)
      ? { action: 'revertShape' }
      : null;
  }
  if (groupKind === 'changed' && row?.renamedId && !row.pair) {
    return { action: 'renameBack' };
  }
  const live = row?.pair?.live;
  if (groupKind !== 'changed' || !live) {
    return null;
  }
  const reference = row.pair?.reference;
  if (
    reference &&
    onlyRenumbered(
      row.pair?.changed ?? [],
      live[cols.seq] ?? '',
      reference[cols.seq] ?? ''
    )
  ) {
    return null;
  }
  return {
    action: row.pair?.kind === 'added' ? 'remove' : 'revert',
    rows: [
      {
        live: live[cols.seq] ?? '',
        ...(reference && { reference: reference[cols.seq] ?? '' }),
      },
    ],
  };
}
