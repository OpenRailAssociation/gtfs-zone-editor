/**
 * How an open station is shown is in the hash as `view`, beside the page and
 * diff mode's own params, and the open page is what a drawing lights.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#station-views
 */

import { describe, expect, it } from 'vitest';
import {
  viewInParams,
  withViewParam,
} from 'gtfs-zone-web-common/gtfs/station/station-views';
import { PageStateManager } from '../src/modules/page-state-manager';
import type { PageState } from '../src/types/page-state';
import { diffInParams, withDiffParams } from '../src/utils/diff-mode';
import { focusOfPage } from '../src/utils/station-rows';

describe('view in the hash', () => {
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
