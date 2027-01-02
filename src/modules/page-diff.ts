/**
 * The diff of the rows an open page shows, for its fields to read
 * synchronously while they render (ADR 0001). A page awaits `loadDiff` for
 * its rows, then each field asks `fieldDiff`. Cleared whenever diff mode
 * changes (on, off, or a summary refresh after an edit) and when the feed is
 * replaced; listeners of `onPageDiffChanged` then redraw.
 *
 * Tables are store names (`stops`, not `stops.txt`), keys the diff's entry
 * keys, which for a keyed table are `generateCompositeKeyFromRecord`.
 */

import { getNaturalKeyField } from 'gtfs-zone-web-common/gtfs/spec/primary-keys';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { sameValueFor } from '../feed/diff-cells';
import { removedDiffKeys } from '../utils/diff-table';
import { GROUP_COLUMNS, type GroupRowDiff } from '../utils/diff-group-rows';
import { WHOLE_FILE, type DiffFileFeature } from '../feed/diff-files';
import type { EditorFeed } from '../feed/editor-feed';
import type {
  DiffCounts,
  DiffEntity,
  DiffEntry,
  DiffGroupEntity,
} from '../feed/feed-diff';
import type { DiffController } from './diff-controller';

export interface PageDiffDeps {
  feed: Pick<
    EditorFeed,
    'diffList' | 'diffEntities' | 'diffFileEntity' | 'onEdit' | 'onFeedReplaced'
  >;
  diff: Pick<DiffController, 'onChange' | 'view'>;
}

/** How one field of a live row differs from the reference. */
export interface FieldDiff {
  /**
   * `columnAdded`: the column has values in live only and this row gives it
   * one, so there is no old value to show.
   */
  state: 'changed' | 'columnAdded';
  /** Only formatting differs (`08:00:00` against `8:00:00`). */
  formatting: boolean;
  /** The reference value, raw; null for `columnAdded`. */
  old: string | null;
  /** The field is the row's id and the row was renamed from `old`. */
  renamed: boolean;
}

let deps: PageDiffDeps | null = null;
/** Bumps on every clear, so a load that spans one drops its result. */
let epoch = 0;
/** Bumps when diff mode changes or the feed is replaced, not on edits. */
let modeEpoch = 0;
/** Whether the last change seen had diff mode on. */
let wasOn = false;
const entryLists = new Map<string, Promise<Map<string, DiffEntry>>>();
const entities = new Map<string, DiffEntity | DiffGroupEntity>();
const features = new Map<string, Promise<DiffFileFeature | null>>();
const listeners = new Set<() => void>();

/**
 * A table's store name or a non-table file's name. A table's file name
 * (`shapes.txt`) matches nothing in the diff, so a page passing one would
 * silently show no diff; literals are refused here and the rest by `checkName`.
 */
type DiffName<T extends string> = T extends `${string}.txt` ? never : T;

function checkName(name: string): void {
  if (name.endsWith('.txt')) {
    throw new Error(
      `[PageDiff] ${name} is a file name; pass the store name (specStoreName)`
    );
  }
}

function entityId(table: string, key: string): string {
  return `${table}\u0000${key}`;
}

/** Wire the cache to the feed and diff mode. Call once, at startup. */
export function installPageDiff(newDeps: PageDiffDeps): void {
  if (deps) {
    throw new Error('[PageDiff] already installed');
  }
  deps = newDeps;
  wasOn = newDeps.diff.view.status === 'on';
  newDeps.diff.onChange((view) => {
    const on = view.status === 'on';
    if (!on && !wasOn) {
      return;
    }
    wasOn = on;
    clear('diff mode changed');
    emit();
  });
  // The worker updates its diff before the edit resolves, so the edit's own
  // redraw can read fresh entities instead of the ones from before it.
  newDeps.feed.onEdit(() => clear(null));
  newDeps.feed.onFeedReplaced(() => clear('feed replaced'));
}

/** True while diff mode is on and pages should show the diff. */
export function pageDiffOn(): boolean {
  return deps?.diff.view.status === 'on';
}

function clear(reason: string | null): void {
  epoch++;
  if (reason) {
    modeEpoch++;
  }
  entryLists.clear();
  entities.clear();
  features.clear();
  if (reason) {
    console.log(`[PageDiff] cleared: ${reason}`);
  }
}

/**
 * `read`'s result, or null when it failed because diff mode closed (or the
 * feed was replaced) while it ran: the worker drops its diff on close, so a
 * read that loses that race rejects, and the redraw after the change asks
 * again. Any other failure rethrows.
 */
async function readWhileOpen<T>(
  at: number,
  read: Promise<T>
): Promise<T | null> {
  try {
    return await read;
  } catch (err) {
    if (at !== modeEpoch || !pageDiffOn()) {
      console.log('[PageDiff] read dropped: diff mode changed while it ran');
      return null;
    }
    throw err;
  }
}

/**
 * A diff read made outside this cache, guarded as the cache's own are: null
 * when diff mode closed or the feed was replaced while it ran.
 */
export function guardDiffRead<T>(read: Promise<T>): Promise<T | null> {
  return readWhileOpen(modeEpoch, read);
}

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch (err) {
      console.error('[PageDiff] change listener threw:', err);
    }
  }
}

/**
 * Run `listener` after every clear that should redraw what shows the diff;
 * returns the unsubscribe.
 */
export function onPageDiffChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The table's entries, listed once per clear. Null while diff mode is off,
 * when the table does not differ, or when a clear overtook the listing.
 */
export async function diffEntries<T extends string>(
  table: DiffName<T>
): Promise<ReadonlyMap<string, DiffEntry> | null> {
  checkName(table);
  if (!deps || !pageDiffOn() || !deps.diff.view.summary?.[table]) {
    return null;
  }
  const feed = deps.feed;
  const at = epoch;
  const mode = modeEpoch;
  let list = entryLists.get(table);
  if (!list) {
    list = feed
      .diffList(table, 0, Number.MAX_SAFE_INTEGER)
      .then((entries) => new Map(entries.map((e) => [e.key, e])));
    entryLists.set(table, list);
    // A failed list is dropped so the next load asks again.
    list.catch(() => {
      if (entryLists.get(table) === list) {
        entryLists.delete(table);
      }
    });
  }
  const listed = await readWhileOpen(mode, list);
  return at === epoch ? listed : null;
}

/** Every differing table's and file's counts while diff mode is on. */
export function pageDiffSummary(): Readonly<Record<string, DiffCounts>> | null {
  return pageDiffOn() ? (deps?.diff.view.summary ?? null) : null;
}

/** The table's counts and one-sided columns while diff mode is on. */
export function tableDiffCounts<T extends string>(
  table: DiffName<T>
): DiffCounts | null {
  checkName(table);
  return pageDiffOn() ? (deps?.diff.view.summary?.[table] ?? null) : null;
}

/**
 * Fetch the diff of `keys` in `table` into the cache, so `entityDiff` and
 * `fieldDiff` can answer for them. Does nothing while diff mode is off. The
 * table's entry keys are listed once per clear; only keys among them are
 * fetched, in one call.
 */
export async function loadDiff<T extends string>(
  table: DiffName<T>,
  keys: string[]
): Promise<void> {
  const at = epoch;
  const mode = modeEpoch;
  const listed = await diffEntries(table);
  if (!deps || !listed || at !== epoch) {
    return;
  }
  const wanted = [
    ...new Set(
      keys.filter((k) => listed.has(k) && !entities.has(entityId(table, k)))
    ),
  ];
  if (wanted.length === 0) {
    return;
  }
  const found = await readWhileOpen(
    mode,
    deps.feed.diffEntities(table, wanted)
  );
  if (!found || at !== epoch) {
    return;
  }
  for (const entity of found) {
    entities.set(entityId(table, entity.key), entity);
  }
}

/**
 * Every removed entity of `table` with its reference row, from one fetch per
 * clear; empty while diff mode is off. Not for stop_times or shapes, whose
 * entities are whole trips and shapes rather than rows.
 */
export async function removedEntities<T extends string>(
  table: DiffName<T>
): Promise<Array<{ key: string; row: Row }>> {
  if (table === 'stop_times' || table === 'shapes') {
    throw new Error(`[PageDiff] removedEntities does not take ${table}`);
  }
  const at = epoch;
  const listed = await diffEntries(table);
  if (!listed || at !== epoch) {
    return [];
  }
  const keys = removedDiffKeys(listed);
  await loadDiff(table, keys);
  if (at !== epoch) {
    return [];
  }
  return keys.flatMap((key) => {
    const entity = entityDiff(table, key);
    return entity && 'reference' in entity && entity.reference
      ? [{ key, row: entity.reference }]
      : [];
  });
}

/**
 * Every changed entity of `table` whose `field` differs, with both rows, from
 * one fetch per clear; empty while diff mode is off.
 */
export async function changedEntities<T extends string>(
  table: DiffName<T>,
  field: string
): Promise<DiffEntity[]> {
  const at = epoch;
  const listed = await diffEntries(table);
  if (!listed || at !== epoch) {
    return [];
  }
  const keys = [...listed]
    .filter(([, e]) => e.kind === 'changed' && e.changed.includes(field))
    .map(([k]) => k);
  await loadDiff(table, keys);
  if (at !== epoch) {
    return [];
  }
  return keys.flatMap((key) => {
    const entity = entityDiff(table, key);
    return entity && 'reference' in entity ? [entity] : [];
  });
}

/**
 * One feature of non-table file `name` (`locations.geojson`) on both sides,
 * fetched once per clear; null while diff mode is off, when the feature does
 * not differ, or when a clear overtook the fetch.
 */
export async function loadFeatureDiff(
  name: string,
  key: string
): Promise<DiffFileFeature | null> {
  const at = epoch;
  const mode = modeEpoch;
  const listed = await diffEntries(name);
  if (!deps || !listed?.has(key) || key === WHOLE_FILE || at !== epoch) {
    return null;
  }
  const id = entityId(name, key);
  let found = features.get(id);
  if (!found) {
    const fetched = deps.feed
      .diffFileEntity(name, key)
      .then((e) => (e?.part === 'feature' ? e : null));
    found = fetched;
    features.set(id, fetched);
    // A failed fetch is dropped so the next load asks again.
    fetched.catch(() => {
      if (features.get(id) === fetched) {
        features.delete(id);
      }
    });
  }
  const feature = await readWhileOpen(mode, found);
  return at === epoch ? feature : null;
}

/** Every removed feature of non-table file `name`, with its reference side. */
export async function removedFeatures(
  name: string
): Promise<DiffFileFeature[]> {
  const at = epoch;
  const listed = await diffEntries(name);
  if (!listed || at !== epoch) {
    return [];
  }
  const keys = removedDiffKeys(listed).filter((k) => k !== WHOLE_FILE);
  const found = await Promise.all(keys.map((k) => loadFeatureDiff(name, k)));
  return at === epoch
    ? found.filter(
        (f): f is DiffFileFeature => f !== null && f.reference !== null
      )
    : [];
}

/** A loaded row's diff; null when it is unchanged or was not loaded. */
export function entityDiff<T extends string>(
  table: DiffName<T>,
  key: string
): DiffEntity | DiffGroupEntity | null {
  checkName(table);
  return entities.get(entityId(table, key)) ?? null;
}

/**
 * How `field` of a loaded, changed row differs; null when it does not, or
 * when the row is added (its title says so, not every field) or removed.
 */
export function fieldDiff<T extends string>(
  table: DiffName<T>,
  key: string,
  field: string
): FieldDiff | null {
  const entity = entityDiff(table, key);
  return entity && 'reference' in entity
    ? rowFieldDiff(table, entity, field)
    : null;
}

/** `fieldDiff` of a row at hand, a stop_times or shapes row included. */
export function rowFieldDiff(
  table: string,
  entity: DiffEntity,
  field: string
): FieldDiff | null {
  if (entity.kind !== 'changed' || !entity.changed.includes(field)) {
    return null;
  }
  return changedField(
    table,
    field,
    entity.reference?.[field] ?? '',
    entity.live?.[field] ?? '',
    entity.formatting,
    entity.renamedFrom !== undefined &&
      (GROUP_COLUMNS[table]?.id ?? getNaturalKeyField(table)) === field
  );
}

function changedField(
  table: string,
  field: string,
  old: string,
  now: string,
  formatting: boolean,
  renamed: boolean
): FieldDiff {
  const addedColumns = deps?.diff.view.summary?.[table]?.addedColumns ?? [];
  if (old === '' && addedColumns.includes(field)) {
    return {
      state: 'columnAdded',
      formatting: false,
      old: null,
      renamed: false,
    };
  }
  return {
    state: 'changed',
    formatting: formatting || (sameValueFor(table, field)?.(old, now) ?? false),
    old,
    renamed,
  };
}

/**
 * How `field` of a stop_times or shapes row differs, from the row's diff in
 * its group (`groupRowDiff`); null when it does not, or when the row is
 * added. A renamed group's id column differs on every row.
 */
export function groupFieldDiff<T extends string>(
  table: DiffName<T>,
  entity: DiffGroupEntity,
  row: GroupRowDiff,
  field: string
): FieldDiff | null {
  if (row.renamedId && GROUP_COLUMNS[table]?.id === field) {
    return {
      state: 'changed',
      formatting: false,
      old: entity.renamedFrom ?? '',
      renamed: true,
    };
  }
  const pair = row.pair;
  if (row.kind !== 'changed' || !pair || !pair.changed.includes(field)) {
    return null;
  }
  return changedField(
    table,
    field,
    pair.reference?.[field] ?? '',
    pair.live?.[field] ?? '',
    // Pairs keep the row order, so another number is no real change.
    pair.formatting || GROUP_COLUMNS[table]?.seq === field,
    false
  );
}
