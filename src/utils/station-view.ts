/**
 * The station views' pure pieces: `view=` in the hash, and how a page and the
 * focus of a drawing name the same thing. Kept free of the DOM so they can be
 * tested alone.
 */

import type { StationFocus } from 'gtfs-zone-web-common/gtfs/station/spotlight';
import { pairPathways } from 'gtfs-zone-web-common/gtfs/station/station-graph';
import type { StationRows } from 'gtfs-zone-web-common/gtfs/station/station-rows';
import type { ClickTarget } from '../modules/map-click-chooser';
import type { PageState } from '../types/page-state';

export const VIEW_KINDS = ['map', 'layers', 'graph'] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

/**
 * How an open station is shown; absent for the map. It sits in the feed half
 * of the hash, so moving within the station keeps it.
 */
const VIEW_PARAM = 'view';

export function viewInParams(params: URLSearchParams): ViewKind {
  const named = params.get(VIEW_PARAM);
  return VIEW_KINDS.find((kind) => kind === named) ?? 'map';
}

/** The params with `view` set or removed, the others kept. */
export function withViewParam(
  feedParams: Record<string, string>,
  kind: ViewKind
): Record<string, string> {
  const next = { ...feedParams };
  delete next[VIEW_PARAM];
  if (kind !== 'map') {
    next[VIEW_PARAM] = kind;
  }
  return next;
}

/** What a page of the station has open in its drawing. */
export function focusOfPage(
  state: PageState,
  station_id: string
): StationFocus {
  if (state.type === 'pathway') {
    return { type: 'pathway', id: state.pathway_id };
  }
  return state.type === 'stop' && state.stop_id !== station_id
    ? { type: 'node', id: state.stop_id }
    : { type: 'station' };
}

/**
 * The rows that a click in a drawing can mean, as `clickTargetsAt` gives them
 * for the map: one line stands for both rows of a pathway that has one for
 * each direction. Empty for what is no object of the feed's own: a level, or a
 * pathway without an id.
 */
export function targetsOfFocus(
  focus: StationFocus,
  { station, pathways }: StationRows
): ClickTarget[] {
  switch (focus.type) {
    case 'station':
      return [{ table: 'stops', key: station.stop_id }];
    case 'node':
      return [{ table: 'stops', key: focus.id }];
    case 'pathway': {
      const line = pairPathways(pathways).find(({ row, back }) =>
        [row, back].some((each) => each?.pathway_id === focus.id)
      );
      return [line?.row, line?.back].flatMap((row) =>
        row?.pathway_id ? [{ table: 'pathways', key: row.pathway_id }] : []
      );
    }
    default:
      return [];
  }
}
