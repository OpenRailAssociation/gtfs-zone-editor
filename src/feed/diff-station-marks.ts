/**
 * The diff marks of what the map draws merged inside a station: a line per
 * pathway mode between two places, and a number badge at a place with several
 * nodes (web-common's `station-internals.ts`). One is marked when any row in it
 * differs, along the geometry the map gives it.
 *
 * A removed row marks what the live feed still draws where it was. With
 * nothing left there, it is drawn where the reference has it.
 */

import type { Feature, LineString, Point, Position } from 'geojson';
import {
  buildStationInternals,
  type InternalsPathway,
  type InternalsStop,
} from 'gtfs-zone-web-common/map/station-internals';
import {
  diffOwner,
  type DiffFeatureProps,
  type DiffGeometryInput,
} from './diff-geometry';
import type { DiffEntry } from './feed-diff';
import type { ReferenceStore } from './feed-reference';

/** What the map drew merged, as a click on its mark needs it. */
export interface DiffMergedProps extends DiffFeatureProps {
  station_id: string;
  /** The number of a badge, or on a line. */
  count: number;
  pathway_mode?: number;
  /** JSON arrays of the live rows. */
  stop_ids: string;
  pathway_ids: string;
  /** JSON array of the removed rows, as `MergedRow`. */
  removed: string;
}

/** A row by its table and its key in the feed that has it. */
export interface MergedRow {
  table: 'stops' | 'pathways';
  key: string;
}

type Merged = Feature<LineString | Point, DiffMergedProps>;

export interface StationMarks {
  lines: Feature<LineString, DiffMergedProps>[];
  stacks: Feature<Point, DiffMergedProps>[];
}

/** A line or badge as one feed has it. */
interface Drawn {
  geometry: LineString | Point;
  station_id: string;
  count: number;
  /** The `pathway_mode` of a line; undefined for a badge. */
  mode?: number;
  rows: MergedRow[];
  /** The stops that its pathways touch. */
  ends: string[];
}

/** In degrees, about two metres: more than nodes of one place are apart. */
const SAME_PLACE = 2e-5;

function drawnBy(s: ReferenceStore): { lines: Drawn[]; stacks: Drawn[] } {
  const rows = (table: string) =>
    s.hasTable(table) ? s.rows(table).map(({ row }) => row) : [];
  const pathways = rows('pathways') as InternalsPathway[];
  const ends = new Map(
    pathways.map(({ pathway_id, from_stop_id, to_stop_id }) => [
      String(pathway_id),
      [String(from_stop_id), String(to_stop_id)],
    ])
  );
  const built = buildStationInternals(
    rows('stops') as InternalsStop[],
    pathways
  );
  const drawn = (
    geometry: Drawn['geometry'],
    props: {
      station_id: string;
      count: number;
      pathway_ids: string;
      pathway_mode?: number;
    },
    stop_ids: string[]
  ): Drawn => {
    const ids = JSON.parse(props.pathway_ids) as string[];
    return {
      geometry,
      station_id: props.station_id,
      count: props.count,
      mode: props.pathway_mode,
      rows: [
        ...stop_ids.map((key) => ({ table: 'stops' as const, key })),
        ...ids.map((key) => ({ table: 'pathways' as const, key })),
      ],
      ends: [...new Set(ids.flatMap((id) => ends.get(id) ?? []))],
    };
  };
  return {
    lines: built.pathways.features.map((f) =>
      drawn(f.geometry, f.properties, [])
    ),
    stacks: built.stacks.features.map((f) =>
      drawn(f.geometry, f.properties, JSON.parse(f.properties.stop_ids))
    ),
  };
}

/** The reference never changes, and a large feed takes a while. */
const referenceDrawn = new WeakMap<
  ReferenceStore,
  ReturnType<typeof drawnBy>
>();

function samePlace(a: Drawn, b: Drawn): boolean {
  const ends = ({ geometry }: Drawn): Position[] =>
    geometry.type === 'Point'
      ? [geometry.coordinates]
      : [geometry.coordinates[0], geometry.coordinates.at(-1)!];
  const near = (p: Position, q: Position) =>
    Math.abs(p[0] - q[0]) < SAME_PLACE && Math.abs(p[1] - q[1]) < SAME_PLACE;
  const [from, to] = [ends(a), ends(b)];
  return (
    from.every((p, i) => near(p, to[i])) ||
    from.every((p, i) => near(p, to[to.length - 1 - i]))
  );
}

export function stationMarks(
  ref: ReferenceStore,
  live: ReferenceStore,
  input: Pick<DiffGeometryInput, 'stops' | 'pathways' | 'stopRenames'>
): StationMarks {
  if (input.pathways.length + input.stops.length === 0) {
    return { lines: [], stacks: [] };
  }
  const entries = new Map<string, DiffEntry>();
  for (const table of ['stops', 'pathways'] as const) {
    for (const { key, entry } of input[table]) {
      entries.set(diffOwner(table, key), entry);
    }
  }
  const entryOf = ({ table, key }: MergedRow) =>
    entries.get(diffOwner(table, key));
  const isRemoved = (row: MergedRow) => entryOf(row)?.kind === 'removed';
  const liveStop = (id: string) => input.stopRenames.get(id) ?? id;

  /** `rows` are the live rows of the mark; `removed` are gone from it. */
  const mark = (
    at: Drawn,
    side: 'live' | 'reference',
    rows: MergedRow[],
    removed: MergedRow[]
  ): Merged => {
    const changed = rows.filter((row) => entryOf(row) && !isRemoved(row));
    const differing = [...changed, ...removed];
    const kinds = new Set(differing.map((row) => entryOf(row)!.kind));
    const all = changed.length === rows.length && kinds.size === 1;
    const [{ table, key }] = differing;
    const isOld = side === 'reference' && rows.length > 0;
    const ids = (of: string) =>
      JSON.stringify(rows.filter((r) => r.table === of).map((r) => r.key));
    const more = differing.length > 1 ? ` +${differing.length - 1}` : '';
    const stops = [at.station_id, ...at.ends];
    return {
      type: 'Feature',
      geometry: at.geometry,
      properties: {
        table,
        key,
        state: all ? [...kinds][0] : 'changed',
        side,
        formatting: differing.every((row) => entryOf(row)!.formatting),
        ...(at.mode && !isOld && { label: key + more }),
        owners: JSON.stringify([
          ...[...rows, ...removed].map((r) => diffOwner(r.table, r.key)),
          ...(side === 'live' ? stops : stops.map(liveStop)).map((id) =>
            diffOwner('stops', id)
          ),
        ]),
        station_id: at.station_id,
        count: side === 'live' ? at.count : removed.length,
        pathway_mode: at.mode,
        stop_ids: ids('stops'),
        pathway_ids: ids('pathways'),
        removed: JSON.stringify(removed),
      },
    };
  };

  const marksOf = (before: Drawn[], now: Drawn[]): Merged[] => {
    const byStation = new Map<string, Drawn[]>();
    const byPathway = new Map<string, Drawn>();
    for (const drawn of now) {
      const { station_id, rows } = drawn;
      byStation.set(station_id, [...(byStation.get(station_id) ?? []), drawn]);
      for (const { table, key } of rows) {
        if (table === 'pathways') {
          byPathway.set(key, drawn);
        }
      }
    }
    const out: Merged[] = [];
    const removedFrom = new Map<Drawn, MergedRow[]>();
    for (const old of before) {
      const rerouted = old.rows.filter((row) => {
        const entry = row.table === 'pathways' ? entryOf(row) : undefined;
        const at = byPathway.get(row.key);
        return (
          old.mode &&
          entry?.kind === 'changed' &&
          ['from_stop_id', 'to_stop_id'].some((col) =>
            entry.changed.includes(col)
          ) &&
          !(at && samePlace(old, at))
        );
      });
      if (rerouted.length > 0) {
        out.push(mark(old, 'reference', rerouted, []));
      }
      const removed = old.rows.filter(isRemoved);
      if (removed.length === 0) {
        continue;
      }
      const left = byStation
        .get(liveStop(old.station_id))
        ?.find((drawn) => drawn.mode === old.mode && samePlace(old, drawn));
      if (left) {
        removedFrom.set(left, [...(removedFrom.get(left) ?? []), ...removed]);
      } else if (removed.some(({ table }) => table === 'pathways')) {
        // Removed stops alone have marks of their own.
        out.push(mark(old, 'reference', [], removed));
      }
    }
    for (const drawn of now) {
      const removed = removedFrom.get(drawn) ?? [];
      if (removed.length > 0 || drawn.rows.some(entryOf)) {
        out.push(mark(drawn, 'live', drawn.rows, removed));
      }
    }
    return out;
  };

  let before = referenceDrawn.get(ref);
  if (!before) {
    before = drawnBy(ref);
    referenceDrawn.set(ref, before);
  }
  const now = drawnBy(live);
  return {
    lines: marksOf(before.lines, now.lines) as StationMarks['lines'],
    stacks: marksOf(before.stacks, now.stacks) as StationMarks['stacks'],
  };
}
