/**
 * Stop move mode: a confirm is one update of the two coordinate columns, and
 * nothing when the stop did not move; keys act on the move only when nothing
 * else owns them.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#patch-system
 */

import { describe, expect, it } from 'vitest';
import { updateOp } from '../src/feed/patch-build';
import {
  coveredFromBottom,
  moveKeyAction,
  movedCoords,
  placeChanged,
} from '../src/utils/stop-move';

const STOP = {
  stop_id: 'S1',
  stop_name: 'One',
  stop_lat: '42.12345678',
  stop_lon: '-71.5',
};
const ORIGIN = { lat: 42.12345678, lng: -71.5 };

describe('movedCoords', () => {
  it('writes nothing for a move under the written precision', () => {
    expect(movedCoords(STOP, ORIGIN, ORIGIN)).toBeNull();
    expect(
      movedCoords(STOP, ORIGIN, { lat: 42.1234569, lng: -71.50000004 })
    ).toBeNull();
  });

  it('rounds to 6 decimals and is one update of the coordinates only', () => {
    const coords = movedCoords(STOP, ORIGIN, {
      lat: 42.200000123,
      lng: -71.6000009,
    });
    expect(coords).toEqual({ stop_lat: '42.2', stop_lon: '-71.600001' });
    expect(updateOp('stops', STOP, coords!)).toEqual({
      op: 'update',
      source: { table: 'stops', id: 'S1' },
      forward: { changes: { stop_lat: '42.2', stop_lon: '-71.600001' } },
      inverse: { changes: { stop_lat: '42.12345678', stop_lon: '-71.5' } },
    });
  });

  it('keeps the stored text of an axis that did not move', () => {
    expect(movedCoords(STOP, ORIGIN, { ...ORIGIN, lng: -71.6 })).toEqual({
      stop_lat: '42.12345678',
      stop_lon: '-71.6',
    });
  });

  it('writes both columns of a stop without coordinates', () => {
    const blank = { stop_id: 'S2', stop_lat: '', stop_lon: '' };
    const drawn = { lat: 42, lng: -71 };
    expect(movedCoords(blank, drawn, drawn)).toBeNull();
    expect(movedCoords(blank, drawn, { lat: 42, lng: -71.1 })).toEqual({
      stop_lat: '42',
      stop_lon: '-71.1',
    });
    expect(movedCoords(blank, null, drawn)).toEqual({
      stop_lat: '42',
      stop_lon: '-71',
    });
  });
});

describe('placeChanged', () => {
  it('is true for a stop that is gone or was moved, not for other edits', () => {
    expect(placeChanged(STOP, null)).toBe(true);
    expect(placeChanged(STOP, { ...STOP, stop_lon: '-71' })).toBe(true);
    expect(placeChanged(STOP, { ...STOP, stop_name: 'Uno' })).toBe(false);
  });
});

describe('moveKeyAction', () => {
  const press = (key: string, over = {}) => ({
    key,
    repeat: false,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...over,
  });
  /** An element whose only matching selector part is `tag`. */
  const on = (tag: string) => ({
    closest: (selector: string) =>
      selector.split(', ').includes(tag) ? ({} as Element) : null,
  });

  it('confirms on Enter and cancels on Escape', () => {
    expect(moveKeyAction(press('Enter'), on('canvas'))).toBe('confirm');
    expect(moveKeyAction(press('Escape'), on('canvas'))).toBe('cancel');
    expect(moveKeyAction(press('a'), on('canvas'))).toBeNull();
  });

  it('leaves both keys to a field being typed in', () => {
    for (const tag of ['input', 'textarea', 'select']) {
      expect(moveKeyAction(press('Enter'), on(tag))).toBeNull();
      expect(moveKeyAction(press('Escape'), on(tag))).toBeNull();
    }
  });

  it('leaves Enter, but not Escape, to a focused button', () => {
    expect(moveKeyAction(press('Enter'), on('button'))).toBeNull();
    expect(moveKeyAction(press('Escape'), on('button'))).toBe('cancel');
  });

  it('ignores modifiers, key repeat and IME input', () => {
    for (const over of [
      { ctrlKey: true },
      { shiftKey: true },
      { repeat: true },
      { isComposing: true },
    ]) {
      expect(moveKeyAction(press('Enter', over), on('canvas'))).toBeNull();
    }
  });
});

describe('coveredFromBottom', () => {
  const rect = (left: number, top: number, right: number, bottom: number) => ({
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  });
  const map = rect(0, 60, 400, 800);

  it('takes the highest panel lying over the map', () => {
    const sheet = rect(0, 380, 400, 740);
    const dock = rect(0, 740, 400, 800);
    expect(coveredFromBottom(map, [sheet, dock])).toBe(420);
    expect(coveredFromBottom(map, [rect(0, 740, 400, 740), dock])).toBe(60);
  });

  it('ignores a panel beside the map and a hidden one', () => {
    expect(coveredFromBottom(map, [rect(400, 60, 900, 800)])).toBe(0);
    expect(coveredFromBottom(map, [rect(0, 0, 0, 0)])).toBe(0);
  });
});
