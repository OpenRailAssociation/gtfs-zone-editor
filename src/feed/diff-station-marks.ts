/**
 * The diff marks of what the map draws merged inside a station: a line per
 * pathway between two places, one for all of them from three on, an icon per mode
 * for the pathways within one place, and a number badge at a place with several
 * nodes (web-common's `station-internals.ts`). One
 * is marked when any row in it differs, along the geometry the map gives it.
 *
 * A removed row marks what the live feed still draws where it was: along the same
 * path, so not the one that is left of two bowed lines. With nothing left there,
 * it is drawn where the reference has it.
 */

import type { Feature, LineString, Point, Position } from 'geojson';
import {
  pathwayConnections,
  sharedMode,
} from 'gtfs-zone-web-common/gtfs/pathway-connections';
import {
  spotAfter,
  type SpotOffset,
} from 'gtfs-zone-web-common/gtfs/station/places';
import {
  buildStationInternals,
  spotIconOffset,
  type InternalsPathway,
  type InternalsStop,
  type PathwayLine,
} from 'gtfs-zone-web-common/map/station-internals';
import {
  diffOwner,
  type DiffFeatureProps,
  type DiffGeometryInput,
} from './diff-geometry';
import type { DiffEntry, DiffKind } from './feed-diff';
import type { ReferenceStore } from './feed-reference';

/** What the map drew merged, as a click on its mark needs it. */
export interface DiffMergedProps extends DiffFeatureProps {
  station_id: string;
  /** The number of a badge, or on a line. */
  count: number;
  /** How many of the rows differ. */
  differing: number;
  /** Of a line, as in `PathwayLine`. */
  pathway_mode?: number;
  is_mixed?: boolean;
  twin_ids?: string;
  twin_gap_m?: number;
  /** Of an icon in its place, as in `PathwaySpot`. */
  x?: number;
  y?: number;
  offset?: [number, number];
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
  spots: Feature<Point, DiffMergedProps>[];
  stacks: Feature<Point, DiffMergedProps>[];
}

/** A line, an icon in its place or a badge as one feed has it, `at` as a view draws it. */
export interface Drawn<At> {
  at: At;
  station_id: string;
  count: number;
  /** A line or an icon in its place, and no badge. */
  isWay: boolean;
  rows: MergedRow[];
  /** Its pathways, by their ids. */
  pathways: ReadonlyMap<string, InternalsPathway>;
}

/** How a view compares what it draws of the two feeds. */
export interface SameIn<At> {
  /** The mode of an icon in its place; an icon only stands for its own. */
  modeOf: (at: At) => string | number | undefined;
  /** Both have the very same position, or the same two ends. */
  position: (a: At, b: At) => boolean;
  /** To which side a line bows, whichever way it runs; 0 for a straight one. */
  bow: (at: At) => number;
}

/** Of a drawn line or badge, what differs in it. */
export interface MergedMark<At> {
  drawn: Drawn<At>;
  side: 'live' | 'reference';
  /** Live rows. */
  rows: MergedRow[];
  removed: MergedRow[];
  /** Of `rows` and `removed`, those that differ; at least one. */
  differing: MergedRow[];
  state: DiffKind;
  formatting: boolean;
  /** Of a line: the name of the first row that differs, and how many more. */
  label?: string;
  /** What it belongs to, each as `diffOwner`. */
  owners: string[];
  count: number;
  /** Of a line in the reference, whose other rows are not drawn there. */
  mode?: ReturnType<typeof sharedMode>;
}

export type MarkInput = {
  stops: readonly { key: string; entry: DiffEntry }[];
  pathways: readonly { key: string; entry: DiffEntry }[];
  /** Reference stop_id to live stop_id. */
  stopRenames: ReadonlyMap<string, string>;
};

interface OnMap {
  geometry: LineString | Point;
  line?: PathwayLine;
  spot?: { offset: SpotOffset; pathway_mode: number };
}

/** In degrees, a centimetre: what rounding does to a position. */
const SAME_POSITION = 1e-7;

function drawnBy(s: ReferenceStore): {
  lines: Drawn<OnMap>[];
  spots: Drawn<OnMap>[];
  stacks: Drawn<OnMap>[];
} {
  const rows = (table: string) =>
    s.hasTable(table) ? s.rows(table).map(({ row }) => row) : [];
  const pathways = rows('pathways') as InternalsPathway[];
  const byId = new Map(pathways.map((row) => [String(row.pathway_id), row]));
  const built = buildStationInternals(
    rows('stops') as InternalsStop[],
    pathways
  );
  const drawn = (
    geometry: OnMap['geometry'],
    props: { station_id: string; count: number; pathway_ids?: string },
    stop_ids: string[],
    way: Pick<OnMap, 'line' | 'spot'> = {}
  ): Drawn<OnMap> => {
    const ids = JSON.parse(props.pathway_ids ?? '[]') as string[];
    return {
      at: { geometry, ...way },
      station_id: props.station_id,
      count: props.count,
      isWay: !!(way.line ?? way.spot),
      rows: [
        ...stop_ids.map((key) => ({ table: 'stops' as const, key })),
        ...ids.map((key) => ({ table: 'pathways' as const, key })),
      ],
      pathways: new Map(ids.map((id) => [id, byId.get(id)!])),
    };
  };
  return {
    lines: built.pathways.features.map((f) =>
      drawn(f.geometry, f.properties, [], { line: f.properties })
    ),
    spots: built.spots.features.map((f) =>
      drawn(f.geometry, f.properties, [], {
        spot: {
          offset: { x: f.properties.x, y: f.properties.y },
          pathway_mode: f.properties.pathway_mode,
        },
      })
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

function samePosition(a: OnMap, b: OnMap): boolean {
  const ends = ({ geometry }: OnMap): Position[] =>
    geometry.type === 'Point'
      ? [geometry.coordinates]
      : [geometry.coordinates[0], geometry.coordinates.at(-1)!];
  const near = (p: Position, q: Position) =>
    Math.abs(p[0] - q[0]) < SAME_POSITION &&
    Math.abs(p[1] - q[1]) < SAME_POSITION;
  const [from, to] = [ends(a), ends(b)];
  return (
    from.every((p, i) => near(p, to[i])) ||
    from.every((p, i) => near(p, to[to.length - 1 - i]))
  );
}

const ON_MAP: SameIn<OnMap> = {
  modeOf: ({ spot }) => spot?.pathway_mode,
  position: samePosition,
  // Of two, the one whose first id comes first is on the same side always.
  bow: ({ line }) =>
    line?.twin_ids
      ? Math.sign(
          Number(line.pathway_id < JSON.parse(line.twin_ids)[0]) - 0.5
        ) / 2
      : 0,
};

/**
 * What differs in what a view draws of one or all stations. The one rule for the
 * map and the layers, which join pathways and stops in their own ways.
 */
export function mergedMarks<At>(
  before: readonly Drawn<At>[],
  now: readonly Drawn<At>[],
  same: SameIn<At>,
  input: MarkInput
): MergedMark<At>[] {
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

  /**
   * By the stops there, since one without coordinates is drawn elsewhere once
   * its neighbours change; or by the position, for a stop that is another now.
   */
  const samePlace = (old: Drawn<At>, drawn: Drawn<At>): boolean => {
    const endsOf = (
      { rows, pathways, isWay }: Drawn<At>,
      idOf: (id: string) => string
    ) =>
      isWay
        ? [...pathways.values()].map(({ from_stop_id, to_stop_id }) =>
            [from_stop_id, to_stop_id]
              .map((id) => idOf(String(id)))
              .sort()
              .join('\u0000')
          )
        : rows.flatMap(({ table, key }) =>
            table === 'stops' ? [idOf(key)] : []
          );
    const here = new Set(endsOf(drawn, (id) => id));
    return (
      endsOf(old, liveStop).some((end) => here.has(end)) ||
      same.position(old.at, drawn.at)
    );
  };
  const samePath = (old: Drawn<At>, drawn: Drawn<At>): boolean =>
    same.modeOf(old.at) === same.modeOf(drawn.at) &&
    same.bow(old.at) === same.bow(drawn.at) &&
    samePlace(old, drawn);

  /** `rows` are the live rows of the mark; `removed` are gone from it. */
  const mark = (
    drawn: Drawn<At>,
    side: 'live' | 'reference',
    rows: MergedRow[],
    removed: MergedRow[]
  ): MergedMark<At> => {
    const changed = rows.filter((row) => entryOf(row) && !isRemoved(row));
    const differing = [...changed, ...removed];
    const kinds = new Set(differing.map((row) => entryOf(row)!.kind));
    const all = changed.length === rows.length && kinds.size === 1;
    const isOld = side === 'reference' && rows.length > 0;
    const more = differing.length > 1 ? ` +${differing.length - 1}` : '';
    const stops = [
      drawn.station_id,
      ...new Set(
        [...drawn.pathways.values()].flatMap(({ from_stop_id, to_stop_id }) => [
          String(from_stop_id),
          String(to_stop_id),
        ])
      ),
    ];
    // Of a line in the reference only the differing rows are drawn.
    const old =
      drawn.isWay && side === 'reference'
        ? differing.map((row) => drawn.pathways.get(row.key)!)
        : null;
    return {
      drawn,
      side,
      rows,
      removed,
      differing,
      state: all ? [...kinds][0] : 'changed',
      formatting: differing.every((row) => entryOf(row)!.formatting),
      ...(drawn.isWay && !isOld && { label: differing[0].key + more }),
      owners: [
        ...[...rows, ...removed].map((r) => diffOwner(r.table, r.key)),
        ...(side === 'live' ? stops : stops.map(liveStop)).map((id) =>
          diffOwner('stops', id)
        ),
      ],
      count:
        old && same.modeOf(drawn.at) === undefined
          ? pathwayConnections(old).length
          : side === 'live'
            ? drawn.count
            : removed.length,
      ...(old && { mode: sharedMode(old) }),
    };
  };

  const byStation = new Map<string, Drawn<At>[]>();
  const byPathway = new Map<string, Drawn<At>>();
  for (const drawn of now) {
    const { station_id, rows } = drawn;
    byStation.set(station_id, [...(byStation.get(station_id) ?? []), drawn]);
    for (const { table, key } of rows) {
      if (table === 'pathways') {
        byPathway.set(key, drawn);
      }
    }
  }
  const out: MergedMark<At>[] = [];
  const removedFrom = new Map<Drawn<At>, MergedRow[]>();
  for (const old of before) {
    const rerouted = old.rows.filter((row) => {
      const entry = row.table === 'pathways' ? entryOf(row) : undefined;
      const drawn = byPathway.get(row.key);
      return (
        old.isWay &&
        entry?.kind === 'changed' &&
        ['from_stop_id', 'to_stop_id'].some((col) =>
          entry.changed.includes(col)
        ) &&
        !(drawn?.isWay && samePlace(old, drawn))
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
      ?.find((drawn) => samePath(old, drawn));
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
}

/**
 * Where the icons go that are only in the reference: beside those that the live
 * feed has at their place, if any. One that left its place has no icon there.
 */
export function goneSpots<At extends { spot?: { offset: SpotOffset } }>(
  marks: readonly MergedMark<At>[],
  now: readonly Drawn<At>[],
  { position }: Pick<SameIn<At>, 'position'>
): { mark: MergedMark<At>; offset: SpotOffset }[] {
  const placed = now.map(({ at, count }) => ({
    at,
    count,
    offset: at.spot!.offset,
  }));
  return marks.flatMap((mark) => {
    const { drawn, side, rows, count } = mark;
    const own = drawn.at.spot!.offset;
    if (side === 'live') {
      return [{ mark, offset: own }];
    }
    if (rows.length > 0) {
      return [];
    }
    const last = placed
      .filter(({ at }) => position(at, drawn.at))
      .sort((a, b) => a.offset.x - b.offset.x)
      .at(-1);
    const offset = last ? spotAfter(last, count) : own;
    if (last) {
      placed.push({ at: drawn.at, count, offset });
    }
    return [{ mark, offset }];
  });
}

/** A mark as the map draws it. */
function featureOf(mark: MergedMark<OnMap>, spot?: SpotOffset): Merged {
  const { drawn, side, rows, removed, differing, state, label } = mark;
  const { geometry, line } = drawn.at;
  const ids = (of: string) =>
    JSON.stringify(rows.filter((r) => r.table === of).map((r) => r.key));
  const [{ table, key }] = differing;
  return {
    type: 'Feature',
    geometry,
    properties: {
      table,
      key,
      state,
      side,
      formatting: mark.formatting,
      ...(label !== undefined && { label }),
      owners: JSON.stringify(mark.owners),
      station_id: drawn.station_id,
      count: mark.count,
      differing: differing.length,
      ...mark.mode,
      ...(spot && {
        ...spot,
        offset: spotIconOffset(spot),
        pathway_mode: drawn.at.spot!.pathway_mode,
      }),
      ...(line &&
        side === 'live' && {
          pathway_mode: line.pathway_mode,
          is_mixed: line.is_mixed,
          ...(line.twin_ids && {
            twin_ids: line.twin_ids,
            twin_gap_m: line.twin_gap_m,
          }),
        }),
      stop_ids: ids('stops'),
      pathway_ids: ids('pathways'),
      removed: JSON.stringify(removed),
    },
  };
}

export function stationMarks(
  ref: ReferenceStore,
  live: ReferenceStore,
  input: Pick<DiffGeometryInput, 'stops' | 'pathways' | 'stopRenames'>
): StationMarks {
  if (input.pathways.length + input.stops.length === 0) {
    return { lines: [], spots: [], stacks: [] };
  }
  let before = referenceDrawn.get(ref);
  if (!before) {
    before = drawnBy(ref);
    referenceDrawn.set(ref, before);
  }
  const now = drawnBy(live);
  const marksOf = (kind: 'lines' | 'spots' | 'stacks') =>
    mergedMarks(before[kind], now[kind], ON_MAP, input);
  const featuresOf = (kind: 'lines' | 'stacks') =>
    marksOf(kind).map((mark) => featureOf(mark));
  return {
    lines: featuresOf('lines') as StationMarks['lines'],
    spots: goneSpots(marksOf('spots'), now.spots, ON_MAP).map(
      ({ mark, offset }) => featureOf(mark, offset)
    ) as StationMarks['spots'],
    stacks: featuresOf('stacks') as StationMarks['stacks'],
  };
}
