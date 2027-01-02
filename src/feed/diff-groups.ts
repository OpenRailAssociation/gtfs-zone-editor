/**
 * Grouped tables for diff mode: stop_times per trip and shapes per shape.
 * One entry per group id, with counts of rows added, removed and changed.
 *
 * Within a pair of groups, shape points pair by their sequence compared as
 * a number, so `01` and `1` pair, and a repeated sequence pairs only its
 * first row; stop_times pair by stop order (`diff-stop-pairs.ts`). Pairs keep
 * the row order of both sides, so a pair whose sequence differs is only
 * numbered differently: that is formatting. A group is added or removed when
 * only one side has it, else changed when any row is added, removed or
 * changed. It is formatting only when no row is added or removed and every
 * changed row is formatting only.
 *
 * Groups pair through the rename map of their id, and a cell that differs
 * only by a rename is equal. A renamed pair is keyed by its live id with
 * `renamedFrom`. A group whose rows only follow its id's rename has no
 * entry, unless the table defines that id (shapes): then it is changed,
 * with the id column listed, as a renamed row of an ordinary table.
 */

import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { CellComparer, canonFor } from './diff-cells';
import type { ReferenceStore } from './feed-reference';
import type { DiffEntry, DiffKind } from './feed-diff';

export interface DiffRowCounts {
  added: number;
  removed: number;
  changed: number;
  /** How many of `changed` are formatting only. */
  formatting: number;
}

/**
 * One differing group; `changed` is every column changed in any row, after
 * the own id column when the group was renamed.
 */
export interface GroupEntry extends DiffEntry {
  rows: DiffRowCounts;
}

/** One row of a group on either side. */
export interface DiffGroupRow {
  kind: DiffKind | 'unchanged';
  reference: Row | null;
  live: Row | null;
  /** Columns whose values differ (empty unless changed). */
  changed: string[];
  formatting: boolean;
}

export interface GroupResult {
  /** Group id to its entry, for groups with any difference. */
  entries: Map<string, GroupEntry>;
  addedColumns: string[];
  removedColumns: string[];
  /** The reference's columns, when the diff read them all. */
  refPresent?: Set<string>;
  /** The live columns per group, when the diff read every live group. */
  live?: GroupPresence;
}

export function emptyResult(): GroupResult {
  return { entries: new Map(), addedColumns: [], removedColumns: [] };
}

/** A row of each side, or null on the side that has none. */
export interface RowPair {
  reference: Row | null;
  live: Row | null;
}

/**
 * Pairs a group's rows, every row of both sides once, in the group's order.
 * `repeats` counts the rows whose sequence repeats an earlier one.
 */
export type RowPairer = (
  a: Row[],
  b: Row[]
) => { pairs: RowPair[]; repeats: number };

/**
 * Pairs rows by sequence value; only the first row with a value on each side
 * takes part. Ordered by the sequence as a number.
 */
export function pairBySequence(table: string, seqCol: string): RowPairer {
  const canon = canonFor(table, seqCol) ?? ((v: string) => v);
  const numberOf = (row: Row): number => {
    const v = row[seqCol] ?? '';
    const n = Number(v);
    return v !== '' && Number.isFinite(n) ? n : Infinity;
  };
  return (a, b) => {
    let repeats = 0;
    const firsts = (rows: Row[]): Map<string, Row> => {
      const out = new Map<string, Row>();
      for (const row of rows) {
        const seq = canon(row[seqCol] ?? '');
        if (out.has(seq)) {
          repeats++;
        } else {
          out.set(seq, row);
        }
      }
      return out;
    };
    const inA = new Set(firsts(a).values());
    const bySeq = firsts(b);
    const usedB = new Set<Row>();
    const pairs: RowPair[] = a.map((reference) => {
      const live =
        (inA.has(reference) && bySeq.get(canon(reference[seqCol] ?? ''))) ||
        null;
      if (live) {
        usedB.add(live);
      }
      return { reference, live };
    });
    for (const live of b) {
      if (!usedB.has(live)) {
        pairs.push({ reference: null, live });
      }
    }
    // Stable sort: rows with the same sequence keep reference, then live order.
    pairs.sort(
      (x, y) =>
        numberOf((x.live ?? x.reference)!) -
          numberOf((y.live ?? y.reference)!) || 0
    );
    return { pairs, repeats };
  };
}

function zeroCounts(): DiffRowCounts {
  return { added: 0, removed: 0, changed: 0, formatting: 0 };
}

export interface GroupComparison {
  counts: DiffRowCounts;
  /** Columns changed in any row, in column order. */
  changed: string[];
  /** Every row of both sides, in the group's order. */
  rows: DiffGroupRow[];
  repeats: number;
}

/** Compares groups of `cmp.table` row by row, as `pairRows` pairs them. */
export class GroupComparer {
  constructor(
    readonly cmp: CellComparer,
    private readonly seqCol: string,
    private readonly pairRows: RowPairer
  ) {}

  /** Compare one group's rows; `a` from the reference, `b` from live. */
  compare(a: Row[], b: Row[]): GroupComparison {
    const { cmp } = this;
    const counts = zeroCounts();
    const changedCols = new Set<string>();
    const { pairs, repeats } = this.pairRows(a, b);
    const rows = pairs.map(({ reference, live }): DiffGroupRow => {
      if (!reference || !live) {
        const kind = live ? 'added' : 'removed';
        counts[kind]++;
        return { kind, reference, live, changed: [], formatting: false };
      }
      const changed: string[] = [];
      let real = false;
      cmp.cols.forEach((col, c) => {
        const kind = cmp.cell(c, reference[col], live[col]);
        if (kind === 'equal' || kind === 'renamed') {
          return;
        }
        changed.push(col);
        changedCols.add(col);
        if (kind !== 'formatting' && col !== this.seqCol) {
          real = true;
        }
      });
      const formatting = changed.length > 0 && !real;
      if (changed.length > 0) {
        counts.changed++;
      }
      if (formatting) {
        counts.formatting++;
      }
      return {
        kind: changed.length > 0 ? 'changed' : 'unchanged',
        reference,
        live,
        changed,
        formatting,
      };
    });
    return {
      counts,
      changed: cmp.cols.filter((c) => changedCols.has(c)),
      rows,
      repeats,
    };
  }
}

/**
 * The entry for a compared group pair, or null when nothing differs. `from`
 * is the reference id when the pair was renamed, `ownCol` the id column the
 * table defines, if any.
 */
export function pairEntry(
  c: GroupComparison,
  from: string | null,
  ownCol: string | null
): GroupEntry | null {
  const { added, removed, changed, formatting } = c.counts;
  const entry: GroupEntry | null =
    added + removed + changed === 0
      ? null
      : {
          kind: 'changed',
          changed: c.changed,
          formatting: added === 0 && removed === 0 && formatting === changed,
          rows: c.counts,
        };
  if (from === null) {
    return entry;
  }
  if (ownCol === null) {
    return entry && { ...entry, renamedFrom: from };
  }
  return {
    kind: 'changed',
    changed: [ownCol, ...(entry?.changed ?? [])],
    formatting: false,
    rows: entry?.rows ?? zeroCounts(),
    renamedFrom: from,
  };
}

/** The entry for a group with `n` rows on one side only. */
export function oneSided(kind: 'added' | 'removed', n: number): GroupEntry {
  return {
    kind,
    changed: [],
    formatting: false,
    rows: { ...zeroCounts(), [kind]: n },
  };
}

/** A group's id on each side, through a rename map. */
export interface GroupIds {
  ref: string;
  live: string;
}

/**
 * The ids of the group named by `id`, a reference or live id, through `map`
 * (reference id to live id) and its inverse `back`. Mapped ids exist on
 * one side only, so `id` names at most one pair.
 */
export function groupIds(
  id: string,
  map: Map<string, string>,
  back: Map<string, string>
): GroupIds {
  const live = map.get(id);
  if (live !== undefined) {
    return { ref: id, live };
  }
  const ref = back.get(id);
  return ref !== undefined ? { ref, live: id } : { ref: id, live: id };
}

/**
 * The entry for group `ids` compared from both stores, with its key: the
 * reference id when only the reference has rows, else the live id. Null
 * when nothing differs or neither side has rows.
 */
export function groupEntry(
  c: GroupComparison,
  ids: GroupIds,
  ownCol: string | null
): [string, GroupEntry] | null {
  const n = c.rows.length;
  if (n === 0) {
    return null;
  }
  if (c.counts.removed === n) {
    return [ids.ref, oneSided('removed', n)];
  }
  if (c.counts.added === n) {
    return [ids.live, oneSided('added', n)];
  }
  const from = ids.ref === ids.live ? null : ids.ref;
  const entry = pairEntry(c, from, ownCol);
  return entry && [ids.live, entry];
}

/** Columns of `table` on either side, reference order first. */
export function columnsOf(
  ref: ReferenceStore,
  live: ReferenceStore,
  table: string
): string[] {
  const colsA = ref.hasTable(table) ? ref.columns(table) : [];
  const colsB = live.hasTable(table) ? live.columns(table) : [];
  return [...colsA, ...colsB.filter((c) => !colsA.includes(c))];
}

/** Fill `out`'s column lists from each side's present columns. */
export function oneSidedColumns(
  out: { addedColumns: string[]; removedColumns: string[] },
  cols: string[],
  presentA: Set<string>,
  presentB: Set<string>
): void {
  for (const col of cols) {
    if (presentB.has(col) && !presentA.has(col)) {
      out.addedColumns.push(col);
    } else if (presentA.has(col) && !presentB.has(col)) {
      out.removedColumns.push(col);
    }
  }
}

/**
 * Per group id, the columns with a value in any of its rows, and per
 * distinct column set how many groups have it. Setting a group again
 * replaces its columns, so a column added to one group and taken back
 * leaves no count.
 */
export class GroupPresence {
  private byGroup = new Map<string, readonly string[]>();
  /** Groups per distinct column set; most groups share theirs. */
  private counts = new Map<readonly string[], number>();
  private interned = new Map<string, readonly string[]>();
  /** Sets given more than once (trips sharing a pattern), by identity. */
  private bySet = new WeakMap<Set<string>, readonly string[]>();

  /** `cols` may be shared with other groups but must not change after. */
  set(id: string, cols: Set<string>): void {
    const was = this.byGroup.get(id);
    if (was) {
      const n = this.counts.get(was)! - 1;
      if (n === 0) {
        this.counts.delete(was);
      } else {
        this.counts.set(was, n);
      }
    }
    if (cols.size === 0) {
      this.byGroup.delete(id);
      return;
    }
    let list = this.bySet.get(cols);
    if (!list) {
      const sorted = [...cols].sort();
      const key = sorted.join('\n');
      list = this.interned.get(key) ?? sorted;
      this.interned.set(key, list);
      this.bySet.set(cols, list);
    }
    this.byGroup.set(id, list);
    this.counts.set(list, (this.counts.get(list) ?? 0) + 1);
  }

  /** Columns with a value in any group. */
  present(): Set<string> {
    const out = new Set<string>();
    for (const list of this.counts.keys()) {
      list.forEach((col) => out.add(col));
    }
    return out;
  }

  /** True when any group has a row: every row holds its group id. */
  hasRows(): boolean {
    return this.byGroup.size > 0;
  }
}
