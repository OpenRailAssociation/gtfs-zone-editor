/**
 * The pill image of a diff map label: the state's sign and the name on a fill
 * of its colour, drawn on a canvas because the basemaps carry no glyphs.
 */

import { SIGN } from 'gtfs-zone-web-common/marks/glyphs';
import { GRID } from 'gtfs-zone-web-common/marks/tokens';
import type { DiffKind } from '../feed/feed-diff';

const LABEL_FONT = '700 11px system-ui, sans-serif';
const LABEL_HEIGHT = 16;
/** Side of the grid of the sign, which fills the middle of it. */
const SIGN_PX = 18;
/** What the sign adds before the name. */
const SIGN_ROOM = 10;

/**
 * `text` in `textColor` on a pill of `fill` with an `edge` outline, as image
 * data at 2x (register with `pixelRatio: 2`).
 */
export function diffLabelImage(
  state: DiffKind,
  text: string,
  fill: string,
  textColor: string,
  edge: string
): ImageData {
  const h = LABEL_HEIGHT;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = LABEL_FONT;
  const w = Math.max(
    h,
    Math.ceil(probe.measureText(text).width) + 10 + SIGN_ROOM
  );
  const canvas = document.createElement('canvas');
  canvas.width = (w + 2) * 2;
  canvas.height = (h + 2) * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = edge;
  ctx.beginPath();
  ctx.roundRect(1, 1, w, h, h / 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.fillText(text, 1 + (w + SIGN_ROOM) / 2, 1 + h / 2 + 0.5);
  ctx.translate(10 - SIGN_PX / 2, 1 + (h - SIGN_PX) / 2);
  ctx.scale(SIGN_PX / GRID, SIGN_PX / GRID);
  ctx.strokeStyle = textColor;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D(SIGN[state]));
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
