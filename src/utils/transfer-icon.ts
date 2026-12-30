/**
 * The map icon of a transfer: the arrows of the Transfers button on a round
 * badge, where a pathway has a square one.
 */

import { paintShapes } from 'gtfs-zone-web-common/marks/canvas';
import { GRID, PAPER } from 'gtfs-zone-web-common/marks/tokens';
import type { Map as MapLibreMap } from 'maplibre-gl';

/** Diameter in px, across the edge. */
export const TRANSFER_ICON_PX = 22;

const DENSITY = 3;
const GLYPH =
  'M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5';
const GLYPH_SCALE = 0.62;

const disc = (r: number, fill: string) => ({
  d: `M${GRID / 2 - r} ${GRID / 2}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`,
  fill,
});

/** The id of the icon in these colours, drawn on the map if it is not yet. */
export function ensureTransferIcon(
  map: MapLibreMap,
  fill: string,
  edge: string
): string {
  const id = `transfer-icon|${fill}|${edge}`;
  if (!map.hasImage(id)) {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const px = TRANSFER_ICON_PX * DENSITY;
    ctx.canvas.width = px;
    ctx.canvas.height = px;
    ctx.scale(px / GRID, px / GRID);
    const inset = (GRID * (1 - GLYPH_SCALE)) / 2;
    paintShapes(ctx, [
      disc(GRID / 2, edge),
      disc(GRID / 2 - 1.4, fill),
      {
        d: GLYPH,
        stroke: PAPER,
        width: 2.8,
        at: { x: inset, y: inset, scale: GLYPH_SCALE },
      },
    ]);
    map.addImage(id, ctx.getImageData(0, 0, px, px), { pixelRatio: DENSITY });
  }
  return id;
}
