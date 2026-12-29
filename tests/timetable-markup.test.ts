/**
 * A timetable redraw replaces only the trip cells whose markup changed or
 * whose DOM was changed by hand, and gives up, changing nothing, when
 * anything around them differs or the view was drawn from other markup.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#cost-of-an-edit
 */

import { describe, expect, it } from 'vitest';
import {
  markCell,
  patchCells,
  splitMarkup,
  type TimetableMarkup,
} from '../src/utils/timetable-markup';

const cell = (text: string) => `<td class="time-cell">${text}</td>`;

function markup(cells: string[], label = 'Stop'): TimetableMarkup {
  return splitMarkup(
    `<div id="schedule-view"><th>${label}</th>${cells.map((c) => markCell(cell(c))).join('')}</div>`
  );
}

/** The parts of a drawn view `patchCells` uses, holding its cells' markup. */
function draw(from: TimetableMarkup) {
  const render = /data-render="(\d+)"/.exec(from.html)![1];
  const attributes = new Map([['data-render', render]]);
  const cells = from.cells.map((html) => ({
    outerHTML: html,
    edited: false,
    hasAttribute() {
      return this.edited;
    },
  }));
  const view = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    querySelectorAll: () => cells,
  } as unknown as Element;
  return { view, cells, shown: () => cells.map((c) => c.outerHTML) };
}

describe('timetable markup', () => {
  it('gives the markup without its marks', () => {
    const { html, cells } = markup(['a', 'b']);
    expect(html.replace(/ data-render="\d+"/, '')).toBe(
      `<div id="schedule-view"><th>Stop</th>${cell('a')}${cell('b')}</div>`
    );
    expect(cells).toEqual([cell('a'), cell('b')]);
  });

  it('replaces the cells that differ, and the ones edited by hand', () => {
    const first = markup(['a', 'b', 'c']);
    const { view, cells, shown } = draw(first);
    cells[2].edited = true;
    cells[2].outerHTML = 'a preview';
    const next = markup(['a', 'B', 'c']);
    expect(patchCells(view, first, next)).toBe(2);
    expect(shown()).toEqual(next.cells);
    cells[2].edited = false;
    expect(patchCells(view, next, markup(['a', 'B', 'c']))).toBe(0);
  });

  it('changes nothing when the rest differs or another render was drawn', () => {
    const first = markup(['a', 'b']);
    const { view, shown } = draw(first);
    expect(patchCells(view, null, markup(['x', 'b']))).toBeNull();
    expect(patchCells(view, first, markup(['x', 'b'], 'New'))).toBeNull();
    expect(patchCells(view, first, markup(['x']))).toBeNull();
    expect(patchCells(view, markup(['a', 'b']), markup(['x', 'b']))).toBeNull();
    expect(shown()).toEqual(first.cells);
  });
});
