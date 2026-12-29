/**
 * The view of a station lasts while that station is open: `restoreView` goes
 * back to what `showMap` covered, but not once the user picked another view or
 * left, and another station or any other page starts on the map.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#station-views
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viewInParams } from 'gtfs-zone-web-common/gtfs/station/station-views';
import type { EditorFeed, FeedRow } from '../src/feed/editor-feed';
import { PageStateManager } from '../src/modules/page-state-manager';
import { StationView } from '../src/modules/station-view';
import type { PageState } from '../src/types/page-state';

vi.mock('gtfs-zone-web-common/gtfs/station/station-pane', () => ({
  StationPane: class {
    bar = null;
    show() {}
    setHovered() {}
    cancelEmptyClick() {}
  },
}));

const STOPS: FeedRow[] = [
  { stop_id: 'S', location_type: '1' },
  { stop_id: 'S1', parent_station: 'S' },
  { stop_id: 'S2', parent_station: 'S' },
  { stop_id: 'T', location_type: '1' },
];

vi.mock('../src/modules/osm-shapes-switch', () => ({
  OsmShapesSwitch: class {
    show() {}
  },
}));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal('document', { getElementById: () => ({}) });
  vi.stubGlobal('window', {
    location: { hash: '' },
    addEventListener: () => {},
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(rows = STOPS) {
  const feed = {
    isOpen: true,
    table: (name: string) => (name === 'stops' ? rows : []),
    byKey: (_: string, id: string) =>
      rows.find(({ stop_id }) => stop_id === id) ?? null,
    onEdit: () => {},
    onFeedReplaced: () => {},
  };
  const pages = new PageStateManager();
  const view = new StationView(feed as unknown as EditorFeed, pages, {
    setMapMode: () => {},
    showOpenObject: () => {},
    openTargets: async () => {},
    handleEmptyClick: async () => {},
    stationMarker: () => null,
    setOsmShapes: () => {},
  });
  view.initialize();
  const go = (page: PageState) => pages.navigateTo(page);
  const kind = () =>
    viewInParams(new URLSearchParams(pages.buildHash(pages.getPageState())));
  return { view, pages, rows, go, kind };
}

const stop = (stop_id: string): PageState => ({ type: 'stop', stop_id });

describe('the view of a station', () => {
  it('lasts within the station and no further', async () => {
    const { view, go, kind } = open();
    await go(stop('S1'));
    view.show('layers');
    await go(stop('S2'));
    expect(kind()).toBe('layers');
    await go(stop('T'));
    expect(kind()).toBe('map');
    view.show('graph');
    await go({ type: 'home' });
    expect(kind()).toBe('map');
  });

  it('comes back after the map was needed', async () => {
    const { view, go, kind } = open();
    await go(stop('S1'));
    view.show('graph');
    view.showMap();
    expect(kind()).toBe('map');
    await go(stop('S2'));
    view.restoreView();
    expect(kind()).toBe('graph');
  });

  it('stays gone after leaving or another choice', async () => {
    const { view, go, kind } = open();
    for (const page of [stop('T'), { type: 'home' } as const]) {
      await go(stop('S1'));
      view.show('layers');
      view.showMap();
      await go(page);
      view.restoreView();
      expect(kind()).toBe('map');
    }
    await go(stop('S1'));
    view.show('layers');
    view.showMap();
    view.show('map');
    view.restoreView();
    expect(kind()).toBe('map');
  });

  it('follows a renamed station', async () => {
    const { view, pages, rows, go, kind } = open(
      STOPS.map((row) => ({ ...row }))
    );
    await go(stop('S'));
    view.show('layers');
    rows[0] = { ...rows[0], stop_id: 'N' };
    pages.followRename('stop_id', 'S', 'N');
    view.followRename('stop_id', 'S', 'N');
    await go(stop('N'));
    expect(kind()).toBe('layers');
  });
});
