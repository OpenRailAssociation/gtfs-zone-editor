/**
 * Revert ops for diff mode (runs in the feed worker): the patch ops that
 * take one diff entry, or some fields of it, back to the reference.
 *
 * Values written are reference rows read through the rename maps, so a
 * reverted row points at the live ids of renamed entities. A changed row is
 * updated (a field, or every changed field); a table keyed on all fields,
 * or with no spec key, deletes the live row and inserts the reverted one.
 * A removed row is inserted again with the rows it owns (`OWNED_ROWS`) and
 * every missing row it points at (`parents`), recursively; the removed rows
 * pointing at it (`children`) are listed, and restored only when asked. An
 * added row is deleted with the added rows it owns. Shapes revert whole.
 *
 * A trip's stop_times revert whole, to the reference's rows and numbers, or
 * row by row, each named by its pair's stop_sequence on both sides. A row
 * reverted alone keeps its place among the trip's live rows: it takes its
 * reference number only where that fits there, a restored one else a free
 * number, shifting rows up to the next gap when there is none. Translations
 * naming a row follow it to its new number, go with a removed one and come
 * back from the reference with a restored one.
 *
 * A row's own renamed id is not written: the result names the rename to
 * take back (`rename`), which the main thread plans with its cascade
 * (`renamePlan`) and sends in the same batch. Shapes have no natural key to
 * plan a rename on, so a renamed shape is written back here, its points
 * under the reference id and the trips naming it re-pointed
 * (`renameInOps`).
 */

import { getGTFSPrimaryKey } from 'gtfs-zone-web-common/gtfs/spec/primary-keys';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { t } from '../i18n/messages';
import { GTFS_FOREIGN_KEYS } from '../types/gtfs';
import type { PatchRename, SingleGTFSPatch } from '../types/patch';
import type { ReferenceStore } from './feed-reference';
import type { DiffEntity, DiffGroupEntity } from './feed-diff';
import { GROUPED, keyOf } from './patch-apply';
import { deleteOp, insertOp, updateOp } from './patch-build';
import {
  needsTranslations,
  tripRewriteOps,
  type TripRewrite,
} from './stop-time-ops';
import {
  adoptSequences,
  insertSequence,
  keepSequences,
} from '../utils/stop-sequence';

/**
 * Tables whose removed entity and its group-table rows share a key: a
 * trip's page and its stop_times are one entity.
 */
export const COMPANIONS: Record<string, string> = {
  trips: 'stop_times',
  stop_times: 'trips',
};

/**
 * Rows that belong to an entity and come and go with it: a restored trip
 * brings its stop_times and frequencies, a deleted one takes them along.
 */
export const OWNED_ROWS: Record<string, { table: string; field: string }[]> = {
  trips: [
    { table: 'stop_times', field: 'trip_id' },
    { table: 'frequencies', field: 'trip_id' },
  ],
  calendar: [{ table: 'calendar_dates', field: 'service_id' }],
  routes: [{ table: 'route_networks', field: 'route_id' }],
};

/** The id column each table defines, which a rename changes. */
const OWN_ID: Record<string, string> = {
  agency: 'agency_id',
  routes: 'route_id',
  stops: 'stop_id',
  calendar: 'service_id',
  trips: 'trip_id',
  shapes: 'shape_id',
};

/**
 * One row pair of a stop_times entry by the raw stop_sequence on each side;
 * a side left out must be missing from the pair, so a removed row
 * (reference only) never matches a changed one sharing its value.
 */
export interface RevertRow {
  live?: string;
  reference?: string;
}

export interface RevertRequest {
  table: string;
  /** The diff entry's key (a trip_id for stop_times, a shape_id for shapes). */
  key: string;
  /** Revert only these columns of a changed row; a removed or added one ignores it. */
  fields?: string[];
  /** stop_times: revert only these rows, each named by its pair's sequences. */
  rows?: RevertRow[];
  /** Restore the removed rows that point at a restored entity too. */
  children?: boolean;
}

/** One diff entry a revert writes besides the one asked for. */
export interface RevertRef {
  table: string;
  key: string;
}

export interface DiffRevert {
  /** Deletes first, then updates, then inserts; send as one batch. */
  ops: SingleGTFSPatch[];
  label: string;
  /**
   * The entry's own id was renamed: rename `from` (live) back to `to`
   * (reference). Not part of `ops`.
   */
  rename?: PatchRename;
  /** `ops` already perform `rename` (a shape); send it with them as is. */
  renameInOps?: true;
  /** Removed entries restored because a written row points at them. */
  parents: RevertRef[];
  /**
   * Removed entries pointing at the restored entity; in `ops` only when
   * `children` was asked.
   */
  children: RevertRef[];
}

/** What a revert reads from the diff and both stores. */
export interface RevertSource {
  live: ReferenceStore;
  reference: ReferenceStore;
  /** The entry with both sides, as `FeedDiff.entity` gives it (raw rows). */
  entity(table: string, key: string): DiffEntity | DiffGroupEntity | null;
  /** A reference row with its ids read through the rename maps. */
  mapRow(table: string, row: Row): Row;
  /**
   * Entries of `kind` in `table` with their row: the raw reference row for
   * removed ones, the live row for added ones; null for stop_times and shapes.
   */
  entries(
    table: string,
    kind: 'removed' | 'added'
  ): { key: string; row: Row | null }[];
}

/** Foreign keys per referencing table, to targets a revert can restore. */
const FKS = new Map<string, { field: string; targets: RevertField[] }[]>();
/** Per `table.field` target, the referencing tables and fields. */
const REFERRERS = new Map<string, RevertField[]>();

interface RevertField {
  table: string;
  field: string;
}

for (const ref of GTFS_FOREIGN_KEYS) {
  if (!ref.file.endsWith('.txt')) {
    continue;
  }
  const table = ref.file.slice(0, -4);
  // Only a target's first key field names whole rows to restore; routes.network_id
  // is never written outside export.
  const targets = ref.targets
    .filter((tg) => tg.file.endsWith('.txt'))
    .map((tg) => ({ table: tg.file.slice(0, -4), field: tg.field }))
    .filter((tg) => getGTFSPrimaryKey(tg.table)?.fields[0] === tg.field);
  if (targets.length === 0) {
    continue;
  }
  const list = FKS.get(table) ?? [];
  list.push({ field: ref.field, targets });
  FKS.set(table, list);
  for (const tg of targets) {
    const at = `${tg.table}.${tg.field}`;
    REFERRERS.set(at, [
      ...(REFERRERS.get(at) ?? []),
      { table, field: ref.field },
    ]);
  }
}

/** Tables keyed on every field: any change re-keys, so rows are replaced. */
function replacedWhole(table: string): boolean {
  const pk = getGTFSPrimaryKey(table);
  return !pk || pk.type === 'all_fields';
}

function fileOf(table: string): string {
  return `${table}.txt`;
}

function pick(row: Row, fields: string[]): Row {
  return Object.fromEntries(fields.map((f) => [f, row[f] ?? '']));
}

/** `insertOp`, also for tables the spec does not know. */
function insertRow(table: string, row: Row): SingleGTFSPatch {
  if (getGTFSPrimaryKey(table)) {
    return insertOp(table, row);
  }
  const id = keyOf(table, row);
  return {
    op: 'insert',
    source: { table, id },
    forward: { record: { ...row } },
    inverse: { id },
  };
}

/** `deleteOp`, also for tables the spec does not know. */
function deleteRow(table: string, row: Row): SingleGTFSPatch {
  if (getGTFSPrimaryKey(table)) {
    return deleteOp(table, row);
  }
  const id = keyOf(table, row);
  return {
    op: 'delete',
    source: { table, id },
    forward: { id },
    inverse: { record: { ...row } },
  };
}

/** The translations naming a trip's stop_times by `record_id`. */
function translationsOf(s: ReferenceStore, trip: string): Row[] {
  return s.hasTable('translations')
    ? s
        .find('translations', 'record_id', trip)
        .map(({ row }) => row)
        .filter((row) => row.table_name === 'stop_times')
    : [];
}

class Planner {
  private deletes: SingleGTFSPatch[] = [];
  private updates: SingleGTFSPatch[] = [];
  private inserts: SingleGTFSPatch[] = [];
  /** Entries already written, `table\0key`. */
  private done = new Set<string>();
  /** Foreign key values already checked, `table\0field\0value`. */
  private checked = new Set<string>();
  /** Per table, kind and field: value to the entries holding it. */
  private index = new Map<string, Map<string, string[]>>();
  readonly parents: RevertRef[] = [];

  constructor(private readonly src: RevertSource) {}

  ops(): SingleGTFSPatch[] {
    return [...this.deletes, ...this.updates, ...this.inserts];
  }

  /** Keys of `kind` entries of `table` whose `field` is `value` (mapped). */
  private keysWith(
    table: string,
    kind: 'removed' | 'added',
    field: string,
    value: string
  ): string[] {
    const at = `${table}\0${kind}\0${field}`;
    let byValue = this.index.get(at);
    if (!byValue) {
      byValue = new Map();
      for (const { key, row } of this.src.entries(table, kind)) {
        // A group entry's key is its group id.
        const v =
          row === null
            ? key
            : kind === 'removed'
              ? (this.src.mapRow(table, row)[field] ?? '')
              : (row[field] ?? '');
        byValue.set(v, [...(byValue.get(v) ?? []), key]);
      }
      this.index.set(at, byValue);
    }
    return byValue.get(value) ?? [];
  }

  private liveHas(table: string, field: string, value: string): boolean {
    const live = this.src.live;
    if (table === 'stop_times') {
      return live.stopTimesForTrip(value).length > 0;
    }
    if (table === 'shapes') {
      return live.shapeRows(value).length > 0;
    }
    return live.hasTable(table) && live.find(table, field, value).length > 0;
  }

  /** Restore the missing rows `row`'s foreign keys in `fields` point at. */
  private parentsOf(table: string, row: Row, fields?: string[]): void {
    for (const { field, targets } of FKS.get(table) ?? []) {
      const value = row[field] ?? '';
      if (value === '' || (fields && !fields.includes(field))) {
        continue;
      }
      const seen = `${table}\0${field}\0${value}`;
      if (this.checked.has(seen)) {
        continue;
      }
      this.checked.add(seen);
      if (targets.some((tg) => this.liveHas(tg.table, tg.field, value))) {
        continue;
      }
      for (const tg of targets) {
        for (const key of this.keysWith(tg.table, 'removed', tg.field, value)) {
          if (this.restore(tg.table, key)) {
            this.parents.push({ table: tg.table, key });
          }
        }
      }
    }
  }

  /** Insert a removed entry with its owned rows and missing parents. */
  restore(table: string, key: string): boolean {
    const id = `${table}\0${key}`;
    if (this.done.has(id)) {
      return false;
    }
    const e = this.src.entity(table, key);
    if (e?.kind !== 'removed') {
      return false;
    }
    this.done.add(id);
    if ('pairs' in e) {
      for (const p of e.pairs) {
        if (p.reference) {
          this.insert(table, this.src.mapRow(table, p.reference));
        }
      }
      return true;
    }
    if (!e.reference) {
      return false;
    }
    const row = this.src.mapRow(table, e.reference);
    this.insert(table, row);
    for (const own of OWNED_ROWS[table] ?? []) {
      const value = row[own.field] ?? '';
      for (const k of this.keysWith(own.table, 'removed', own.field, value)) {
        this.restore(own.table, k);
      }
    }
    return true;
  }

  /** Delete an added entry with its added owned rows. */
  remove(table: string, key: string): boolean {
    const id = `${table}\0${key}`;
    if (this.done.has(id)) {
      return false;
    }
    const e = this.src.entity(table, key);
    if (e?.kind !== 'added') {
      return false;
    }
    this.done.add(id);
    if ('pairs' in e) {
      for (const p of e.pairs) {
        if (p.live) {
          this.deletes.push(deleteRow(table, p.live));
        }
      }
      return true;
    }
    if (!e.live) {
      return false;
    }
    this.deletes.push(deleteRow(table, e.live));
    for (const own of OWNED_ROWS[table] ?? []) {
      const value = e.live[own.field] ?? '';
      for (const k of this.keysWith(own.table, 'added', own.field, value)) {
        this.remove(own.table, k);
      }
    }
    return true;
  }

  insert(table: string, row: Row): void {
    this.inserts.push(insertRow(table, row));
    this.parentsOf(table, row);
  }

  delete(table: string, row: Row): void {
    this.deletes.push(deleteRow(table, row));
  }

  /**
   * Rewrite one trip's stop_times, restoring the missing rows the `written`
   * ones point at in `fields` (every field of a restored row). `was` gives
   * the reference row of each restored one, by its index in `after`: it comes
   * back with the translations naming it there.
   */
  rewriteTrip(
    rewrite: TripRewrite,
    written: { row: Row; fields?: string[] }[],
    was: ReadonlyMap<number, Row>
  ): void {
    const { live } = this.src;
    const trip = rewrite.before[0].trip_id as string;
    const restored = rewrite.after.flatMap((row, i) => {
      const old = rewrite.origins[i] < 0 ? was.get(i) : undefined;
      return old
        ? translationsOf(this.src.reference, old.trip_id)
            .filter((tr) => tr.record_sub_id === old.stop_sequence)
            .map((tr) => ({
              ...tr,
              record_id: trip,
              record_sub_id: String(row.stop_sequence),
            }))
        : [];
    });
    const { deletes, updates, inserts } = tripRewriteOps(
      rewrite,
      needsTranslations(rewrite) || restored.length > 0
        ? translationsOf(live, trip)
        : [],
      restored
    );
    this.deletes.push(...deletes);
    this.updates.push(...updates);
    this.inserts.push(...inserts);
    written.forEach(({ row, fields }) =>
      this.parentsOf('stop_times', row, fields)
    );
  }

  /** Set `fields` of live row `live` to the reverted row's values. */
  update(table: string, live: Row, reverted: Row, fields: string[]): void {
    const after = pick(reverted, fields);
    if (replacedWhole(table)) {
      this.deletes.push(deleteRow(table, live));
      this.inserts.push(insertRow(table, { ...live, ...after }));
    } else {
      const op = updateOp(table, live, after);
      if (op) {
        this.updates.push(op);
      }
    }
    this.parentsOf(table, { ...live, ...after }, fields);
  }

  /** Removed entries pointing at `table`'s id `value`, outside its owned rows. */
  childrenOf(table: string, value: string): RevertRef[] {
    const own = getGTFSPrimaryKey(table)?.fields[0];
    if (!own || value === '') {
      return [];
    }
    const owned = new Set((OWNED_ROWS[table] ?? []).map((o) => o.table));
    const out: RevertRef[] = [];
    const seen = new Set<string>();
    for (const r of REFERRERS.get(`${table}.${own}`) ?? []) {
      if (r.table in GROUPED || owned.has(r.table)) {
        continue;
      }
      for (const key of this.keysWith(r.table, 'removed', r.field, value)) {
        const id = `${r.table}\0${key}`;
        if (!seen.has(id) && !this.done.has(id)) {
          seen.add(id);
          out.push({ table: r.table, key });
        }
      }
    }
    return out;
  }
}

/**
 * The ops that revert entry `req` to the reference; null when the entry is
 * not in the diff. Throws when a renamed id cannot be renamed back because
 * live already has the old id.
 */
export function planRevert(
  src: RevertSource,
  req: RevertRequest
): DiffRevert | null {
  const { table, key } = req;
  const e = src.entity(table, key);
  if (!e) {
    return null;
  }
  const plan = new Planner(src);
  const file = fileOf(table);
  let label: string;
  let rename: PatchRename | undefined;
  let renameInOps = false;
  let children: RevertRef[] = [];

  if (e.kind === 'removed') {
    plan.restore(table, key);
    const id =
      'pairs' in e
        ? key
        : (src.mapRow(table, e.reference!)[
            getGTFSPrimaryKey(table)?.fields[0] ?? ''
          ] ?? '');
    children = plan.childrenOf(table, id);
    if (req.children) {
      children.forEach((c) => plan.restore(c.table, c.key));
    }
    label = t('diff.revert.restore', { key, file });
  } else if (e.kind === 'added') {
    plan.remove(table, key);
    label = t('diff.revert.remove', { key, file });
  } else if ('pairs' in e) {
    ({
      label,
      rename,
      renameInOps = false,
    } = revertGroup(src, plan, e, table, req));
  } else {
    ({ label, rename } = revertRow(src, plan, e, table, req));
  }
  const ops = plan.ops();
  console.log(
    `[DiffRevert] ${table} ${key} (${e.kind}): ${ops.length} op(s), ${plan.parents.length} parent(s), ${children.length} child entr${children.length === 1 ? 'y' : 'ies'}${req.children ? ' restored' : ''}${rename ? `, rename ${rename.from} back to ${rename.to}` : ''}`
  );
  return {
    ops,
    label,
    ...(rename && { rename }),
    ...(renameInOps && { renameInOps: true as const }),
    parents: plan.parents,
    children,
  };
}

function renameBack(
  src: RevertSource,
  table: string,
  from: string,
  to: string
): PatchRename {
  const keyField = OWN_ID[table];
  const owner = table === 'calendar_dates' ? 'calendar' : table;
  const taken =
    owner === 'calendar'
      ? (src.live.hasTable('calendar') &&
          src.live.find('calendar', 'service_id', to).length > 0) ||
        (src.live.hasTable('calendar_dates') &&
          src.live.find('calendar_dates', 'service_id', to).length > 0)
      : owner === 'shapes'
        ? src.live.shapeRows(to).length > 0
        : src.live.hasTable(owner) &&
          src.live.find(owner, keyField, to).length > 0;
  if (taken) {
    throw new Error(
      `[DiffRevert] ${t('diff.revert.renameTaken', { from, to, file: fileOf(owner) })}`
    );
  }
  return { table: owner, keyField: OWN_ID[owner], from, to };
}

function revertRow(
  src: RevertSource,
  plan: Planner,
  e: DiffEntity,
  table: string,
  req: RevertRequest
): { label: string; rename?: PatchRename } {
  const file = fileOf(table);
  const ref = e.reference!;
  const live = e.live!;
  // A renamed service with no calendar row is an entry of its service_id only.
  if (table === 'calendar_dates' && !('date' in ref)) {
    const rename = renameBack(src, 'calendar', live.service_id, ref.service_id);
    return {
      label: t('diff.revert.rename', {
        from: rename.from,
        to: rename.to,
        file,
      }),
      rename,
    };
  }
  let fields = (req.fields ?? e.changed).filter((f) => e.changed.includes(f));
  const own = OWN_ID[table];
  let rename: PatchRename | undefined;
  if (e.renamedFrom !== undefined && own && fields.includes(own)) {
    rename = renameBack(src, table, live[own] ?? '', ref[own] ?? '');
    fields = fields.filter((f) => f !== own);
  }
  if (fields.length > 0) {
    plan.update(table, live, src.mapRow(table, ref), fields);
  }
  const label =
    req.fields === undefined
      ? t('diff.revert.row', { key: e.key, file })
      : fields.length === 0 && rename
        ? t('diff.revert.rename', { from: rename.from, to: rename.to, file })
        : t('diff.revert.fields', {
            fields: [...fields, ...(rename ? [own] : [])].join(', '),
            key: e.key,
            file,
          });
  return { label, ...(rename && { rename }) };
}

/** A pair side's stop_sequence as a `RevertRow` names it; undefined when the side is missing. */
function sequenceOf(row: Row | null): string | undefined {
  return row ? (row.stop_sequence ?? '') : undefined;
}

/** Rewrite a changed trip's stop_times to the reference's, numbers included. */
function revertTrip(src: RevertSource, plan: Planner, e: DiffGroupEntity) {
  const before: Row[] = [];
  const after: Row[] = [];
  const origins: number[] = [];
  const was = new Map<number, Row>();
  const written: { row: Row; fields?: string[] }[] = [];
  for (const p of e.pairs) {
    if (p.reference) {
      const row = src.mapRow('stop_times', p.reference);
      after.push(row);
      origins.push(p.live ? before.length : -1);
      if (!p.live) {
        was.set(after.length - 1, p.reference);
      }
      if (p.kind !== 'unchanged') {
        written.push({ row, ...(p.live && { fields: p.changed }) });
      }
    }
    if (p.live) {
      before.push(p.live);
    }
  }
  plan.rewriteTrip({ before, after, origins }, written, was);
}

/**
 * Revert the pairs of a changed trip that `req` names, or `req.fields` of
 * them, among its other live rows. Returns how many rows that writes.
 */
function revertStops(
  src: RevertSource,
  plan: Planner,
  e: DiffGroupEntity,
  req: RevertRequest
): number {
  const { rows, fields } = req;
  const before: Row[] = [];
  const after: Row[] = [];
  const origins: number[] = [];
  const written: { row: Row; fields?: string[] }[] = [];
  /** By index in `after`: restored rows, and rows asked to renumber. */
  const was = new Map<number, Row>();
  const wanted = new Map<number, string>();
  let removed = 0;
  for (const p of e.pairs) {
    const asked =
      p.kind !== 'unchanged' &&
      (!rows ||
        rows.some(
          (r) =>
            r.live === sequenceOf(p.live) &&
            r.reference === sequenceOf(p.reference)
        ));
    const origin = p.live ? before.push(p.live) - 1 : -1;
    if (asked && p.kind === 'changed') {
      const reference = src.mapRow('stop_times', p.reference!);
      const back = p.changed.filter((f) => !fields || fields.includes(f));
      const cells = back.filter((f) => f !== 'stop_sequence');
      const row = { ...p.live!, ...pick(reference, cells) };
      if (cells.length > 0) {
        written.push({ row, fields: cells });
      }
      if (back.length > cells.length) {
        wanted.set(after.length, reference.stop_sequence ?? '');
      }
      after.push(row);
      origins.push(origin);
    } else if (asked && !fields && p.kind === 'removed') {
      const row = src.mapRow('stop_times', p.reference!);
      written.push({ row });
      was.set(after.length, p.reference!);
      after.push(row);
      origins.push(-1);
    } else if (asked && !fields && p.kind === 'added') {
      removed++;
    } else if (p.live) {
      after.push(p.live);
      origins.push(origin);
    }
  }
  if (written.length + removed + wanted.size === 0) {
    return 0;
  }
  let sequences = keepSequences(
    after.flatMap((row, i) => (origins[i] < 0 ? [] : [row.stop_sequence ?? '']))
  );
  for (const at of was.keys()) {
    sequences = insertSequence(sequences, at, after[at].stop_sequence ?? '');
  }
  const placed = adoptSequences(sequences, wanted);
  const onlyRenumbered = [...wanted.keys()].filter(
    (i) =>
      placed[i] !== sequences[i] && !written.some((w) => w.row === after[i])
  ).length;
  plan.rewriteTrip(
    {
      before,
      after: after.map((row, i) => ({ ...row, stop_sequence: placed[i] })),
      origins,
    },
    written,
    was
  );
  return written.length + removed + onlyRenumbered;
}

function revertGroup(
  src: RevertSource,
  plan: Planner,
  e: DiffGroupEntity,
  table: string,
  req: RevertRequest
): { label: string; rename?: PatchRename; renameInOps?: boolean } {
  const file = fileOf(table);
  if (table === 'shapes') {
    const rename =
      e.renamedFrom !== undefined
        ? renameBack(src, table, e.key, e.renamedFrom)
        : undefined;
    const { added, removed, changed } = e.rows;
    if (rename || added + removed + changed > 0) {
      for (const p of e.pairs) {
        if (p.live) {
          plan.delete(table, p.live);
        }
        if (p.reference) {
          const row = src.mapRow(table, p.reference);
          plan.insert(table, rename ? { ...row, shape_id: rename.to } : row);
        }
      }
    }
    if (rename && src.live.hasTable('trips')) {
      for (const { row } of src.live.find('trips', 'shape_id', rename.from)) {
        plan.update('trips', row, { shape_id: rename.to }, ['shape_id']);
      }
    }
    return {
      label:
        rename && added + removed + changed === 0
          ? t('diff.revert.rename', { from: rename.from, to: rename.to, file })
          : t('diff.revert.row', { key: e.key, file }),
      ...(rename && { rename, renameInOps: true }),
    };
  }
  if (req.rows || req.fields) {
    const count = revertStops(src, plan, e, req);
    return { label: t('diff.revert.rows', { count, key: e.key, file }) };
  }
  revertTrip(src, plan, e);
  return { label: t('diff.revert.row', { key: e.key, file }) };
}
