/**
 * The map draws the feed that is open on the style that is loaded, however
 * late that style is and whatever feed or theme came first
 * (docs/architecture.md, "Map style"). The basemap is served by URL here, as in
 * production, and each style answers when the test lets it.
 */

import { readFileSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  FEEDS,
  fixturePath,
  loadFeedFile,
  preparePage,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { BASEMAP_OVERRIDE_GLOBAL } from 'gtfs-zone-web-common/testing/basemap-fixture.js';
import { HELP_PAGES } from './editor';

type Theme = 'light' | 'dark';

const STYLE_FILES: Record<string, Theme> = {
  positron: 'light',
  dark: 'dark',
};

/** Styles that answer only once released. */
class HeldStyles {
  private open = new Map<Theme, { promise: Promise<void>; go: () => void }>();

  constructor() {
    for (const theme of ['light', 'dark'] as const) {
      let go!: () => void;
      const promise = new Promise<void>((resolve) => (go = resolve));
      this.open.set(theme, { promise, go });
    }
  }

  released(theme: Theme): Promise<void> {
    return this.open.get(theme)!.promise;
  }

  release(theme: Theme): void {
    this.open.get(theme)!.go();
  }
}

/** Open the app in the light theme with both styles held. */
async function openHeld(
  page: Page,
  testInfo: TestInfo
): Promise<{ styles: HeldStyles; styleErrors: string[] }> {
  const styles = new HeldStyles();
  const styleErrors: string[] = [];
  const keep = (text: string) => {
    if (/style is not done loading/i.test(text)) {
      styleErrors.push(text);
    }
  };
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      keep(msg.text());
    }
  });
  page.on('pageerror', (err) => keep(String(err)));

  await preparePage(page, testInfo, { helpPages: HELP_PAGES });
  await page.addInitScript((key) => {
    delete (globalThis as unknown as Record<string, unknown>)[key];
    localStorage.setItem('theme', 'light');
  }, BASEMAP_OVERRIDE_GLOBAL);
  await page.route('https://tiles.openfreemap.org/styles/*', async (route) => {
    const theme = STYLE_FILES[route.request().url().split('/').pop()!];
    await styles.released(theme);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: readFileSync(fixturePath(`basemap/style-${theme}.json`), 'utf-8'),
    });
  });
  await page.goto('/');
  return { styles, styleErrors };
}

/** What of the open feed is on the map, and on which basemap. */
function drawn(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { feed, mapController } = (window as any).gtfsEditor;
    const map = mapController['map'];
    const isOpen = (
      source: string,
      layer: string,
      table: string,
      key: string
    ): string => {
      if (!map.getLayer(layer)) {
        return 'no layer';
      }
      const ids: string[] = map
        .querySourceFeatures(source, { sourceLayer: source })
        .map((f: { properties: Record<string, string> }) => f.properties[key]);
      if (ids.length === 0) {
        return 'nothing drawn';
      }
      return ids.every((id) => feed.byKey(table, id))
        ? 'open feed'
        : 'other feed';
    };
    return {
      background: map.getLayer('background')
        ? map.getPaintProperty('background', 'background-color')
        : null,
      routes: isOpen('routes', 'routes-background', 'routes', 'route_id'),
      stops: isOpen('stops', 'stops-clickarea', 'stops', 'stop_id'),
    };
  });
}

const backgroundOf = (theme: Theme): string =>
  JSON.parse(
    readFileSync(fixturePath(`basemap/style-${theme}.json`), 'utf-8')
  ).layers[0].paint['background-color'];

async function expectDrawn(page: Page, theme: Theme): Promise<void> {
  await expect
    .poll(() => drawn(page), { timeout: 60_000 })
    .toEqual({
      background: backgroundOf(theme),
      routes: 'open feed',
      stops: 'open feed',
    });
}

const feedIsIn = (page: Page, route_id: string) =>
  page.waitForFunction((id) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { feed } = (window as any).gtfsEditor;
    return feed.isOpen && !!feed.byKey('routes', id);
  }, route_id);

async function loadSynthetic(page: Page): Promise<void> {
  const bytes = readFileSync(fixturePath(FEEDS.synthetic)).toString('base64');
  await page.evaluate(async (data) => {
    const file = new File(
      [Uint8Array.from(atob(data), (c) => c.charCodeAt(0))],
      'synthetic.zip'
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (window as any).gtfsEditor.uiController.loadGTFSFile(file);
  }, bytes);
}

const setTheme = (page: Page, theme: Theme) =>
  page.evaluate((value) => {
    document.documentElement.setAttribute('data-theme', value);
  }, theme);

test('a feed that loads before the style is drawn once it is in', async ({
  page,
}, testInfo) => {
  const { styles, styleErrors } = await openHeld(page, testInfo);
  await loadFeedFile(page, fixturePath(FEEDS.synthetic));
  await feedIsIn(page, '10');
  await expect(page.locator('#export-btn')).toBeEnabled();
  await page.evaluate(() => {
    window.location.hash = 'route=10';
  });

  styles.release('light');
  await expectDrawn(page, 'light');
  expect(styleErrors).toEqual([]);
});

test('of two feeds that load before the style the last is drawn', async ({
  page,
}, testInfo) => {
  const { styles, styleErrors } = await openHeld(page, testInfo);
  await loadFeedFile(page, fixturePath(FEEDS.mbtaDemo));
  await feedIsIn(page, 'Red');
  await loadSynthetic(page);
  await feedIsIn(page, '10');

  styles.release('light');
  await expectDrawn(page, 'light');
  expect(styleErrors).toEqual([]);
});

test('a style replaced while the feed waits for it does not lose the feed', async ({
  page,
}, testInfo) => {
  const { styles, styleErrors } = await openHeld(page, testInfo);
  await loadFeedFile(page, fixturePath(FEEDS.synthetic));
  await feedIsIn(page, '10');
  await setTheme(page, 'dark');

  const dark = page.waitForResponse(/\/styles\/dark$/);
  styles.release('dark');
  await dark;
  styles.release('light');
  await expectDrawn(page, 'dark');
  expect(styleErrors).toEqual([]);
});

test('a theme switch draws the feed on the new basemap', async ({
  page,
}, testInfo) => {
  const { styles, styleErrors } = await openHeld(page, testInfo);
  styles.release('light');
  await loadFeedFile(page, fixturePath(FEEDS.synthetic));
  await feedIsIn(page, '10');
  await expectDrawn(page, 'light');

  await setTheme(page, 'dark');
  // The old style goes on changing until the new one is in.
  await page.evaluate(() => {
    window.location.hash = 'route=10';
  });
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { mapController } = (window as any).gtfsEditor;
    return mapController.getDebugInfo().focusedObject.id === '10';
  });
  await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).gtfsEditor.mapController.whenIdle()
  );

  styles.release('dark');
  await expectDrawn(page, 'dark');
  expect(styleErrors).toEqual([]);
});
