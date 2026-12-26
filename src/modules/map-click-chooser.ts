/**
 * A click on the map that means several things: the stops and pathways of a
 * station's number badge, the rows of a merged pathway line, or stops drawn on
 * one spot. `clickTargetsAt` finds them, `chooseTarget` lets the user pick one.
 */

import type { Map as MapLibreMap, MapGeoJSONFeature, Point } from 'maplibre-gl';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import {
  PATHWAYS_CLICKAREA_LAYER,
  PATHWAYS_ICONS_LAYER,
  STATION_STACKS_LAYER,
} from 'gtfs-zone-web-common/map/station-internals';
import { PATHWAY_MODE_STYLES } from 'gtfs-zone-web-common/map/pathway-style';
import { stopTypeLabel } from 'gtfs-zone-web-common/ui/breadcrumb-trail';
import { stopMarker } from 'gtfs-zone-web-common/ui/search-controller';
import type { DiffFeatureProps } from '../feed/diff-geometry';
import type { MergedRow } from '../feed/diff-station-marks';
import type { EditorFeed } from '../feed/editor-feed';
import type { DiffEntry } from '../feed/feed-diff';
import { t } from '../i18n/messages';
import { diffDot } from '../utils/diff-field';
import {
  DIFF_LINES_CLICK_LAYER,
  DIFF_PATHWAYS_CLICK_LAYER,
  DIFF_PATHWAY_ICONS_LAYER,
  DIFF_STACKS_LAYER,
  DIFF_STOPS_CLICK_LAYER,
  readDiffProps,
} from '../utils/diff-map-style';
import { pathwayModeLabel } from '../utils/pathway-modes';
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
/**
 * About the radius of a drawn stop. Its click area is far wider, and covers the
 * icons of short pathways beside it.
 */
const STOP_MARKER_PX = 10;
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

/** Every row in a badge or a line, from the station's layers or the diff's. */
function rowsIn({ properties }: MapGeoJSONFeature): ClickTarget[] {
  const list = <T>(name: string): T[] =>
    JSON.parse(String(properties[name] ?? '[]')) as T[];
  return [
    ...list<string>('stop_ids').map((key) => ({
      table: 'stops' as const,
      key,
    })),
    ...list<string>('pathway_ids').map((key) => ({
      table: 'pathways' as const,
      key,
    })),
    ...list<MergedRow>('removed').map(({ table, key }) => ({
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

/** The stops drawn where the topmost one is, that one first. */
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
 * The stops, or else the pathways, that a click at `point` can mean. Empty
 * where neither is on top.
 */
export function clickTargetsAt(map: MapLibreMap, point: Point): ClickTarget[] {
  const [stack] = [
    ...hits(map, point, DIFF_STACKS_LAYER),
    ...hits(map, point, STATION_STACKS_LAYER),
  ];
  if (stack) {
    return rowsIn(stack);
  }
  const diffStops = hits(map, point, DIFF_STOPS_CLICK_LAYER);
  if (
    diffStops.length === 0 &&
    hits(map, point, DIFF_LINES_CLICK_LAYER).length > 0
  ) {
    return [];
  }
  const stops = [...diffStops, ...hits(map, point, 'stops-clickarea')];
  const icons = [
    ...hits(map, point, DIFF_PATHWAY_ICONS_LAYER),
    ...hits(map, point, PATHWAYS_ICONS_LAYER),
  ];
  if (
    stops.length > 0 &&
    (icons.length === 0 ||
      stops.some((stop) => pixelOf(map, stop).dist(point) <= STOP_MARKER_PX))
  ) {
    return stopsOnSpot(map, stops);
  }
  const [line] = [
    ...icons,
    ...hits(map, point, DIFF_PATHWAYS_CLICK_LAYER),
    ...hits(map, point, PATHWAYS_CLICKAREA_LAYER),
  ];
  return line ? rowsIn(line) : [];
}

/** What the list shows of the targets, looked up by the caller. */
export interface ChoiceLookup {
  row(target: ClickTarget): Row | null;
  stop(stop_id: string): Row | null;
  levelName(level_id: string): string;
  modeIcon(mode: number): string;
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
function pathwayEnds(row: Row, lookup: ChoiceLookup) {
  const ends = [row.from_stop_id, row.to_stop_id].map((id) => ({
    id,
    stop: lookup.stop(id),
  }));
  const [from, to] = ends.map(({ id, stop }) => stop?.stop_name || id);
  const levels = new Set(
    ends.map(({ stop }) => lookup.levelName(stop?.level_id ?? ''))
  );
  levels.delete('');
  const arrow = row.is_bidirectional === '1' ? ' ↔ ' : ' → ';
  return {
    label:
      from === to
        ? ends.map(({ id }) => id).join(arrow)
        : [from, to].join(arrow),
    levels: [...levels].join(arrow),
  };
}

/** A pathway and, right after it, the one that runs the other way. */
function pairDirections<T extends { row: Row }>(sorted: T[]): [T, boolean][] {
  const key = (from: string, to: string, row: Row) =>
    JSON.stringify([from, to, modeOf(row)]);
  const waiting = new Map<string, T[]>();
  for (const item of sorted) {
    const own = key(item.row.from_stop_id, item.row.to_stop_id, item.row);
    waiting.set(own, [...(waiting.get(own) ?? []), item]);
  }
  const placed = new Set<T>();
  const out: [T, boolean][] = [];
  for (const item of sorted) {
    if (placed.has(item)) {
      continue;
    }
    placed.add(item);
    out.push([item, false]);
    const { from_stop_id, to_stop_id } = item.row;
    const back = waiting
      .get(key(to_stop_id, from_stop_id, item.row))
      ?.find((other) => !placed.has(other));
    if (back) {
      placed.add(back);
      out.push([back, true]);
    }
  }
  return out;
}

/** The picker's options; each `value` is the index of its target. */
export function choiceOptions(
  targets: readonly ClickTarget[],
  lookup: ChoiceLookup
): OptionPickerItem[] {
  const found = targets.map((target, index) => ({
    target,
    index,
    row: lookup.row(target) ?? ({} as Row),
  }));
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
    ...(targets.length > SHORT_LIST ? { group: kind } : { secondary: kind }),
    icon: icon + lookup.mark(target),
    detail: details.filter(Boolean).join(' · '),
  });

  const stops = found
    .filter(({ target }) => target.table === 'stops')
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
      return option(item, stopKind(row), stopMarker(row.location_type), name, [
        target.key,
        lookup.levelName(row.level_id ?? ''),
        ...about,
      ]);
    });

  const ways = found
    .filter(({ target }) => target.table === 'pathways')
    .map((item) => ({ ...item, ends: pathwayEnds(item.row, lookup) }))
    .sort(
      (a, b) =>
        modeOf(a.row) - modeOf(b.row) ||
        byName.compare(a.ends.label, b.ends.label) ||
        byName.compare(a.target.key, b.target.key)
    );
  const pathways = pairDirections(ways).map(([item, continues]) => ({
    ...option(
      item,
      pathwayModeLabel(modeOf(item.row)),
      lookup.modeIcon(modeOf(item.row)),
      item.ends.label,
      [item.target.key, item.ends.levels]
    ),
    continues,
  }));
  return [...stops, ...pathways];
}

/** The glyph that the map draws on a pathway of this mode, as an image. */
function mapModeIcon(map: MapLibreMap, mode: number): string {
  const { icon } = PATHWAY_MODE_STYLES[mode] ?? PATHWAY_MODE_STYLES[1];
  const image = map.getImage(icon)?.data;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!image || !context) {
    return '';
  }
  canvas.width = image.width;
  canvas.height = image.height;
  const pixels = context.createImageData(image.width, image.height);
  pixels.data.set(image.data);
  context.putImageData(pixels, 0, 0);
  return `<img src="${canvas.toDataURL()}" alt="" class="size-5 shrink-0">`;
}

/** Ask which of several targets is meant; null when the user cancels. */
export async function chooseTarget(
  map: MapLibreMap,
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
  const icons = new Map<number, string>();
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
    modeIcon(mode) {
      let icon = icons.get(mode);
      if (icon === undefined) {
        icon = mapModeIcon(map, mode);
        icons.set(mode, icon);
      }
      return icon;
    },
    mark({ table, key, removed }) {
      const entry = entries.get(table)?.get(key);
      return entry && (entry.kind === 'removed') === !!removed
        ? diffDot(entry.kind, entry.formatting)
        : '';
    },
  });
  console.log(`[MapClickChooser] ${targets.length} things at one place`);
  const picked = await showOptionPickerModal({
    title: t('mapChoice.title', { count: targets.length }),
    options,
    searchable: targets.length > SHORT_LIST,
  });
  return picked === null ? null : targets[Number(picked)];
}
