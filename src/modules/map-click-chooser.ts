/**
 * A click on the map that means several things: the stops and pathways of a
 * station's number badge, the rows of a shared pathway line, two lines too close
 * to tell apart, or stops drawn on one spot. `clickTargetsAt` finds them,
 * `chooseTarget` lets the user pick one.
 */

import type { Map as MapLibreMap, MapGeoJSONFeature, Point } from 'maplibre-gl';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import {
  PATHWAYS_ARROWS_LAYER,
  PATHWAYS_CLICKAREA_LAYER,
  PATHWAYS_ICONS_LAYER,
  STATION_STACKS_LAYER,
} from 'gtfs-zone-web-common/map/station-internals';
import { pathwayConnections } from 'gtfs-zone-web-common/gtfs/pathway-connections';
import type { StopKind } from 'gtfs-zone-web-common/gtfs/stop-markers';
import { pathwayIcon } from 'gtfs-zone-web-common/marks/svg';
import { stopTypeLabel } from 'gtfs-zone-web-common/ui/breadcrumb-trail';
import type { DiffFeatureProps } from '../feed/diff-geometry';
import type { MergedRow } from '../feed/diff-station-marks';
import type { EditorFeed } from '../feed/editor-feed';
import type { DiffEntry } from '../feed/feed-diff';
import { t } from '../i18n/messages';
import { diffDot } from '../utils/diff-field';
import { stopRowIcon } from '../utils/entity-icons';
import {
  DIFF_LINES_CLICK_LAYER,
  DIFF_PATHWAYS_CLICK_LAYER,
  DIFF_PATHWAY_ICONS_LAYER,
  DIFF_STACKS_LAYER,
  DIFF_STOPS_CLICK_LAYER,
  readDiffProps,
} from '../utils/diff-map-style';
import { pathwayModeLabel } from '../utils/pathway-modes';
import { stopMarkPx } from '../utils/stop-marks';
import {
  showOptionPickerModal,
  type OptionPickerItem,
} from './option-picker-modal';
import { diffEntries, removedEntities } from './page-diff';

export interface ClickTarget {
  table: 'stops' | 'pathways';
  key: string;
  /** Set when the row is in the diff reference only. */
  removed?: DiffFeatureProps;
}

/** Markers whose centres are this close cannot be told apart. */
const SAME_SPOT_PX = 2;
/** Pathways that cross are both meant where a click is this equally close. */
const SAME_LINE_PX = 2;
/** Below this the icons of two bowed pathways cover each other. */
const TWIN_GAP_PX = 10;
const M_PER_DEG_LAT = 110540;
/** A longer list gets group headings and a search box. */
const SHORT_LIST = 8;
/** station, platform, entrance, generic node, boarding area */
const LOCATION_TYPE_ORDER = [1, 0, 2, 3, 4];

const byName = new Intl.Collator(undefined, { numeric: true });

function hits(
  map: MapLibreMap,
  point: Point,
  layer: string
): MapGeoJSONFeature[] {
  return map.getLayer(layer)
    ? map.queryRenderedFeatures(point, { layers: [layer] })
    : [];
}

const listOf = <T>({ properties }: MapGeoJSONFeature, name: string): T[] =>
  JSON.parse(String(properties[name] ?? '[]')) as T[];

const pathwayTargets = (ids: string[]): ClickTarget[] =>
  ids.map((key) => ({ table: 'pathways', key }));

/**
 * The pathways of a line and what the diff removed from it. Its `stop_ids` are
 * the ends it is dimmed by, not part of it.
 */
function lineRows(feature: MapGeoJSONFeature): ClickTarget[] {
  return [
    ...pathwayTargets(listOf<string>(feature, 'pathway_ids')),
    ...listOf<MergedRow>(feature, 'removed').map(({ table, key }) => ({
      table,
      key,
      removed: {
        table,
        key,
        state: 'removed' as const,
        side: 'reference' as const,
        formatting: false,
      },
    })),
  ];
}

/** Every stop and pathway at the place of a badge. */
const stackRows = (feature: MapGeoJSONFeature): ClickTarget[] => [
  ...listOf<string>(feature, 'stop_ids').map((key) => ({
    table: 'stops' as const,
    key,
  })),
  ...lineRows(feature),
];

/** The parts of a line in pixels; a tile can cut it into several. */
function partsOf(map: MapLibreMap, { geometry }: MapGeoJSONFeature): Point[][] {
  const parts =
    geometry.type === 'MultiLineString'
      ? geometry.coordinates
      : [(geometry as GeoJSON.LineString).coordinates];
  return parts.map((part) =>
    part.map((at) => map.project(at as [number, number]))
  );
}

function distanceTo(parts: Point[][], point: Point): number {
  let nearest = Infinity;
  for (const part of parts) {
    for (let i = 1; i < part.length; i++) {
      const along = part[i].sub(part[i - 1]);
      const from = point.sub(part[i - 1]);
      const length = along.x ** 2 + along.y ** 2 || 1;
      const share = (from.x * along.x + from.y * along.y) / length;
      const on = along.mult(Math.max(0, Math.min(1, share)));
      nearest = Math.min(nearest, from.dist(on));
    }
  }
  return nearest;
}

/**
 * The rows that a click on one line means. The two directions of one walkway
 * are no choice: it is the one that differs, or else the one that leaves from
 * the end nearer to the click.
 */
function rowsOfLine(
  map: MapLibreMap,
  point: Point,
  feature: MapGeoJSONFeature
): ClickTarget[] {
  const rows = lineRows(feature);
  const { count, key, differing } = feature.properties;
  const isWayBack = !!rows[0]?.removed !== !!rows[1]?.removed;
  if (count !== 1 || rows.length !== 2 || isWayBack) {
    return rows;
  }
  if (differing === 1) {
    return rows.filter((row) => row.key === key);
  }
  const parts = partsOf(map, feature);
  const start = parts[0][0];
  const end = parts.at(-1)!.at(-1)!;
  return [rows[point.dist(start) <= point.dist(end) ? 0 : 1]];
}

/** The other of two bowed lines where the zoom draws them as good as one. */
function closeTwin(
  map: MapLibreMap,
  { geometry, properties }: MapGeoJSONFeature
): string[] {
  if (!properties.twin_ids) {
    return [];
  }
  const [lng, lat] = (
    geometry.type === 'MultiLineString'
      ? geometry.coordinates[0][0]
      : (geometry as GeoJSON.LineString).coordinates[0]
  ) as [number, number];
  const north = lat + Number(properties.twin_gap_m) / M_PER_DEG_LAT;
  const gap = map.project([lng, lat]).dist(map.project([lng, north]));
  return gap < TWIN_GAP_PX
    ? (JSON.parse(String(properties.twin_ids)) as string[])
    : [];
}

/** The pathways that a click means: of the icon or arrow hit, else the nearest. */
function pathwaysAt(map: MapLibreMap, point: Point): ClickTarget[] {
  const [icon] = [
    ...hits(map, point, DIFF_PATHWAY_ICONS_LAYER),
    ...hits(map, point, PATHWAYS_ICONS_LAYER),
    ...hits(map, point, PATHWAYS_ARROWS_LAYER),
  ];
  const lines = icon
    ? [{ feature: icon, distance: 0 }]
    : [
        ...hits(map, point, DIFF_PATHWAYS_CLICK_LAYER),
        ...hits(map, point, PATHWAYS_CLICKAREA_LAYER),
      ].map((feature) => ({
        feature,
        distance: distanceTo(partsOf(map, feature), point),
      }));
  const nearest = Math.min(...lines.map(({ distance }) => distance));
  const targets = new Map<string, ClickTarget>();
  const seen = new Set<string>();
  for (const { feature, distance } of lines) {
    // The diff's line lies on the one of the map, and several tiles have both.
    const id = String(feature.properties.pathway_ids);
    if (distance > nearest + SAME_LINE_PX || (id !== '[]' && seen.has(id))) {
      continue;
    }
    seen.add(id);
    const twin = closeTwin(map, feature);
    const rows =
      twin.length > 0
        ? [...lineRows(feature), ...pathwayTargets(twin)]
        : rowsOfLine(map, point, feature);
    for (const target of rows) {
      targets.set(`${!!target.removed}|${target.key}`, target);
    }
  }
  return [...targets.values()];
}

function stopTarget({ properties }: MapGeoJSONFeature): ClickTarget {
  const diff = readDiffProps(properties);
  return {
    table: 'stops',
    key: diff?.key ?? String(properties.stop_id),
    ...(diff?.state === 'removed' && { removed: diff }),
  };
}

function pixelOf(map: MapLibreMap, { geometry }: MapGeoJSONFeature): Point {
  return map.project(
    (geometry as GeoJSON.Point).coordinates as [number, number]
  );
}

/** The stops drawn where the first one is, that one first. */
function stopsOnSpot(
  map: MapLibreMap,
  features: MapGeoJSONFeature[]
): ClickTarget[] {
  const top = pixelOf(map, features[0]);
  const targets = new Map<string, ClickTarget>();
  for (const feature of features) {
    if (pixelOf(map, feature).dist(top) <= SAME_SPOT_PX) {
      const target = stopTarget(feature);
      targets.set(`${!!target.removed}|${target.key}`, target);
    }
  }
  return [...targets.values()];
}

/**
 * Whether a click is on the marker of a stop, not just near it: its click area
 * is far wider, and covers the pathways that end there.
 */
function isOnMarker(
  map: MapLibreMap,
  point: Point,
  stop: MapGeoJSONFeature
): boolean {
  const kind = stop.properties.kind as StopKind;
  return (
    pixelOf(map, stop).dist(point) <= stopMarkPx(kind, map.getZoom()) / 2 + 1
  );
}

/**
 * The stops, or else the pathways, that a click at `point` can mean. A stop
 * comes before a pathway only where its marker is hit. Empty where neither is on
 * top.
 */
export function clickTargetsAt(map: MapLibreMap, point: Point): ClickTarget[] {
  const [stack] = [
    ...hits(map, point, DIFF_STACKS_LAYER),
    ...hits(map, point, STATION_STACKS_LAYER),
  ];
  if (stack) {
    return stackRows(stack);
  }
  const diffStops = hits(map, point, DIFF_STOPS_CLICK_LAYER);
  if (
    diffStops.length === 0 &&
    hits(map, point, DIFF_LINES_CLICK_LAYER).length > 0
  ) {
    return [];
  }
  const stops = [...diffStops, ...hits(map, point, 'stops-clickarea')];
  const onMarker = stops
    .filter((stop) => isOnMarker(map, point, stop))
    .sort((a, b) => pixelOf(map, a).dist(point) - pixelOf(map, b).dist(point));
  if (onMarker.length > 0) {
    return stopsOnSpot(map, onMarker);
  }
  const pathways = pathwaysAt(map, point);
  return pathways.length > 0 || stops.length === 0
    ? pathways
    : stopsOnSpot(map, stops);
}

/** What the list shows of the targets, looked up by the caller. */
export interface ChoiceLookup {
  row(target: ClickTarget): Row | null;
  stop(stop_id: string): Row | null;
  levelName(level_id: string): string;
  /** The diff mark of a target, empty without one. */
  mark(target: ClickTarget): string;
}

const typeOf = (row: Row): number => parseInt(row.location_type, 10) || 0;
const modeOf = (row: Row): number => parseInt(row.pathway_mode, 10) || 1;

function stopKind(row: Row): string {
  return typeOf(row) === 0 && row.parent_station
    ? t('mapChoice.platform')
    : stopTypeLabel(typeOf(row));
}

/** Where a pathway goes, by stop ids where the names say nothing. */
function pathwayEnds(row: Row, isTwoWay: boolean, lookup: ChoiceLookup) {
  const ends = [row.from_stop_id, row.to_stop_id].map((id) => ({
    id,
    stop: lookup.stop(id),
  }));
  const [from, to] = ends.map(({ id, stop }) => stop?.stop_name || id);
  const levels = new Set(
    ends.map(({ stop }) => lookup.levelName(stop?.level_id ?? ''))
  );
  levels.delete('');
  const arrow = isTwoWay ? ' ↔ ' : ' → ';
  return {
    label:
      from === to
        ? ends.map(({ id }) => id).join(arrow)
        : [from, to].join(arrow),
    levels: [...levels].join(arrow),
  };
}

/**
 * The picker's options; each `value` is the index of its target. The two rows of
 * one connection are one option, which stands for the row that differs or else
 * the first: its page links to the other.
 */
export function choiceOptions(
  targets: readonly ClickTarget[],
  lookup: ChoiceLookup
): OptionPickerItem[] {
  const found = targets.map((target, index) => ({
    target,
    index,
    row: lookup.row(target) ?? ({} as Row),
  }));
  const ways = [false, true].flatMap((removed) =>
    pathwayConnections(
      found
        .filter(({ target }) => target.table === 'pathways')
        .filter(({ target }) => !!target.removed === removed)
        .map((item) => ({ ...item.row, pathway_id: item.target.key, item }))
    ).map(({ row, back }) => {
      const items = back ? [row.item, back.item] : [row.item];
      const differing = items.filter(({ target }) => lookup.mark(target));
      const item = differing.length === 1 ? differing[0] : row.item;
      const isTwoWay = !!back || item.row.is_bidirectional === '1';
      return {
        ...item,
        ids: items.map(({ target }) => target.key).join(', '),
        ends: pathwayEnds(item.row, isTwoWay, lookup),
      };
    })
  );
  const stopItems = found.filter(({ target }) => target.table === 'stops');
  const isLong = stopItems.length + ways.length > SHORT_LIST;

  const option = (
    { target, index }: (typeof found)[number],
    kind: string,
    icon: string,
    primary: string,
    details: string[]
  ): OptionPickerItem => ({
    value: String(index),
    primary,
    wrap: true,
    ...(isLong ? { group: kind } : { secondary: kind }),
    icon: icon + lookup.mark(target),
    detail: details.filter(Boolean).join(' · '),
  });

  const stops = stopItems
    .sort(
      (a, b) =>
        LOCATION_TYPE_ORDER.indexOf(typeOf(a.row)) -
          LOCATION_TYPE_ORDER.indexOf(typeOf(b.row)) ||
        byName.compare(a.row.stop_name ?? '', b.row.stop_name ?? '') ||
        byName.compare(a.target.key, b.target.key)
    )
    .map((item) => {
      const { row, target } = item;
      const name = row.stop_name || target.key;
      const about = [row.platform_code, row.stop_desc]
        .filter((text) => text && text !== name)
        .slice(0, 1);
      return option(item, stopKind(row), stopRowIcon(row), name, [
        target.key,
        lookup.levelName(row.level_id ?? ''),
        ...about,
      ]);
    });

  const pathways = ways
    .sort(
      (a, b) =>
        modeOf(a.row) - modeOf(b.row) ||
        byName.compare(a.ends.label, b.ends.label) ||
        byName.compare(a.target.key, b.target.key)
    )
    .map((item) =>
      option(
        item,
        pathwayModeLabel(modeOf(item.row)),
        pathwayIcon(modeOf(item.row)),
        item.ends.label,
        [item.ids, item.ends.levels]
      )
    );
  return [...stops, ...pathways];
}

/** Ask which of several targets is meant; null when the user cancels. */
export async function chooseTarget(
  feed: EditorFeed,
  targets: readonly ClickTarget[]
): Promise<ClickTarget | null> {
  if (targets.length <= 1) {
    return targets[0] ?? null;
  }
  const removedRows = new Map<string, Row>();
  const entries = new Map<string, ReadonlyMap<string, DiffEntry> | null>();
  for (const table of ['stops', 'pathways'] as const) {
    entries.set(table, await diffEntries(table));
    if (targets.some((x) => x.removed && x.table === table)) {
      for (const { key, row } of await removedEntities(table)) {
        removedRows.set(`${table}|${key}`, row);
      }
    }
  }
  const stop = (stop_id: string) =>
    feed.byKey('stops', stop_id) ?? removedRows.get(`stops|${stop_id}`) ?? null;
  const options = choiceOptions(targets, {
    row: ({ table, key, removed }) =>
      removed
        ? (removedRows.get(`${table}|${key}`) ?? null)
        : feed.byKey(table, key),
    stop,
    levelName: (level_id) =>
      level_id && (feed.byKey('levels', level_id)?.level_name || level_id),
    mark({ table, key, removed }) {
      const entry = entries.get(table)?.get(key);
      return entry && (entry.kind === 'removed') === !!removed
        ? diffDot(entry.kind, entry.formatting)
        : '';
    },
  });
  if (options.length === 1) {
    return targets[Number(options[0].value)];
  }
  console.log(`[MapClickChooser] ${options.length} things at one place`);
  const picked = await showOptionPickerModal({
    title: t('mapChoice.title', { count: options.length }),
    options,
    searchable: options.length > SHORT_LIST,
  });
  return picked === null ? null : targets[Number(picked)];
}
