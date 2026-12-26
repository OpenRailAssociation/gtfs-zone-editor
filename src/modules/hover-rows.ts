/**
 * What is pointed at in the page's rows, for the views of a station to mark it,
 * and the other way round.
 */

import type { StationFocus } from 'gtfs-zone-web-common/gtfs/station/spotlight';
import { PATHWAY_REF_ROW, STOP_REF_ROW } from '../utils/entity-references';

const ROWS = `.${STOP_REF_ROW}, .${PATHWAY_REF_ROW}`;
const MARK = 'bg-base-200';

function objectOf(row: HTMLElement | null | undefined): StationFocus | null {
  const { stopId, pathwayId } = row?.dataset ?? {};
  if (pathwayId) {
    return { type: 'pathway', id: pathwayId };
  }
  return stopId ? { type: 'node', id: stopId } : null;
}

/** Tell `onPoint` which stop or pathway the pointer is on the row of. */
export function followRowHover(
  panel: HTMLElement,
  onPoint: (object: StationFocus | null) => void
): void {
  let last: HTMLElement | null = null;
  const point = (row: HTMLElement | null) => {
    if (row !== last) {
      last = row;
      onPoint(objectOf(row));
    }
  };
  panel.addEventListener('pointerover', (event) =>
    point((event.target as Element).closest<HTMLElement>(ROWS))
  );
  panel.addEventListener('pointerleave', () => point(null));
}

/** Mark the rows of what is pointed at in a view. */
export function markRows(panel: HTMLElement, ids: Iterable<string>): void {
  const marked = new Set(ids);
  for (const row of panel.querySelectorAll<HTMLElement>(ROWS)) {
    const object = objectOf(row);
    row.classList.toggle(
      MARK,
      object !== null && 'id' in object && marked.has(object.id)
    );
  }
}
