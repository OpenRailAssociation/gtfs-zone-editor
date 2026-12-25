/**
 * The URL hash is the navigation state: a page state written to the hash reads
 * back unchanged, and a hash that names an incomplete modal drops the modal
 * with a warning rather than throwing. Files' "Only changed rows" is kept only
 * beside diff mode, and only on the Files modal.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#state-model
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageState } from '../src/types/page-state';
import { isPageState } from '../src/types/page-state';
import { PageStateManager } from '../src/modules/page-state-manager';
import { withDiffParams } from '../src/utils/diff-mode';
import { pageStateCodec } from '../src/utils/page-state-codec';

/** Serialize to a hash string and parse it back, as a reload would. */
function roundTrip(state: PageState): PageState {
  const hash = pageStateCodec.toParams(state).toString();
  return pageStateCodec.fromParams(new URLSearchParams(hash));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('timetable modal in the hash', () => {
  it('round trips without a trip', () => {
    const state: PageState = {
      type: 'route',
      route_id: 'R1',
      modal: {
        type: 'timetable',
        route_id: 'R1',
        service_id: 'WK',
        direction_id: '0',
      },
    };
    expect(roundTrip(state)).toEqual(state);
    expect(pageStateCodec.toParams(state).has('modal_trip')).toBe(false);
  });

  it('round trips with a trip', () => {
    const state: PageState = {
      type: 'home',
      modal: {
        type: 'timetable',
        route_id: 'R1',
        service_id: 'WK',
        trip_id: 'T42',
      },
    };
    expect(pageStateCodec.toParams(state).get('modal_trip')).toBe('T42');
    expect(roundTrip(state)).toEqual(state);
    expect(isPageState(roundTrip(state))).toBe(true);
  });

  it('round trips ids that need encoding', () => {
    const state: PageState = {
      type: 'home',
      modal: {
        type: 'timetable',
        route_id: 'R 1&x',
        service_id: 'WK=1',
        direction_id: '1',
        trip_id: 'T#42 &?=',
      },
    };
    expect(roundTrip(state)).toEqual(state);
  });

  it('drops modal_trip with no modal_route, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const state = pageStateCodec.fromParams(
      new URLSearchParams('modal=timetable&modal_service=WK&modal_trip=T42')
    );
    expect(state).toEqual({ type: 'home' });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[PageStateManager]')
    );
  });
});

describe('isModalState on the timetable modal', () => {
  it('rejects a trip_id that is not a string', () => {
    expect(
      isPageState({
        type: 'home',
        modal: {
          type: 'timetable',
          route_id: 'R1',
          service_id: 'WK',
          trip_id: 42,
        },
      })
    ).toBe(false);
  });
});

describe('removed entity page in the hash', () => {
  it('round trips a composite key with its table', () => {
    const state: PageState = {
      type: 'removed',
      table: 'calendar_dates',
      key: 'WK:20260101',
    };
    expect(pageStateCodec.toParams(state).get('removed_key')).toBe(
      'WK:20260101'
    );
    expect(roundTrip(state)).toEqual(state);
    expect(isPageState(roundTrip(state))).toBe(true);
  });

  it('round trips an empty key under a modal', () => {
    const state: PageState = {
      type: 'removed',
      table: 'agency',
      key: '',
      modal: { type: 'check' },
    };
    expect(roundTrip(state)).toEqual(state);
  });

  it('needs both params', () => {
    expect(
      pageStateCodec.fromParams(new URLSearchParams('removed_table=stops'))
    ).toEqual({ type: 'home' });
  });

  it('rejects a removed state without a key', () => {
    expect(isPageState({ type: 'removed', table: 'stops' })).toBe(false);
  });
});

describe('changed rows in the hash', () => {
  const state: PageState = {
    type: 'stop',
    stop_id: 'S1',
    modal: { type: 'files', table: 'stops.txt', changed: true },
  };

  it('round trips on the Files modal', () => {
    expect(pageStateCodec.toParams(state).get('modal_changed')).toBe('1');
    expect(roundTrip(state)).toEqual(state);
    expect(isPageState(roundTrip(state))).toBe(true);
  });

  it('is absent when off, and only 1 turns it on', () => {
    const off: PageState = {
      type: 'home',
      modal: { type: 'files', table: 'stops.txt' },
    };
    expect(pageStateCodec.toParams(off).has('modal_changed')).toBe(false);
    expect(
      pageStateCodec.fromParams(
        new URLSearchParams('modal=files&modal_table=stops.txt&modal_changed=0')
      )
    ).toEqual(off);
  });

  it('belongs to the Files modal alone', () => {
    expect(
      pageStateCodec.fromParams(
        new URLSearchParams('modal=check&modal_changed=1')
      )
    ).toEqual({ type: 'home', modal: { type: 'check' } });
    expect(
      isPageState({ type: 'home', modal: { type: 'check', changed: true } })
    ).toBe(false);
    expect(
      isPageState({ type: 'home', modal: { type: 'files', changed: false } })
    ).toBe(false);
  });

  it('is dropped without diff mode', () => {
    const manager = new PageStateManager();
    const hash = pageStateCodec.toParams(state).toString();
    expect(manager.urlToPageState(`${hash}&diff=1`)).toEqual(state);
    expect(manager.urlToPageState(hash).modal).toEqual({
      type: 'files',
      table: 'stops.txt',
    });
    const params = { modal: 'files', modal_changed: '1' };
    expect(withDiffParams(params, false, false)).toEqual({ modal: 'files' });
    expect(withDiffParams(params, true, false)).toEqual({
      ...params,
      diff: '1',
    });
  });
});
