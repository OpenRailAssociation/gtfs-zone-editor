/**
 * The camera follows navigation, not edits: a page drawn again after an edit,
 * an undo or a redo keeps the view the user has, and redrawing the map does
 * not frame the feed the way loading one does.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#map-camera
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorFeed } from '../src/feed/editor-feed';
import { BrowseNavigation } from '../src/modules/browse-navigation';
import { MapController } from '../src/modules/map-controller';
import type { PageState } from '../src/types/page-state';

const page = vi.hoisted(() => ({ state: { type: 'home' } as unknown }));

vi.mock('../src/modules/page-state-manager', () => ({
  getPageStateManager: () => ({
    getPageState: () => page.state,
    pageStateToURL: () => '',
    getBreadcrumbs: () => [{ label: 'Page', pageState: page.state }],
  }),
}));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('page renders', () => {
  function panel(isOpen = true) {
    vi.stubGlobal('document', { activeElement: null, title: '' });
    vi.stubGlobal('HTMLElement', class {});
    const feed = { isOpen };
    const browse = new BrowseNavigation(
      feed as unknown as EditorFeed,
      {} as ConstructorParameters<typeof BrowseNavigation>[1],
      {} as ConstructorParameters<typeof BrowseNavigation>[2]
    );
    const renderPage = vi.fn(
      async (_state: PageState, _moveCamera: boolean) => ''
    );
    Object.assign(browse, {
      container: { querySelector: () => null, innerHTML: '' },
      contentRenderer: { renderPage, addEventListeners: () => {} },
    });
    const render = async (state: PageState) => {
      page.state = state;
      await browse.render();
      return renderPage.mock.lastCall![1];
    };
    return { browse, feed, render };
  }

  const stop = (stop_id: string): PageState => ({ type: 'stop', stop_id });

  it('move the camera on navigation only', async () => {
    const { render } = panel();
    expect(await render(stop('A'))).toBe(true);
    expect(await render(stop('A'))).toBe(false);
    expect(await render(stop('B'))).toBe(true);
    expect(await render(stop('A'))).toBe(true);
  });

  it('keep the camera when the open page is renamed', async () => {
    const { browse, render } = panel();
    await render(stop('A'));
    browse.followRename('stop_id', 'A', 'B');
    expect(await render(stop('B'))).toBe(false);
  });

  it('go to the page a render before the feed opened could not', async () => {
    const { feed, render } = panel(false);
    await render(stop('A'));
    feed.isOpen = true;
    expect(await render(stop('A'))).toBe(true);
  });

  it('count a page left before it was drawn', async () => {
    const { render } = panel();
    await render(stop('A'));
    const left = render(stop('B'));
    expect(await render(stop('A'))).toBe(true);
    await left;
  });
});

describe('map draws', () => {
  function controller() {
    const noop = () => {};
    const map = new MapController();
    const frame = vi.fn();
    Object.assign(map, {
      map: {},
      styleReady: true,
      feed: { isOpen: true, feedGeneration: 1, byKey: () => null },
      layerManager: new Proxy({}, { get: () => noop }),
      routeRenderer: new Proxy({}, { get: () => noop }),
      fitMapToData: frame,
    });
    return { map, frame };
  }

  it('frame the feed when it is loaded, not when it is drawn again', async () => {
    const { map, frame } = controller();
    await map.redrawMap();
    expect(frame).not.toHaveBeenCalled();
    await map.updateMap();
    expect(frame).toHaveBeenCalledTimes(1);
  });

  it('frame once when a load joins a redraw in flight', async () => {
    const { map, frame } = controller();
    await Promise.all([map.redrawMap(), map.updateMap(), map.redrawMap()]);
    expect(frame).toHaveBeenCalledTimes(1);
  });
});
