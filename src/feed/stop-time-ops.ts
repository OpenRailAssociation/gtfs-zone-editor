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

function blank(row: Values): Values {
  return Object.fromEntries(Object.keys(row).map((col) => [col, '']));
}

function stopTimeOps({ before, after }: TripRewrite): TripRewriteOps {
  const keyed = new Map(before.map((row) => [sequenceOf(row), row]));
  const kept = new Set(after.map(sequenceOf));
  if (keyed.size < before.length || kept.size < after.length) {
    // A repeated key names no single row. Deleted last to first, so that an
    // undo inserts them again in their order.
    return {
      deletes: before.map((row) => deleteOp('stop_times', row)).reverse(),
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
