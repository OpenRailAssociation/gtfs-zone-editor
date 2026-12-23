/**
 * Where a shown trip's `stop_times` diff lands in the timetable grid
 * (ADR 0001): each added, changed or removed row on the strip position of
 * its cell.
 */

import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { StopTimeRef } from 'gtfs-zone-web-common/gtfs/types';
import type { DiffGroupEntity } from '../feed/feed-diff';

export type StopTimeCellDiff =
  | { kind: 'added' }
  | {
      kind: 'changed';
      old: Row;
      fields: string[];
      formatting: boolean;
      /** A removed and an added row the grid shows as one renumbered row. */
      renumbered?: boolean;
    }
  | { kind: 'removed'; reference: Row };

type Pair = DiffGroupEntity['pairs'][number];

const NO_RENAMES: ReadonlyMap<string, string> = new Map();

function seqNumber(value: string | undefined): number {
  return value ? Number(value) : NaN;
}

/**
 * The row's strip ref: its location group or location, or its stop through
 * a rename and then folded into its station root, as the strip folds it.
 */
function refOf(
  row: Row,
  stopRenames: ReadonlyMap<string, string>,
  stationRoot: (stop_id: string) => string
): StopTimeRef | null {
  if (row.stop_id) {
    return {
      kind: 'stop',
      id: stationRoot(stopRenames.get(row.stop_id) ?? row.stop_id),
    };
  }
  if (row.location_group_id) {
    return { kind: 'location_group', id: row.location_group_id };
  }
  if (row.location_id) {
    return { kind: 'location', id: row.location_id };
  }
  return null;
}

function sameRef(a: StopTimeRef | null, b: StopTimeRef | null): boolean {
  return !!a && !!b && a.kind === b.kind && a.id === b.id;
}

/** Columns differing between a reference and a live row, stop_id through renames. */
function changedFields(
  reference: Row,
  live: Row,
  stopRenames: ReadonlyMap<string, string>
): string[] {
  const cols = new Set([...Object.keys(live), ...Object.keys(reference)]);
  return [...cols].filter((col) => {
    const old = reference[col] ?? '';
    const now = live[col] ?? '';
    return col === 'stop_id'
      ? (stopRenames.get(old) ?? old) !== now
      : old !== now;
  });
}

/**
 * The trip's `stop_times` diff by strip position. Added and changed rows sit
 * where their live row is; a removed row sits on the strip row of its stop,
 * between its paired neighbours when the trip passes the stop twice, and is
 * dropped when no strip row shows its stop. A stop folded into its station
 * on the strip counts as that station. A removed and an added row at the
 * same stop are one renumbered row.
 *
 * `editableStopTimes` is the trip's live rows by strip position, `stripRefs`
 * each strip position's ref, `stopRenames` reference stop_id to live stop_id,
 * `stationRoot` a live stop_id's topmost parent_station or the stop itself.
 */
export function stopTimeCellDiffs(
  entity: DiffGroupEntity,
  editableStopTimes: ReadonlyMap<number, { stop_sequence: string }>,
  stripRefs: readonly StopTimeRef[],
  stopRenames: ReadonlyMap<string, string>,
  stationRoot: (stop_id: string) => string
): Map<number, StopTimeCellDiff> {
  const positionBySeq = new Map<number, number>();
  for (const [position, st] of editableStopTimes) {
    positionBySeq.set(seqNumber(st.stop_sequence), position);
  }
  const livePosition = (row: Row | null): number | undefined =>
    row ? positionBySeq.get(seqNumber(row.stop_sequence)) : undefined;

  const pairs: Pair[] = entity.pairs;
  // Each removed pair's added partner at the same stop, matched in order.
  const renumbered = new Map<Pair, Pair>();
  const partnered = new Set<Pair>();
  for (const removed of pairs) {
    if (removed.kind !== 'removed' || !removed.reference) {
      continue;
    }
    const ref = refOf(removed.reference, stopRenames, stationRoot);
    const added = pairs.find(
      (p) =>
        p.kind === 'added' &&
        p.live &&
        !partnered.has(p) &&
        sameRef(refOf(p.live, NO_RENAMES, stationRoot), ref)
    );
    if (added) {
      renumbered.set(removed, added);
      partnered.add(added);
    }
  }

  const cells = new Map<number, StopTimeCellDiff>();
  const occupied = new Set(editableStopTimes.keys());
  const pendingRemoved: Array<{ index: number; reference: Row }> = [];
  // Strip position of each pair placed on the grid, for removed rows' range.
  const placed: Array<number | undefined> = pairs.map(() => undefined);

  pairs.forEach((pair, index) => {
    if (pair.kind === 'removed' && pair.reference) {
      const added = renumbered.get(pair);
      const position = added && livePosition(added.live);
      if (added?.live && position !== undefined) {
        cells.set(position, {
          kind: 'changed',
          old: pair.reference,
          fields: changedFields(pair.reference, added.live, stopRenames),
          formatting: false,
          renumbered: true,
        });
        placed[index] = position;
      } else if (!added) {
        pendingRemoved.push({ index, reference: pair.reference });
      }
      return;
    }
    const position = livePosition(pair.live);
    placed[index] = position;
    if (position === undefined || partnered.has(pair)) {
      return;
    }
    if (pair.kind === 'added') {
      cells.set(position, { kind: 'added' });
    } else if (pair.kind === 'changed' && pair.reference) {
      cells.set(position, {
        kind: 'changed',
        old: pair.reference,
        fields: pair.changed,
        formatting: pair.formatting,
      });
    }
  });

  let dropped = 0;
  for (const { index, reference } of pendingRemoved) {
    const ref = refOf(reference, stopRenames, stationRoot);
    const candidates = stripRefs.flatMap((strip, position) =>
      sameRef(strip, ref) && !occupied.has(position) && !cells.has(position)
        ? [position]
        : []
    );
    const before = placed
      .slice(0, index)
      .reverse()
      .find((p) => p !== undefined);
    const after = placed.slice(index + 1).find((p) => p !== undefined);
    const position =
      candidates.find(
        (p) =>
          (before === undefined || p > before) &&
          (after === undefined || p < after)
      ) ?? candidates[0];
    if (position === undefined) {
      dropped++;
      continue;
    }
    cells.set(position, { kind: 'removed', reference });
    placed[index] = position;
  }
  if (dropped > 0) {
    console.log(
      `[TimetableStopTimeDiff] ${dropped} removed stop_times of trip ${entity.key} have no strip row`
    );
  }
  return cells;
}
