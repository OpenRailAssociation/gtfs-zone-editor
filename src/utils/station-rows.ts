/**
 * Which station a page is about, what the page has open in it, and that station's own rows as web-common's
 * station drawings take them.
 */

import type {
  LevelRow,
  PathwayRow,
  StationRows,
  StopRow,
} from 'gtfs-zone-web-common/gtfs/station/station-rows';
import type { StationFocus } from 'gtfs-zone-web-common/gtfs/station/spotlight';
import type { EditorFeed } from '../feed/editor-feed';
import type { PageState } from '../types/page-state';
import { collectDescendantStops } from './stop-hierarchy';

type StationFeed = Pick<EditorFeed, 'byKey' | 'table'>;

/** Boarding area -> platform -> station, and room for one wrong row. */
const MAX_PARENT_HOPS = 4;

/**
 * The station a stop is in, itself for a station: the nearest row up its
 * `parent_station` chain with `location_type` 1. Null when there is none.
 */
export function stationIdOfStop(
  feed: StationFeed,
  stop_id: string
): string | null {
  let stop = feed.byKey('stops', stop_id);
  for (let hop = 0; stop && hop <= MAX_PARENT_HOPS; hop++) {
    if (Number(stop.location_type) === 1) {
      return stop.stop_id;
    }
    stop = stop.parent_station
      ? feed.byKey('stops', stop.parent_station)
      : null;
  }
  return null;
}

/** The station of a pathway's first end, or of its second without one. */
export function stationIdOfPathway(
  feed: StationFeed,
  pathway_id: string
): string | null {
  const pathway = feed.byKey('pathways', pathway_id);
  return (
    pathway &&
    (stationIdOfStop(feed, pathway.from_stop_id ?? '') ??
      stationIdOfStop(feed, pathway.to_stop_id ?? ''))
  );
}

/** The station that a page is about or in. */
export function stationIdOfPage(
  feed: StationFeed,
  state: PageState
): string | null {
  switch (state.type) {
    case 'stop':
      return stationIdOfStop(feed, state.stop_id);
    case 'pathway':
      return stationIdOfPathway(feed, state.pathway_id);
    default:
      return null;
  }
}

/** What a page of the station has open in its drawing. */
export function focusOfPage(
  state: PageState,
  station_id: string
): StationFocus {
  if (state.type === 'pathway') {
    return { type: 'pathway', id: state.pathway_id };
  }
  if (state.type === 'removed') {
    // Not among the live rows, so nothing of them is lit or dimmed.
    return { type: 'node', id: '' };
  }
  return state.type === 'stop' && state.stop_id !== station_id
    ? { type: 'node', id: state.stop_id }
    : { type: 'station' };
}

/**
 * Copies of the station's rows: every stop below it, the pathways with an end
 * among them and the levels they are on. Null when there is no such stop.
 */
export function stationRows(
  feed: StationFeed,
  station_id: string
): StationRows | null {
  const [station, ...below] = collectDescendantStops(feed, station_id).map(
    (stop) => ({ ...stop }) as StopRow
  );
  if (!station) {
    return null;
  }
  const stops = [station, ...below];
  const inside = new Set(stops.map((stop) => stop.stop_id));
  const used = new Set(stops.map((stop) => stop.level_id));
  return {
    station,
    stops,
    levels: feed
      .table('levels')
      .filter((level) => level.level_id && used.has(level.level_id))
      .map((level) => ({ ...level }) as LevelRow),
    pathways: feed
      .table('pathways')
      .filter(
        ({ from_stop_id, to_stop_id }) =>
          inside.has(from_stop_id) || inside.has(to_stop_id)
      )
      .map((pathway) => ({ ...pathway }) as PathwayRow),
  };
}
