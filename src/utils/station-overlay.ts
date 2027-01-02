/**
 * The diff marks of one station for its layers: the rule of
 * `feed/diff-station-marks.ts` over what the layers draw, where stops above each
 * other are places of their own. Pure; the colours come in when it is shown.
 */

import {
  joinedIn,
  type DrawnLine,
  type DrawnSpot,
  type DrawnStack,
} from 'gtfs-zone-web-common/gtfs/station/diagram-lines';
import {
  layersLayout,
  type PlacedNode,
  type StationLayout,
} from 'gtfs-zone-web-common/gtfs/station/diagram-layout';
import type { DiagramOverlay } from 'gtfs-zone-web-common/gtfs/station/diagram-overlay';
import {
  buildGraph,
  levelIndex,
  placeOf,
  type StationGraph,
} from 'gtfs-zone-web-common/gtfs/station/station-graph';
import type {
  LevelRow,
  Place,
  StationRows,
  StopRow,
} from 'gtfs-zone-web-common/gtfs/station/station-rows';
import { diffOwner, stopLabel } from '../feed/diff-geometry';
import {
  goneSpots,
  mergedMarks,
  type Drawn,
  type MarkInput,
  type MergedMark,
  type MergedRow,
  type SameIn,
} from '../feed/diff-station-marks';
import type { DiffEntry, DiffKind } from '../feed/feed-diff';
import {
  removedProps,
  type DiffColors,
  type DiffFocus,
} from './diff-map-style';

interface Meant {
  sign: DiffKind;
  isSlight: boolean;
  label?: string;
  owners: string[];
  targets: DiagramOverlay['stops'][number]['targets'];
}
type Uncoloured<T> = Omit<
  T,
  'color' | 'isFaded' | 'label' | 'sign' | 'isSlight' | 'targets'
> &
  Meant;

/** The overlay before it has colours and an open object. */
export interface StationDiff {
  extra: DiagramOverlay['extra'];
  stops: Uncoloured<DiagramOverlay['stops'][number]>[];
  lines: Uncoloured<DiagramOverlay['lines'][number]>[];
  spots: Uncoloured<DiagramOverlay['spots'][number]>[];
  stacks: Uncoloured<DiagramOverlay['stacks'][number]>[];
}

/** What rounding does to a position. */
const SAME_POSITION_M = 0.01;

/** The place of a stop in the reference, beside the live rows. */
const oldId = (stop_id: string): string => `reference:${stop_id}`;

interface Side {
  graph: StationGraph;
  layout: StationLayout;
}

const sideOf = (rows: StationRows, origin: Place | null = null): Side => {
  const graph = buildGraph(rows);
  return { graph, layout: layersLayout(graph, null, origin) };
};

const indexOf = ({ layout }: Side, node: PlacedNode): number | null =>
  layout.rows[node.row].index;

type At = {
  side: Side;
  ends: PlacedNode[];
  line?: DrawnLine;
  spot?: DrawnSpot;
  stack?: DrawnStack;
};

interface DrawnMarks {
  lines: Drawn<At>[];
  spots: Drawn<At>[];
  stacks: Drawn<At>[];
}

function drawnIn(side: Side): DrawnMarks {
  const { graph, layout } = side;
  const { lines, spots, stacks } = joinedIn(graph, layout);
  const byId = new Map(graph.rows.pathways.map((r) => [r.pathway_id, r]));
  const station_id = graph.station.stop_id;
  const pathwaysOf = (ids: readonly string[]) => ({
    rows: ids.map((key): MergedRow => ({ table: 'pathways', key })),
    pathways: new Map(ids.map((id) => [id, byId.get(id)!])),
  });
  return {
    lines: lines.map((line) => ({
      at: { side, ends: [line.from, line.to], line },
      station_id,
      count: line.connections.length,
      isWay: true,
      ...pathwaysOf(line.pathway_ids),
    })),
    spots: spots.map((spot) => ({
      at: { side, ends: [spot.node], spot },
      station_id,
      count: spot.connections.length,
      isWay: true,
      ...pathwaysOf(spot.pathway_ids),
    })),
    stacks: stacks.map((stack) => ({
      at: { side, ends: [stack.nodes[0]], stack },
      station_id,
      count: stack.count,
      isWay: false,
      rows: stack.nodes.map(({ id }): MergedRow => ({
        table: 'stops',
        key: id,
      })),
      pathways: new Map(),
    })),
  };
}

const near = (a: At, b: At, i: number, j: number): boolean => {
  const [p, q] = [a.ends[i], b.ends[j]];
  return (
    Math.hypot(p.x - q.x, p.y - q.y) < SAME_POSITION_M &&
    indexOf(a.side, p) === indexOf(b.side, q)
  );
};

const samePosition = (a: At, b: At): boolean => {
  const last = a.ends.length - 1;
  return (
    a.ends.every((_, i) => near(a, b, i, i)) ||
    a.ends.every((_, i) => near(a, b, i, last - i))
  );
};

const IN_LAYERS: SameIn<At> = {
  modeOf: ({ spot }) => spot?.mode,
  position: samePosition,
  bow: ({ line }) => (line ? (line.of - 1) / 2 - line.nth : 0),
};

/** The rows that a click on a mark means, as for the map's `onlyKeyOf`. */
function targetsOf({ rows, removed, differing, count, drawn }: MergedMark<At>) {
  const all = [
    ...rows,
    ...removed.map((row) => ({ ...row, removed: removedProps(row) })),
  ];
  const isOneWalkway = drawn.isWay && count === 1 && removed.length === 0;
  return isOneWalkway && differing.length === 1 ? differing : all;
}

const meantBy = (mark: MergedMark<At>): Meant => ({
  sign: mark.state,
  isSlight: mark.formatting,
  label: mark.label,
  owners: mark.owners,
  targets: targetsOf(mark),
});

type Entries = ReadonlyMap<string, DiffEntry> | null;

/**
 * @param before the station as the reference has it; null when it is new
 * @param now the live rows
 */
export function stationDiff(
  before: StationRows | null,
  now: StationRows,
  entries: { stops: Entries; pathways: Entries }
): StationDiff {
  const live = sideOf(now);
  const reference = before && sideOf(before, live.layout.origin);
  const list = (of: Entries) =>
    [...(of ?? [])].map(([key, entry]) => ({ key, entry }));
  const stopRenames = new Map(
    list(entries.stops).flatMap(({ key, entry }) =>
      entry.renamedFrom === undefined ? [] : [[entry.renamedFrom, key]]
    )
  );
  const input: MarkInput = {
    stops: list(entries.stops),
    pathways: list(entries.pathways),
    stopRenames,
  };

  const stops = new Map<string, StopRow>();
  const levels = new Map<string, LevelRow>();
  /** Has a place of the reference drawn, on the live plate of its level. */
  const placeOld = (node: PlacedNode): string => {
    const id = oldId(node.id);
    if (!stops.has(id) && reference) {
      const { toPlace } = reference.layout;
      const { lon, lat } = toPlace?.(node) ?? {};
      const index = indexOf(reference, node);
      const own = now.levels.find(
        (level) => index !== null && levelIndex(level) === index
      );
      const level = own ?? reference.graph.levels.get(node.stop.level_id ?? '');
      if (level && !own) {
        const level_id = oldId(level.level_id);
        levels.set(level_id, { ...level, level_id });
      }
      stops.set(id, {
        ...node.stop,
        stop_id: id,
        stop_lon: String(lon ?? ''),
        stop_lat: String(lat ?? ''),
        level_id: own
          ? own.level_id
          : level && index !== null
            ? oldId(level.level_id)
            : '',
      });
    }
    return id;
  };

  const out: StationDiff = {
    extra: { stops: [], levels: [] },
    stops: [],
    lines: [],
    spots: [],
    stacks: [],
  };
  const stationsOf = ({ graph }: Side, { stop }: PlacedNode): string[] => {
    const isLive = graph === live.graph;
    return [stop.parent_station, graph.station.stop_id].flatMap((id) =>
      id && id !== stop.stop_id
        ? [diffOwner('stops', isLive ? id : (stopRenames.get(id) ?? id))]
        : []
    );
  };
  for (const { key, entry } of input.stops) {
    const node = live.layout.nodes.get(key);
    const old = reference?.layout.nodes.get(entry.renamedFrom ?? key);
    // As on the map, only what has a place of its own is marked.
    const from = old && placeOf(old.stop) ? old : null;
    const meant = {
      sign: entry.kind,
      isSlight: entry.formatting,
      label: stopLabel(key, entry, old?.stop ?? null, node?.stop ?? null),
    };
    const self = diffOwner('stops', key);
    if (entry.kind === 'removed') {
      if (from) {
        const row: MergedRow = { table: 'stops', key };
        out.stops.push({
          ...meant,
          stop_id: placeOld(from),
          owners: [self, ...stationsOf(reference!, from)],
          targets: [{ ...row, removed: removedProps(row) }],
        });
      }
      continue;
    }
    if (!node || !placeOf(node.stop)) {
      continue;
    }
    const mark = {
      ...meant,
      stop_id: key,
      owners: [self, ...stationsOf(live, node)],
      targets: [{ table: 'stops' as const, key }],
    };
    out.stops.push(mark);
    const isMoved =
      from &&
      (Number(from.stop.stop_lon) !== Number(node.stop.stop_lon) ||
        Number(from.stop.stop_lat) !== Number(node.stop.stop_lat) ||
        indexOf(reference!, from) !== indexOf(live, node));
    if (entry.kind === 'changed' && isMoved) {
      out.stops.push({
        ...mark,
        label: undefined,
        stop_id: placeOld(from),
        movedTo: key,
      });
    }
  }

  const drawn = drawnIn(live);
  const drawnBefore = reference
    ? drawnIn(reference)
    : { lines: [], spots: [], stacks: [] };
  const idIn = ({ side }: MergedMark<At>, node: PlacedNode) =>
    side === 'live' ? node.id : placeOld(node);
  for (const mark of mergedMarks(
    drawnBefore.lines,
    drawn.lines,
    IN_LAYERS,
    input
  )) {
    const { ends, line } = mark.drawn.at;
    const { nth, of } = line!;
    out.lines.push({
      ...meantBy(mark),
      from_stop_id: idIn(mark, ends[0]),
      to_stop_id: idIn(mark, ends[1]),
      nth,
      of,
      mode: mark.mode ? String(mark.mode.pathway_mode) : line!.mode,
      isMixed: mark.mode ? mark.mode.is_mixed : line!.isMixed,
      count: mark.count,
      isOld: mark.side === 'reference' && mark.rows.length > 0,
    });
  }
  for (const { mark, offset } of goneSpots(
    mergedMarks(drawnBefore.spots, drawn.spots, IN_LAYERS, input),
    drawn.spots,
    IN_LAYERS
  )) {
    const { ends, spot } = mark.drawn.at;
    out.spots.push({
      ...meantBy(mark),
      stop_id: idIn(mark, ends[0]),
      mode: spot!.mode,
      count: mark.count,
      offset,
    });
  }
  for (const mark of mergedMarks(
    drawnBefore.stacks,
    drawn.stacks,
    IN_LAYERS,
    input
  )) {
    const { ends, stack } = mark.drawn.at;
    out.stacks.push({
      ...meantBy(mark),
      stop_id: idIn(mark, ends[0]),
      hasStation: stack!.hasStation,
      count: mark.count,
    });
  }
  out.extra = { stops: [...stops.values()], levels: [...levels.values()] };
  return out;
}

/** Whether a removed row is drawn. */
export const holdsRemoved = (
  { stops, lines, spots, stacks }: StationDiff,
  table: string,
  key: string
): boolean =>
  [...stops, ...lines, ...spots, ...stacks].some(({ targets }) =>
    targets.some((x) => x.removed && x.table === table && x.key === key)
  );

/** With what fades beside the open object, by the rule of `diffOpacityExpression`. */
export function overlayOf(
  { extra, stops, lines, spots, stacks }: StationDiff,
  colors: DiffColors,
  { focus, labels }: { focus: DiffFocus | null; labels: boolean }
): DiagramOverlay {
  const own = focus && diffOwner(focus.table, focus.key);
  const shown = <T extends Meant>(mark: T) => ({
    ...mark,
    color: colors[mark.sign],
    label: labels ? mark.label : undefined,
    isFaded: own !== null && !mark.owners.includes(own),
  });
  return {
    extra,
    stops: stops.map(shown),
    lines: lines.map(shown),
    spots: spots.map(shown),
    stacks: stacks.map(shown),
  };
}
