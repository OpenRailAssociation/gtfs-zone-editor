/**
 * What turns diff mode off and where its state shows: loading another feed
 * turns it off and clears `diff=1` and `labels=1`, while the first feed of a
 * session (a boot, a reload, a deep link) and the same feed opened again keep
 * it. The Changes list shows on the home page only, the page of a boot URL
 * included, which is adopted without a navigation event.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageStateManager as SharedPageStateManager } from 'gtfs-zone-web-common/ui/page-state-manager';
import type { EditorFeed } from '../src/feed/editor-feed';
import type { PageStateManager } from '../src/modules/page-state-manager';
import { DiffChangesList } from '../src/modules/diff-changes-list';
import { DiffController } from '../src/modules/diff-controller';
import type { PageState } from '../src/types/page-state';
import { pageStateCodec } from '../src/utils/page-state-codec';

// Draws its progress bar into the document when imported.
vi.mock('../src/feed/feed-loader', () => ({ buildReference: vi.fn() }));

/** Enough of an element for the banner and the list to draw into. */
class FakeElement {
  id = '';
  innerHTML = '';
  textContent = '';
  private classes = new Set<string>();
  dataset: Record<string, string> = {};
  classList = {
    toggle: (name: string, on: boolean) =>
      on ? this.classes.add(name) : this.classes.delete(name),
    contains: (name: string) => this.classes.has(name),
  };
  set className(value: string) {
    this.classes = new Set(value.split(' '));
  }
  append(): void {}
  replaceChildren(): void {}
  addEventListener(): void {}
  querySelector(): null {
    return null;
  }
}

let made: FakeElement[];

function setup(hash: string) {
  const location = { hash, pathname: '/', search: '' };
  const history = {
    state: null,
    replaceState: (_state: unknown, _title: string, url: string) => {
      location.hash = url.startsWith('#') ? url : '';
    },
  };
  vi.stubGlobal('window', { location, history, addEventListener: () => {} });

  const replaced: (() => void)[] = [];
  const feed = {
    feedId: null as string | null,
    feedGeneration: 0,
    isOpen: false,
    persistence: 'opfs',
    referenceLabel: null,
    onEdit: () => {},
    onFeedReplaced: (fn: () => void) => replaced.push(fn),
    openReference: () => Promise.resolve(),
    closeReference: () => Promise.resolve(),
    diffSummary: () => Promise.resolve({}),
  };
  const pages = new SharedPageStateManager<PageState>({
    codec: pageStateCodec,
  });
  const manager = pages as unknown as PageStateManager;
  const controller = new DiffController(
    feed as unknown as EditorFeed,
    manager,
    () => Promise.resolve(null)
  );
  controller.initialize();
  const list = new DiffChangesList(
    feed as unknown as EditorFeed,
    controller,
    manager
  );
  list.initialize();
  return {
    location,
    pages,
    controller,
    list,
    listShown: () =>
      !made
        .find((el) => el.id === 'diff-changes')!
        .classList.contains('hidden'),
    load: async (id: string) => {
      // A feed opens long after the controller found none open.
      await new Promise((resolve) => setTimeout(resolve));
      feed.feedId = id;
      feed.feedGeneration++;
      feed.isOpen = true;
      replaced.forEach((fn) => fn());
      await vi.waitFor(() =>
        expect(controller.view.status).not.toBe('loading')
      );
    },
  };
}

beforeEach(() => {
  made = [];
  vi.stubGlobal('document', {
    getElementById: () => null,
    createElement: () => {
      const el = new FakeElement();
      made.push(el);
      return el;
    },
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('diff mode across feeds', () => {
  it('stays on for the first feed and for the same feed again', async () => {
    const app = setup('#route=R1&diff=1&labels=1');
    await app.load('a');
    expect(app.controller.view.status).toBe('on');
    await app.load('a');
    expect(app.controller.view.status).toBe('on');
    expect(app.controller.labels).toBe(true);
  });

  it('turns off for another feed, and leaves the hash', async () => {
    const app = setup('#route=R1&diff=1&labels=1');
    await app.load('a');
    await app.load('b');
    expect(app.controller.view.status).toBe('off');
    expect(app.controller.labels).toBe(false);
    expect(app.location.hash).toBe('#route=R1');
    expect(app.pages.getFeedParams()).toEqual({});
  });
});

describe('map labels in the hash', () => {
  it('follow the toggle and go with diff mode', async () => {
    const app = setup('#diff=1');
    await app.load('a');
    expect(app.controller.labels).toBe(false);
    app.controller.setLabels(true);
    expect(app.location.hash).toBe('#diff=1&labels=1');
    await app.controller.setEnabled(false);
    expect(app.location.hash).toBe('');
    expect(app.controller.labels).toBe(false);
  });
});

describe('the Changes list at boot', () => {
  it('is hidden on a page opened by URL', async () => {
    const app = setup('#zone=Z1&diff=1');
    await app.load('a');
    expect(app.listShown()).toBe(false);
    app.pages.adoptState({ type: 'zone', location_id: 'Z1' });
    app.list.syncPage();
    expect(app.listShown()).toBe(false);
  });

  it('shows when the page of the URL is gone and boot goes home', async () => {
    const app = setup('#zone=Z1&diff=1');
    await app.load('a');
    app.pages.adoptState({ type: 'home' });
    app.list.syncPage();
    expect(app.listShown()).toBe(true);
  });
});
