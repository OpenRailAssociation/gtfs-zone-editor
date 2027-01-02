/**
 * Pure rules of the stop move mode: what a confirm writes, when an edit from
 * elsewhere makes the move stale, which keys act on it, and how much of the
 * map is covered.
 */

import type { FeedRow } from '../feed/editor-feed';

export interface LngLatPoint {
  lng: number;
  lat: number;
}

type StopRow = Readonly<Partial<FeedRow>>;

/** GTFS text of a coordinate, to 6 decimals (about 0.1 m). */
function coordText(value: number): string {
  return String(Number(value.toFixed(6)));
}

/** Whether two points are the same to the precision a move writes. */
export function samePoint(a: LngLatPoint, b: LngLatPoint): boolean {
  return (
    coordText(a.lat) === coordText(b.lat) &&
    coordText(a.lng) === coordText(b.lng)
  );
}

/**
 * The columns a move from `origin` to `at` writes, or null when the stop did
 * not move. A null origin is a stop drawn nowhere, so any place is a move. An
 * axis that did not move keeps its stored text, whatever its precision.
 */
export function movedCoords(
  row: StopRow,
  origin: LngLatPoint | null,
  at: LngLatPoint
): { stop_lat: string; stop_lon: string } | null {
  if (origin && samePoint(origin, at)) {
    return null;
  }
  const column = (stored: string | undefined, value: number): string => {
    const text = coordText(value);
    return stored && coordText(Number(stored)) === text ? stored : text;
  };
  return {
    stop_lat: column(row.stop_lat, at.lat),
    stop_lon: column(row.stop_lon, at.lng),
  };
}

/** Whether a stop was deleted, renamed or given other coordinates. */
export function placeChanged(before: StopRow, now: StopRow | null): boolean {
  return (
    !now ||
    (now.stop_lat ?? '') !== (before.stop_lat ?? '') ||
    (now.stop_lon ?? '') !== (before.stop_lon ?? '')
  );
}

const TYPING_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const OWNS_ENTER_SELECTOR = `${TYPING_SELECTOR}, button, a[href], summary, [role="button"]`;

/** What a key press does to the move. Null leaves it to whoever has focus. */
export function moveKeyAction(
  e: Pick<
    KeyboardEvent,
    | 'key'
    | 'repeat'
    | 'isComposing'
    | 'ctrlKey'
    | 'metaKey'
    | 'altKey'
    | 'shiftKey'
  >,
  target: Pick<Element, 'closest'> | null
): 'confirm' | 'cancel' | null {
  if (
    e.repeat ||
    e.isComposing ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.shiftKey
  ) {
    return null;
  }
  if (e.key === 'Escape') {
    return target?.closest(TYPING_SELECTOR) ? null : 'cancel';
  }
  if (e.key === 'Enter') {
    return target?.closest(OWNS_ENTER_SELECTOR) ? null : 'confirm';
  }
  return null;
}

type Rect = Pick<
  DOMRectReadOnly,
  'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'
>;

/** How far the panels lying over the map reach up from its bottom edge. */
export function coveredFromBottom(map: Rect, panels: Rect[]): number {
  const covered = panels
    .filter(
      (p) =>
        p.width > 0 &&
        p.height > 0 &&
        p.left < map.right &&
        p.right > map.left &&
        p.top < map.bottom
    )
    .map((p) => map.bottom - p.top);
  return Math.max(0, ...covered);
}
