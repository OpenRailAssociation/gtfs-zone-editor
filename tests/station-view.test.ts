/**
 * How an open station is shown is in the hash as `view`, absent for the map,
 * beside the page and diff mode's own params. The open page is what a drawing
 * lights, and a click in one means the same rows as on the map.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#station-views
 */

import { describe, expect, it } from 'vitest';
import type { StationFocus } from 'gtfs-zone-web-common/gtfs/station/spotlight';
import { PageStateManager } from '../src/modules/page-state-manager';
import type { PageState } from '../src/types/page-state';
import { diffInParams, withDiffParams } from '../src/utils/diff-mode';
import {
  focusOfPage,
  targetsOfFocus,
  viewInParams,
  withViewParam,
} from '../src/utils/station-view';

describe('view in the hash', () => {
  it('reads the views and falls back to the map', () => {
    const read = (hash: string) => viewInParams(new URLSearchParams(hash));
    expect(read('stop=A&view=layers')).toBe('layers');
    expect(read('view=graph&stop=A')).toBe('graph');
    expect(read('stop=A')).toBe('map');
    expect(read('stop=A&view=sideways')).toBe('map');
  });

  it('is absent for the map and keeps the other params', () => {
    expect(withViewParam({ diff: '1' }, 'layers')).toEqual({
      diff: '1',
      view: 'layers',
    });
    expect(withViewParam({ diff: '1', view: 'layers' }, 'map')).toEqual({
      diff: '1',
    });
  });

  it('stays beside the page and diff mode', () => {
    const manager = new PageStateManager();
    manager.setFeedParams(
      withViewParam(withDiffParams({}, true, false), 'graph'),
      false
    );
    const page: PageState = { type: 'stop', stop_id: 'A' };
    const hash = manager.buildHash(page);
    const params = new URLSearchParams(hash);
    expect(viewInParams(params)).toBe('graph');
    expect(diffInParams(params)).toBe(true);
    expect(manager.urlToPageState(hash)).toEqual(page);
  });
});

describe('page and focus', () => {
  it('light the open object, the station for its own page', () => {
    const pages: PageState[] = [
      { type: 'stop', stop_id: 'S' },
      { type: 'stop', stop_id: 'node' },
      { type: 'pathway', pathway_id: 'P' },
    ];
    expect(pages.map((page) => focusOfPage(page, 'S'))).toEqual([
      { type: 'station' },
      { type: 'node', id: 'node' },
      { type: 'pathway', id: 'P' },
    ]);
  });
});

describe('what a click in a drawing means', () => {
  const way = (id: string, from: string, to: string, both = '0') => ({
    pathway_id: id,
    from_stop_id: from,
    to_stop_id: to,
    pathway_mode: '1',
    is_bidirectional: both,
  });
  const rows = {
    station: { stop_id: 'S' },
    stops: [{ stop_id: 'A' }, { stop_id: 'B' }],
    levels: [],
    pathways: [
      way('there', 'A', 'B'),
      way('back', 'B', 'A'),
      way('alone', 'A', 'B', '1'),
      way('', 'A', 'B', '1'),
    ],
  };
  const keys = (focus: StationFocus) =>
    targetsOfFocus(focus, rows).map(({ table, key }) => `${table} ${key}`);

  it('is the stop or the pathway itself', () => {
    expect(keys({ type: 'station' })).toEqual(['stops S']);
    expect(keys({ type: 'node', id: 'A' })).toEqual(['stops A']);
    expect(keys({ type: 'pathway', id: 'alone' })).toEqual(['pathways alone']);
  });

  it('is both rows of a pathway with one for each direction', () => {
    for (const id of ['there', 'back']) {
      expect(keys({ type: 'pathway', id })).toEqual([
        'pathways back',
        'pathways there',
      ]);
    }
  });

  it('is one of two opposite escalators, which are two machines', () => {
    const escalators = {
      ...rows,
      pathways: [way('up', 'A', 'B'), way('down', 'B', 'A')].map((row) => ({
        ...row,
        pathway_mode: '4',
      })),
    };
    expect(targetsOfFocus({ type: 'pathway', id: 'down' }, escalators)).toEqual(
      [{ table: 'pathways', key: 'down' }]
    );
  });

  it('is nothing for a level or a pathway without an id', () => {
    expect(keys({ type: 'level', id: 'L' })).toEqual([]);
    expect(keys({ type: 'pathway', id: '' })).toEqual([]);
  });
});
