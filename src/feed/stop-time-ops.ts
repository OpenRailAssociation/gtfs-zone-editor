/**
 * Patch ops that rewrite one trip's stop_times, and move the translations
 * naming its rows by `stop_sequence` along with them.
 */

import type { SingleGTFSPatch } from '../types/patch';
import { generateCompositeKeyFromRecord } from '../utils/gtfs-primary-keys';
import { deleteOp, insertOp, updateOp } from './patch-build';

type Values = Readonly<Record<string, unknown>>;

/** One trip's rows before and after an edit, both in trip order. */
export interface TripRewrite {
  before: readonly Values[];
  after: readonly Values[];
  /** Per `after` row, the index of the `before` row it was, or -1. */
  origins: readonly number[];
}

export interface TripRewriteOps {
  /** Apply before `updates` and `inserts`: an insert may reuse a key. */
  deletes: SingleGTFSPatch[];
  updates: SingleGTFSPatch[];
  inserts: SingleGTFSPatch[];
}

function sequenceOf(row: Values): string {
  return String(row.stop_sequence ?? '');
}

/**
 * Whether a row changes its number or goes, so that the trip's translations
 * have to follow.
 */
export function needsTranslations({
  before,
  after,
  origins,
}: TripRewrite): boolean {
  return (
    origins.filter((origin) => origin >= 0).length < before.length ||
    after.some(
      (row, i) =>
        origins[i] >= 0 && sequenceOf(row) !== sequenceOf(before[origins[i]])
    )
  );
}

function repeats(rows: readonly Values[]): boolean {
  return new Set(rows.map(sequenceOf)).size < rows.length;
}

function byTrip<T>(items: readonly T[], rowOf: (item: T) => Values) {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const trip = String(rowOf(item).trip_id ?? '');
    const list = out.get(trip);
    if (list) {
      list.push(item);
    } else {
      out.set(trip, [item]);
    }
  }
  return out;
}

function sameValues(a: Values, b: Values): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
    (col) => String(a[col] ?? '') === String(b[col] ?? '')
  );
}

/** A row as it was read, and as it is wanted. */
export interface StopTimeUpdate {
  before: Values;
  after: Values;
}

/**
 * Ops writing single rows, where
 * `rows` is every row of their trips, in trip order. An update names its row
 * by number, so a trip that repeats one, before or after, is written whole.
 */
export function stopTimeUpdateOps(
  rows: readonly Values[],
  edits: readonly StopTimeUpdate[]
): SingleGTFSPatch[] {
  const trips = byTrip(rows, (row) => row);
  const ops: (SingleGTFSPatch | null)[] = [];
  for (const [trip, own] of byTrip(edits, (edit) => edit.before)) {
    const before = trips.get(trip) ?? [];
    const after = [...before];
    const missing = own.filter((edit) => {
      const at = before.findIndex(
        (row, i) => after[i] === row && sameValues(row, edit.before)
      );
      if (at >= 0) {
        after[at] = edit.after;
      }
      return at < 0;
    });
    if (!repeats(before) && !repeats(after)) {
      ops.push(
        ...own.map((edit) => updateOp('stop_times', edit.before, edit.after))
      );
      continue;
    }
    if (missing.length > 0) {
      throw new Error(
        `[StopTimeOps] trip ${trip} repeats a stop_sequence and no longer has the edited row`
      );
    }
    const origins = before.map((_, i) => i);
    const { deletes, inserts } = stopTimeOps({ before, after, origins });
    ops.push(...deletes, ...inserts);
  }
  return ops.filter((op) => op !== null);
}

function blank(row: Values): Values {
  return Object.fromEntries(Object.keys(row).map((col) => [col, '']));
}

function stopTimeOps({ before, after }: TripRewrite): TripRewriteOps {
  const keyed = new Map(before.map((row) => [sequenceOf(row), row]));
  const kept = new Set(after.map(sequenceOf));
  if (repeats(before) || repeats(after)) {
    // A repeated key names no single row.
    return {
      deletes: before.map((row) => deleteOp('stop_times', row)),
      updates: [],
      inserts: after.map((row) => insertOp('stop_times', row)),
    };
  }
  return {
    deletes: before
      .filter((row) => !kept.has(sequenceOf(row)))
      .map((row) => deleteOp('stop_times', row)),
    updates: after.flatMap((row) => {
      const was = keyed.get(sequenceOf(row));
      // The number can now name another row, one without some of these columns.
      return (
        (was && updateOp('stop_times', was, { ...blank(was), ...row })) ?? []
      );
    }),
    inserts: after
      .filter((row) => !keyed.has(sequenceOf(row)))
      .map((row) => insertOp('stop_times', row)),
  };
}

/**
 * Each translation follows its row to the row's new number, and goes with a
 * row that is gone. One naming no row stays, unless a moved or restored
 * translation takes its key.
 */
function translationOps(
  { before, after, origins }: TripRewrite,
  translations: readonly Values[],
  restored: readonly Values[]
): Pick<TripRewriteOps, 'deletes' | 'inserts'> {
  const target = new Map<string, string | null>(
    before.map((row) => [sequenceOf(row), null])
  );
  after.forEach((row, i) => {
    const from = origins[i] < 0 ? null : sequenceOf(before[origins[i]]);
    // With a repeated number, the first row left keeps the translation.
    if (from !== null && target.get(from) === null) {
      target.set(from, sequenceOf(row));
    }
  });

  const deletes: Values[] = [];
  const inserts: Values[] = [...restored];
  const staying: Values[] = [];
  for (const row of translations) {
    const from = String(row.record_sub_id ?? '');
    const to = target.get(from);
    if (to === undefined || to === from) {
      staying.push(row);
      continue;
    }
    deletes.push(row);
    if (to !== null) {
      inserts.push({ ...row, record_sub_id: to });
    }
  }
  const keyOf = (row: Values) =>
    generateCompositeKeyFromRecord('translations', row);
  const taken = new Set(inserts.map(keyOf));
  deletes.push(...staying.filter((row) => taken.has(keyOf(row))));
  return {
    deletes: deletes.map((row) => deleteOp('translations', row)),
    inserts: inserts.map((row) => insertOp('translations', row)),
  };
}

/**
 * The ops of a rewrite, one undo step when sent together. `translations` are
 * the rows of translations.txt naming this trip's stop_times by `record_id`,
 * wanted only when `needsTranslations`; `restored` are ones to add, naming
 * `after` rows with no origin by their new number.
 */
export function tripRewriteOps(
  rewrite: TripRewrite,
  translations: readonly Values[] = [],
  restored: readonly Values[] = []
): TripRewriteOps {
  const { deletes, updates, inserts } = stopTimeOps(rewrite);
  const moved = translationOps(rewrite, translations, restored);
  return {
    deletes: [...deletes, ...moved.deletes],
    updates,
    inserts: [...inserts, ...moved.inserts],
  };
}
