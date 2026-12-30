/**
 * What a click on the map means, with the marks of diff mode over those of the
 * station: web-common's `map/station-click` finds the stops and pathways, its
 * `station-choice` lets the user pick one of several.
 */

import type { Map as MapLibreMap, Point } from 'maplibre-gl';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { chooseTarget } from 'gtfs-zone-web-common/gtfs/station/station-choice';
import type { StationTarget } from 'gtfs-zone-web-common/gtfs/station/station-views';
import {
  stationClickAt,
  type StationClick,
  type StationOverlay,
} from 'gtfs-zone-web-common/map/station-click';
import {
  PATHWAY_SPOTS_LAYER,
  STATION_STACKS_LAYER,
} from 'gtfs-zone-web-common/map/station-internals';
import type { DiffFeatureProps } from '../feed/diff-geometry';
import type { MergedRow } from '../feed/diff-station-marks';
import type { EditorFeed } from '../feed/editor-feed';
import type { DiffEntry } from '../feed/feed-diff';
import { diffDot } from '../utils/diff-field';
import {
  DIFF_LINES_CLICK_LAYER,
  DIFF_PATHWAYS_CLICK_LAYER,
  DIFF_PATHWAY_ICONS_LAYER,
  DIFF_SPOTS_LAYER,
  DIFF_STACKS_LAYER,
  DIFF_STOPS_CLICK_LAYER,
  readDiffProps,
  removedProps,
} from '../utils/diff-map-style';
import { diffEntries, removedEntities } from './page-diff';

export interface ClickTarget extends StationTarget {
  /** Set when the row is in the diff reference only. */
  removed?: DiffFeatureProps;
}

const STOPS_CLICK_LAYER = 'stops-clickarea';

const DIFF_OVERLAY: StationOverlay<ClickTarget> = {
  stacks: DIFF_STACKS_LAYER,
  spots: DIFF_SPOTS_LAYER,
  icons: DIFF_PATHWAY_ICONS_LAYER,
  lines: DIFF_PATHWAYS_CLICK_LAYER,
  stops: DIFF_STOPS_CLICK_LAYER,
  stopOf(properties) {
    const diff = readDiffProps(properties);
    return {
      table: 'stops',
      key: diff?.key ?? String(properties.stop_id),
      ...(diff?.state === 'removed' && { removed: diff }),
    };
  },
  rowsOf: ({ removed }) =>
    (JSON.parse(String(removed ?? '[]')) as MergedRow[]).map(
      ({ table, key }) => ({
        table,
        key,
        removed: removedProps({ table, key }),
      })
    ),
  onlyKeyOf: ({ differing, key }) => (differing === 1 ? String(key) : null),
};

/**
 * The stops, or else the pathways, that a click at `point` can mean. Empty where
 * neither is on top, as under a changed line of the diff.
 */
export const clickTargetsAt = (map: MapLibreMap, point: Point): ClickTarget[] =>
  stationTargetsAt(map, point).targets;

/** `clickTargetsAt`, and whether a stop is only near the click. */
export function stationTargetsAt(
  map: MapLibreMap,
  point: Point
): StationClick<ClickTarget> {
  const isHit = (...layers: string[]) => {
    const present = layers.filter((id) => map.getLayer(id));
    return (
      present.length > 0 &&
      map.queryRenderedFeatures(point, { layers: present }).length > 0
    );
  };
  if (
    isHit(DIFF_LINES_CLICK_LAYER) &&
    !isHit(
      DIFF_STACKS_LAYER,
      STATION_STACKS_LAYER,
      DIFF_SPOTS_LAYER,
      PATHWAY_SPOTS_LAYER,
      DIFF_STOPS_CLICK_LAYER
    )
  ) {
    return { targets: [], isNear: false };
  }
  return stationClickAt(map, point, STOPS_CLICK_LAYER, DIFF_OVERLAY);
}

/** Ask which of several targets is meant; null when the user cancels. */
export async function chooseFeedTarget(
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
  return chooseTarget(targets, {
    row: ({ table, key, removed }) =>
      removed
        ? (removedRows.get(`${table}|${key}`) ?? null)
        : feed.byKey(table, key),
    stop: (stop_id) =>
      feed.byKey('stops', stop_id) ??
      removedRows.get(`stops|${stop_id}`) ??
      null,
    levelName: (level_id) =>
      level_id && (feed.byKey('levels', level_id)?.level_name || level_id),
    mark({ table, key, removed }) {
      const entry = entries.get(table)?.get(key);
      return entry && (entry.kind === 'removed') === !!removed
        ? diffDot(entry.kind, entry.formatting)
        : '';
    },
  });
}
