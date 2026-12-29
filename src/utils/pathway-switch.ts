/**
 * The words on a pathway page for which way it goes, with the switch between the
 * two rows of a connection published once per direction. The live and the removed
 * page of a pathway both have it, each over the rows of its own kind.
 */

import type { ConnectedRow } from 'gtfs-zone-web-common/gtfs/pathway-connections';
import {
  directionSwitch,
  directionText,
  type PathwayDirection,
} from 'gtfs-zone-web-common/gtfs/station/pathway-direction';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';

/** `attributesOf` marks the button of a row for the page's click handling. */
export function renderPathwayDirection(
  direction: PathwayDirection<ConnectedRow>,
  pathway: ConnectedRow,
  stopName: (stop_id: string) => string | undefined,
  attributesOf: (pathway_id: string) => string
): string {
  const ends = [pathway.from_stop_id, pathway.to_stop_id].map(String);
  // Inside a station every node can have the name of the station.
  const isNamed = stopName(ends[0]) !== stopName(ends[1]);
  const choices = direction.rows.map((row) => {
    const [pathway_id, to] = [String(row.pathway_id), String(row.to_stop_id)];
    return {
      pathway_id,
      to: (isNamed && stopName(to)) || to,
      attributes: attributesOf(pathway_id),
    };
  });
  return `
      <p class="text-sm opacity-70">${escapeHtml(directionText(direction))}</p>
      ${choices.length ? directionSwitch(choices, String(pathway.pathway_id)) : ''}
    `;
}
