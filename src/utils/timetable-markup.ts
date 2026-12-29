/**
 * The timetable's markup split into its trip cells and the frame around them,
 * so that a redraw changing only a few cells replaces only those. Parsing and
 * laying out the whole table again is most of a redraw's cost.
 *
 * The renderer wraps each cell with `markCell`, `splitMarkup` takes the marks
 * out, and `patchCells` updates a drawn view when the frame is the same.
 */

// Control characters HTML cannot hold, so no escaped value contains one.
const CELL_START = '\u0001';
const CELL_END = '\u0002';
/** The view's attribute naming the render it was drawn from. */
const RENDER_ATTR = 'data-render';
/** Every element `markCell` wraps has one of these classes, and no other has. */
const CELL_SELECTOR = '.time-cell, .trip-actions-cell';
/** Set on a cell whose DOM no longer is what its markup says. */
const EDITED_ATTR = 'data-edited';

export interface TimetableMarkup {
  id: number;
  html: string;
  /** Everything but the cells, with a mark where each was. */
  frame: string;
  cells: string[];
}

let renders = 0;

/** Mark one `<td>` as a trip cell. */
export function markCell(html: string): string {
  return `${CELL_START}${html.trim()}${CELL_END}`;
}

/** `marked` is one element with an `id`, holding cells from `markCell`. */
export function splitMarkup(marked: string): TimetableMarkup {
  const id = ++renders;
  const [head, ...rest] = marked.split(CELL_START);
  const cells: string[] = [];
  const frame = [head];
  const html = [head.replace(' id=', ` ${RENDER_ATTR}="${id}" id=`)];
  for (const part of rest) {
    const end = part.indexOf(CELL_END);
    const cell = part.slice(0, end);
    const after = part.slice(end + 1);
    cells.push(cell);
    frame.push(after);
    html.push(cell, after);
  }
  return { id, html: html.join(''), frame: frame.join(CELL_START), cells };
}

/** Say that a cell's DOM changed by hand, so the next redraw replaces it. */
export function markCellEdited(element: Element): void {
  element.closest(CELL_SELECTOR)?.setAttribute(EDITED_ATTR, '');
}

/**
 * Bring `view`, drawn from `drawn`, to `next` by replacing the cells that
 * differ. Returns how many, or null, having changed nothing, when the view
 * has to be drawn whole.
 */
export function patchCells(
  view: Element,
  drawn: TimetableMarkup | null,
  next: TimetableMarkup
): number | null {
  if (
    !drawn ||
    view.getAttribute(RENDER_ATTR) !== String(drawn.id) ||
    drawn.frame !== next.frame ||
    drawn.cells.length !== next.cells.length
  ) {
    return null;
  }
  const elements = [...view.querySelectorAll(CELL_SELECTOR)];
  if (elements.length !== next.cells.length) {
    return null;
  }
  let replaced = 0;
  next.cells.forEach((html, i) => {
    if (html !== drawn.cells[i] || elements[i].hasAttribute(EDITED_ATTR)) {
      elements[i].outerHTML = html;
      replaced++;
    }
  });
  view.setAttribute(RENDER_ATTR, String(next.id));
  return replaced;
}
