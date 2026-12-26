import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import {
  oppositePathway,
  type ConnectedRow,
} from 'gtfs-zone-web-common/gtfs/pathway-connections';

const ARROWS = {
  one: 'M2 8H24M18 2.5 24 8 18 13.5',
  two: 'M4 5H23M18.5 1 23 5M22 11.5H3M7.5 15.5 3 11.5',
};

export interface PathwayDirection<T> {
  isTwoWay: boolean;
  /**
   * The rows of a pathway that has one for each direction, else none. In the
   * same order from either row, so that the switch holds still when used.
   */
  rows: T[];
}

export function pathwayDirection<T extends ConnectedRow>(
  rows: readonly T[],
  pathway: T
): PathwayDirection<T> {
  const opposite = oppositePathway(rows, String(pathway.pathway_id));
  if (!opposite) {
    return { isTwoWay: String(pathway.is_bidirectional) === '1', rows: [] };
  }
  return {
    isTwoWay: true,
    rows: [pathway, opposite].sort((a, b) =>
      String(a.pathway_id) < String(b.pathway_id) ? -1 : 1
    ),
  };
}

/** Between the two ends. What it says is in the words below. */
export const directionArrow = (isTwoWay: boolean): string =>
  `<svg class="shrink-0" width="26" height="16" viewBox="0 0 26 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${isTwoWay ? ARROWS.two : ARROWS.one}"/></svg>`;

export interface DirectionChoice {
  pathway_id: string;
  label: string;
}

/** Opens the row of either direction. `rowClass` is what the host listens to. */
export const directionSwitch = (
  choices: readonly DirectionChoice[],
  open: string,
  { name, rowClass }: { name: string; rowClass: string }
): string =>
  `<div class="join w-full" role="group" aria-label="${escapeHtml(name)}">${choices
    .map(({ pathway_id, label }) => {
      const isOpen = pathway_id === open;
      return `<button type="button" class="btn btn-sm join-item h-auto min-h-8 min-w-0 flex-1 py-1 font-normal ${isOpen ? 'btn-primary' : rowClass}" aria-pressed="${isOpen}" data-pathway-id="${escapeHtml(pathway_id)}"><span class="line-clamp-2 break-words">${escapeHtml(label)}</span></button>`;
    })
    .join('')}</div>`;
