/**
 * The pill image of a diff map label: the state's sign and the name on a fill
 * of its colour, drawn on a canvas because the basemaps carry no glyphs.
 */

import { markFont, paintShapes } from 'gtfs-zone-web-common/marks/canvas';
import { labelBadge } from 'gtfs-zone-web-common/marks/shapes';
import type { DiffKind } from '../feed/feed-diff';

/** Image data at 2x (register with `pixelRatio: 2`). */
export function diffLabelImage(
  state: DiffKind,
  text: string,
  fill: string,
  edge: string
): ImageData {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const { width, height, shapes } = labelBadge(
    text,
    { state, fill, edge },
    (measured, size) => {
      ctx.font = markFont(size);
      return ctx.measureText(measured).width;
    }
  );
  ctx.canvas.width = width * 2;
  ctx.canvas.height = height * 2;
  ctx.scale(2, 2);
  paintShapes(ctx, shapes);
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}
