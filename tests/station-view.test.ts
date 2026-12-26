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
  const keys = (focus: StationFocus, pathway_ids: string[] = []) =>
    targetsOfFocus(focus, pathway_ids, 'S').map(
      ({ table, key }) => `${table} ${key}`
    );

  it('is the stop itself', () => {
    expect(keys({ type: 'station' })).toEqual(['stops S']);
    expect(keys({ type: 'node', id: 'A' })).toEqual(['stops A']);
  });

  it('is every pathway of the line, as on the map', () => {
    expect(keys({ type: 'pathway', id: 'P1' }, ['P1'])).toEqual([
      'pathways P1',
    ]);
    expect(keys({ type: 'pathway', id: 'P2' }, ['P1', 'P2', 'P3'])).toEqual([
      'pathways P1',
      'pathways P2',
      'pathways P3',
    ]);
  });

  it('is nothing for a level or a pathway without an id', () => {
    expect(keys({ type: 'level', id: 'L' })).toEqual([]);
    expect(keys({ type: 'pathway', id: '' })).toEqual([]);
  });
});
