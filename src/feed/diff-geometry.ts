/**
 * Map geometry of the diff (runs in the feed worker): what the map draws in
 * diff mode, as GeoJSON. Unchanged elements are not returned; the map dims
 * them itself.
 *
 * - stops: added and changed stops at their live position, removed ones at
 *   their reference position. A moved stop (a coordinate differing as a
 *   number) also gives its reference point and a line from it to the live
 *   one.
 * - shapes: added and changed shapes as live lines, removed ones as
 *   reference lines. A changed shape whose points moved also gives its
 *   reference line.
 * - stopLists: trips whose stop list differs and that have no usable shape
 *   on that side, as a line through their stops (live, and the reference as
 *   the old line). Trips sharing a line give one feature, keyed by the first.
 * - pathways, spots, stacks: see `diff-station-marks.ts`.
 * - zones: added and changed polygons of locations.geojson as they are live,
 *   removed ones and the old outline of a redrawn one from the reference.
 *
 * Live and removed features carry a `label` naming the element; the old
 * geometry of a changed one and a stop's move line carry none.
 *
 * Built on demand from the current entries and both stores, so it follows
 * every incremental update of the diff.
 */

import { usableShape } from 'gtfs-zone-web-common/gtfs/store/feed-queries';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { StopKind } from 'gtfs-zone-web-common/gtfs/stop-markers';
import type {
  Feature,
  FeatureCollection,
  LineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';
import { GTFS_TABLES } from '../types/gtfs';
import { stopKind } from '../utils/stop-marks';
import type { DiffFileFeature } from './diff-files';
import type { GroupIds } from './diff-groups';
import { stationMarks, type DiffMergedProps } from './diff-station-marks';
import type { DiffEntry, DiffKind } from './feed-diff';
import type { ReferenceStore } from './feed-reference';

export interface DiffFeatureProps {
  /** Store table or file of the entity; `trips` for stop lists. */
  table: 'stops' | 'shapes' | 'trips' | 'pathways' | 'locations.geojson';
  /** Entity key as `diffList` gives it: stop key, shape_id or trip_id. */
  key: string;
  state: DiffKind;
  /**
   * Where the geometry comes from: the live feed, the reference (the old
   * point or line of a changed entity, or a removed one), or the line from
   * a moved stop's old point to its new one.
   */
  side: 'live' | 'reference' | 'move';
  /** Every differing column is formatting only. */
  formatting: boolean;
  /** Reference key, when the entity is paired through a rename. */
  renamedFrom?: string;
  /**
   * Name shown on the map: a stop's stop_name (`old -> new` when it
   * changed), a shape_id, a pathway_id, a zone's name, or a trip's route name
   * and trip_id. Absent on a
   * changed entity's reference geometry and on move lines.
   */
  label?: string;
  /**
   * JSON array of the live objects the mark is part of, each as
   * `diffOwner(table, key)`: a shape's routes, a stop's station. MapLibre
   * turns array properties into strings.
   */
  owners?: string;
  /** Of a stop's points, which say the mark they are drawn as. */
  kind?: StopKind;
}

/** An object as `owners` lists it. */
export function diffOwner(table: string, key: string): string {
  return `${table}:${key}`;
}

export type ZoneGeometry = Polygon | MultiPolygon;

export type DiffFeature = Feature<
  Point | LineString | ZoneGeometry,
  DiffFeatureProps
>;

export interface DiffGeometry {
  stops: FeatureCollection<Point | LineString, DiffFeatureProps>;
  shapes: FeatureCollection<LineString, DiffFeatureProps>;
  stopLists: FeatureCollection<LineString, DiffFeatureProps>;
  pathways: FeatureCollection<LineString, DiffMergedProps>;
  /** The icons of pathways that start and end at one place. */
  spots: FeatureCollection<Point, DiffMergedProps>;
  /** The number badges of stations. */
  stacks: FeatureCollection<Point, DiffMergedProps>;
  zones: FeatureCollection<ZoneGeometry, DiffFeatureProps>;
}

/** What `diffGeometry` reads from the diff. */
export interface DiffGeometryInput {
  stops: {
    key: string;
    entry: DiffEntry;
    reference: Row | null;
    live: Row | null;
  }[];
  shapes: { key: string; entry: DiffEntry; ids: GroupIds }[];
  trips: { key: string; entry: DiffEntry; ids: GroupIds }[];
  pathways: { key: string; entry: DiffEntry }[];
  zones: DiffFileFeature[];
  /** Reference stop_id to live stop_id, for comparing stop lists. */
  stopRenames: Map<string, string>;
  /** Reference route_id to live route_id. */
  routeRenames: Map<string, string>;
}

function collection<G extends DiffFeature['geometry'], P>(
  features: Feature<G, P>[]
): FeatureCollection<G, P> {
  return { type: 'FeatureCollection', features };
}

function props(
  table: DiffFeatureProps['table'],
  key: string,
  entry: DiffEntry,
  side: DiffFeatureProps['side'],
  owners: Iterable<string>,
  label?: string
): DiffFeatureProps {
  return {
    table,
    key,
    state: entry.kind,
    side,
    formatting: entry.formatting,
    ...(entry.renamedFrom !== undefined && { renamedFrom: entry.renamedFrom }),
    owners: JSON.stringify([...owners]),
    ...(label !== undefined && { label }),
  };
}

/** The owners of a row of the reference or of the live feed. */
type OwnersOf = (id: string, side: 'ref' | 'live') => Iterable<string>;

/** The stations above each stop, by live stop_id. */
function stationsOf(
  ref: ReferenceStore,
  live: ReferenceStore,
  renames: Map<string, string>
): OwnersOf {
  const read = (s: ReferenceStore) => {
    const parents = new Map<string, string>();
    s.scan('stops', ['stop_id', 'parent_station'], ([id, parent]) => {
      if (parent) {
        parents.set(id, parent);
      }
    });
    return parents;
  };
  const parents = { ref: read(ref), live: read(live) };
  return (id, side) => {
    const out = new Set<string>();
    let at = parents[side].get(id);
    while (at && !out.has(at)) {
      out.add(at);
      at = parents[side].get(at);
    }
    return [...out].map((stop) =>
      diffOwner('stops', side === 'ref' ? (renames.get(stop) ?? stop) : stop)
    );
  };
}

/** The routes whose trips use each of the wanted shapes, by live route_id. */
function routesOfShapes(
  ref: ReferenceStore,
  live: ReferenceStore,
  input: DiffGeometryInput
): OwnersOf {
  const read = (s: ReferenceStore, side: keyof GroupIds) => {
    const routes = new Map(
      input.shapes.map(({ ids }) => [ids[side], new Set<string>()])
    );
    if (routes.size > 0) {
      s.scan('trips', ['shape_id', 'route_id'], ([shape, route]) => {
        const id = side === 'ref' ? input.routeRenames.get(route) : undefined;
        routes.get(shape)?.add(diffOwner('routes', id ?? route));
      });
    }
    return routes;
  };
  const routes = { ref: read(ref, 'ref'), live: read(live, 'live') };
  return (id, side) => routes[side].get(id) ?? [];
}

/** A stop's label: its name, or `old -> new` when a changed stop's name changed. */
export function stopLabel(
  key: string,
  entry: DiffEntry,
  reference: Row | null,
  live: Row | null
): string {
  const refKey = entry.renamedFrom ?? key;
  if (entry.kind === 'removed') {
    return reference?.stop_name || refKey;
  }
  const now = live?.stop_name || key;
  const before = reference?.stop_name?.trim() ?? '';
  if (
    entry.kind === 'changed' &&
    reference &&
    before !== (live?.stop_name?.trim() ?? '')
  ) {
    return `${reference.stop_name || refKey} -> ${now}`;
  }
  return now;
}

function line(
  coordinates: Position[],
  p: DiffFeatureProps
): Feature<LineString, DiffFeatureProps> {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates },
    properties: p,
  };
}

/** A stop's [lon, lat], or null without numeric coordinates. */
function position(row: Row | null): Position | null {
  if (!row || !row.stop_lon || !row.stop_lat) {
    return null;
  }
  const lon = Number(row.stop_lon);
  const lat = Number(row.stop_lat);
  return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
}

/** Flat [lon, lat, ...] as positions, skipping non-numeric points. */
function toLine(coords: Float64Array): Position[] {
  const out: Position[] = [];
  for (let i = 0; i + 1 < coords.length; i += 2) {
    if (Number.isFinite(coords[i]) && Number.isFinite(coords[i + 1])) {
      out.push([coords[i], coords[i + 1]]);
    }
  }
  return out;
}

function sameLine(a: Position[], b: Position[]): boolean {
  return (
    a.length === b.length &&
    a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1])
  );
}

function shapeLine(s: ReferenceStore, id: string): Position[] {
  return s.hasTable('shapes') ? toLine(s.shapeCoords(id)) : [];
}

function stopFeatures(
  input: DiffGeometryInput['stops'],
  ownersOf: OwnersOf
): Feature<Point | LineString, DiffFeatureProps>[] {
  const out: Feature<Point | LineString, DiffFeatureProps>[] = [];
  const point = (at: Position, row: Row | null, p: DiffFeatureProps): void => {
    out.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: at },
      properties: { ...p, kind: stopKind(row ?? {}) },
    });
  };
  for (const { key, entry, reference, live } of input) {
    const from = position(reference);
    const to = position(live);
    if (entry.kind === 'removed') {
      if (from) {
        point(
          from,
          reference,
          props(
            'stops',
            key,
            entry,
            'reference',
            ownersOf(key, 'ref'),
            stopLabel(key, entry, reference, live)
          )
        );
      }
      continue;
    }
    if (!to) {
      continue;
    }
    const owners = ownersOf(key, 'live');
    point(
      to,
      live,
      props(
        'stops',
        key,
        entry,
        'live',
        owners,
        stopLabel(key, entry, reference, live)
      )
    );
    if (
      entry.kind === 'changed' &&
      from &&
      (from[0] !== to[0] || from[1] !== to[1])
    ) {
      point(from, reference, props('stops', key, entry, 'reference', owners));
      out.push(line([from, to], props('stops', key, entry, 'move', owners)));
    }
  }
  return out;
}

function shapeFeatures(
  ref: ReferenceStore,
  live: ReferenceStore,
  input: DiffGeometryInput['shapes'],
  ownersOf: OwnersOf
): Feature<LineString, DiffFeatureProps>[] {
  const out: Feature<LineString, DiffFeatureProps>[] = [];
  for (const { key, entry, ids } of input) {
    const owners = new Set([
      ...ownersOf(ids.ref, 'ref'),
      ...ownersOf(ids.live, 'live'),
    ]);
    const old = entry.kind === 'added' ? [] : shapeLine(ref, ids.ref);
    if (entry.kind === 'removed') {
      if (old.length >= 2) {
        out.push(
          line(old, props('shapes', key, entry, 'reference', owners, key))
        );
      }
      continue;
    }
    const now = shapeLine(live, ids.live);
    if (now.length >= 2) {
      out.push(line(now, props('shapes', key, entry, 'live', owners, key)));
    }
    if (old.length >= 2 && !sameLine(old, now)) {
      out.push(line(old, props('shapes', key, entry, 'reference', owners)));
    }
  }
  return out;
}

function tripRow(s: ReferenceStore, tripId: string): Row | null {
  return s.hasTable('trips')
    ? (s.find('trips', 'trip_id', tripId)[0]?.row ?? null)
    : null;
}

function hasShape(s: ReferenceStore, trip: Row | null): boolean {
  const id = trip?.shape_id;
  return !!id && s.hasTable('shapes') && usableShape(s.shapeCoords(id));
}

/** A trip's label: its route's short or long name, then its trip_id. */
function tripLabelsOf(
  s: ReferenceStore
): (tripId: string, trip: Row | null) => string {
  const names = new Map<string, string>();
  return (tripId, trip) => {
    const routeId = trip?.route_id ?? '';
    let name = names.get(routeId);
    if (name === undefined) {
      const route =
        routeId && s.hasTable('routes')
          ? (s.find('routes', 'route_id', routeId)[0]?.row ?? null)
          : null;
      name = route?.route_short_name || route?.route_long_name || '';
      names.set(routeId, name);
    }
    return name ? `${name} ${tripId}` : tripId;
  };
}

/** Positions of every stop of `s`, by stop_id, read on first use. */
function positionsOf(s: ReferenceStore): () => Map<string, Position> {
  let pos: Map<string, Position> | null = null;
  return () => {
    if (!pos) {
      const out = new Map<string, Position>();
      if (s.hasTable('stops')) {
        s.scan(
          'stops',
          ['stop_id', 'stop_lon', 'stop_lat'],
          ([id, lon, lat]) => {
            const at = position({ stop_lon: lon, stop_lat: lat });
            if (at) {
              out.set(id, at);
            }
          }
        );
      }
      pos = out;
    }
    return pos;
  };
}

function stopListFeatures(
  ref: ReferenceStore,
  live: ReferenceStore,
  input: DiffGeometryInput
): Feature<LineString, DiffFeatureProps>[] {
  const out: Feature<LineString, DiffFeatureProps>[] = [];
  const refPos = positionsOf(ref);
  const livePos = positionsOf(live);
  const refLabel = tripLabelsOf(ref);
  const liveLabel = tripLabelsOf(live);
  /** By line, the routes of the trips that share it. */
  const drawn = new Map<string, { p: DiffFeatureProps; owners: Set<string> }>();
  const draw = (
    stops: string[],
    pos: Map<string, Position>,
    route: string,
    p: DiffFeatureProps
  ): void => {
    const coords = stops.flatMap((id) => {
      const at = pos.get(id);
      return at ? [at] : [];
    });
    const once = `${p.side}:${p.state}:${coords.join(';')}`;
    if (coords.length < 2) {
      return;
    }
    let shared = drawn.get(once);
    if (!shared) {
      shared = { p, owners: new Set() };
      drawn.set(once, shared);
      out.push(line(coords, p));
    }
    shared.owners.add(diffOwner('routes', route));
    shared.p.owners = JSON.stringify([...shared.owners]);
  };
  for (const { key, entry, ids } of input.trips) {
    const before =
      entry.kind === 'added'
        ? []
        : ref.tripStops(ids.ref).map((s) => s.stop_id);
    const after =
      entry.kind === 'removed'
        ? []
        : live.tripStops(ids.live).map((s) => s.stop_id);
    if (
      entry.kind === 'changed' &&
      before.map((id) => input.stopRenames.get(id) ?? id).join('\u0000') ===
        after.join('\u0000')
    ) {
      continue;
    }
    if (entry.kind !== 'removed') {
      const trip = tripRow(live, ids.live);
      if (!hasShape(live, trip)) {
        draw(
          after,
          livePos(),
          trip?.route_id ?? '',
          props('trips', key, entry, 'live', [], liveLabel(ids.live, trip))
        );
      }
    }
    if (entry.kind !== 'added') {
      const trip = tripRow(ref, ids.ref);
      if (!hasShape(ref, trip)) {
        const label =
          entry.kind === 'removed' ? refLabel(ids.ref, trip) : undefined;
        const route = trip?.route_id ?? '';
        draw(
          before,
          refPos(),
          input.routeRenames.get(route) ?? route,
          props('trips', key, entry, 'reference', [], label)
        );
      }
    }
  }
  return out;
}

function zoneFeatures(
  input: DiffFileFeature[]
): Feature<ZoneGeometry, DiffFeatureProps>[] {
  const out: Feature<ZoneGeometry, DiffFeatureProps>[] = [];
  const draw = (
    zone: DiffFileFeature,
    side: 'live' | 'reference',
    label?: string
  ) => {
    const geometry = zone[side]?.geometry;
    if (geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon') {
      const p = props(
        GTFS_TABLES.LOCATIONS_GEOJSON,
        zone.key,
        zone,
        side,
        [],
        label
      );
      out.push({ type: 'Feature', geometry, properties: p });
    }
  };
  for (const zone of input) {
    const side = zone.kind === 'removed' ? 'reference' : 'live';
    if (zone.changed.includes('geometry')) {
      draw(zone, 'reference');
    }
    draw(zone, side, String(zone[side]?.properties?.stop_name || zone.key));
  }
  return out;
}

/** The map geometry of the diff `input` between `ref` and `live`. */
export function diffGeometry(
  ref: ReferenceStore,
  live: ReferenceStore,
  input: DiffGeometryInput
): DiffGeometry {
  const t0 = performance.now();
  const marks = stationMarks(ref, live, input);
  const out: DiffGeometry = {
    stops: collection(
      stopFeatures(input.stops, stationsOf(ref, live, input.stopRenames))
    ),
    shapes: collection(
      shapeFeatures(ref, live, input.shapes, routesOfShapes(ref, live, input))
    ),
    stopLists: collection(stopListFeatures(ref, live, input)),
    pathways: collection(marks.lines),
    spots: collection(marks.spots),
    stacks: collection(marks.stacks),
    zones: collection(zoneFeatures(input.zones)),
  };
  const points = out.shapes.features.reduce(
    (n, f) => n + f.geometry.coordinates.length,
    0
  );
  console.log(
    `[FeedDiff] geometry in ${Math.round(performance.now() - t0)}ms: ${out.stops.features.length} stop feature(s), ${out.shapes.features.length} shape line(s) (${points} point(s)), ${out.stopLists.features.length} stop list line(s), ${out.pathways.features.length} pathway line(s), ${out.spots.features.length} pathway icon(s), ${out.zones.features.length} zone(s)`
  );
  return out;
}
