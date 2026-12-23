/**
 * The pill image of a diff map label: the name on a fill of its state's
 * colour, drawn on a canvas because the basemaps carry no glyphs.
 */

const LABEL_FONT = '700 11px system-ui, sans-serif';
const LABEL_HEIGHT = 16;

/**
 * `text` in `textColor` on a pill of `fill` with an `edge` outline, as image
 * data at 2x (register with `pixelRatio: 2`).
 */
export function diffLabelImage(
  text: string,
  fill: string,
  textColor: string,
  edge: string
): ImageData {
  const h = LABEL_HEIGHT;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = LABEL_FONT;
  const w = Math.max(h, Math.ceil(probe.measureText(text).width) + 10);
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
  ctx.fillText(text, 1 + w / 2, 1 + h / 2 + 0.5);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
