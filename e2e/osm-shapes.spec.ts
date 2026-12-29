/**
 * OSM shapes are a drawing under the open station (docs/adr/0003-osm-shapes.md):
 * while they are off nothing is asked for and nothing is on the map, once on they
 * outlive a reload and a new basemap with their credit, a load that fails leaves
 * the station as it is, and the export is the same with them. The shapes here
 * are invented, at the stops of the demo feed.
 */

import { expect, test, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import {
  FEEDS,
  fixturePath,
  mbtaDemoManifest,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { go, openFeed, settle } from './editor';

const HOST = 'https://stations-data.gtfs.zone';
const STATION = mbtaDemoManifest().stations.charlesMgh.stationId;
const OTHER_STATION = 'place-alfcl';
/** Of the Red Line at Charles/MGH, on `level_index` 1. */
const PLATFORM = { stop_id: '70073', lon: -71.071505, lat: 42.361187 };
const CELL = '-3554_2118';
const DRAWN = [
  ['way/2', '|0|'],
  ['way/1', '|1|'],
];
const FAILED = 'The OSM shapes could not be loaded';

const square = (id: string, size: number, properties: object) => {
  const { lon, lat } = PLATFORM;
  const [west, east, south, north] = [
    lon - size,
    lon + size,
    lat - size,
    lat + size,
  ];
  return {
    id,
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
    },
  };
};
const FILES: Record<string, object> = {
  '/osm-cells/index.json': { regions: { invented: [CELL] } },
  [`/osm-cells/invented/${CELL}.json`]: {
    type: 'FeatureCollection',
    features: [
      square('way/1', 0.0001, {
        railway: 'platform',
        ref: PLATFORM.stop_id,
      }),
      square('way/2', 0.0002, { indoor: 'room', level: '0' }),
    ],
  },
};

/** Serve the invented cells, or fail; gives what was asked for. */
async function serveCells(page: Page, isDown = false): Promise<string[]> {
  const asked: string[] = [];
  await page.route(`${HOST}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    asked.push(pathname);
    await route.fulfill({
      status: isDown ? 503 : 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { schemaVersion: 1, ...FILES[pathname] },
    });
  });
  return asked;
}

/** Id and levels of each shape on the map; null without a layer of them. */
const drawn = (page: Page) =>
  page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map = (window as any).gtfsEditor.mapController['map'];
    const source = map.getSource('osm-shapes');
    // There is no style while another one loads.
    const layers: Array<{ id: string }> = map.getStyle()?.layers ?? [];
    const hasLayer = layers.some(({ id }) => id.startsWith('osm-shapes'));
    if (!source || !hasLayer) {
      return source || hasLayer ? 'left over' : null;
    }
    const { features } = await source.getData();
    return features.map(
      ({ properties }: { properties: Record<string, string> }) => [
        properties.id,
        properties.floors,
      ]
    );
  });

const theSwitch = (page: Page) =>
  page.getByRole('switch', { name: 'OSM shapes' });

const mapCredit = (page: Page) =>
  page.locator('.maplibregl-ctrl-attrib', {
    hasText: '\u00a9 OpenStreetMap contributors',
  });

async function reload(page: Page): Promise<void> {
  const mapReady = page.waitForEvent('console', {
    predicate: (msg) => msg.text() === 'Map update completed',
    timeout: 60_000,
  });
  await page.reload();
  await mapReady;
  await settle(page);
}

/** Every file of the export as text. */
async function exported(page: Page): Promise<Record<string, string>> {
  const base64 = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const zip: Blob = await (window as any).gtfsEditor.feed.exportZip();
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.readAsDataURL(zip);
    });
  });
  return Object.fromEntries(
    Object.entries(unzipSync(Buffer.from(base64, 'base64'))).map(
      ([name, data]) => [name, strFromU8(data)]
    )
  );
}

test('are asked for and drawn only while on, which a reload keeps', async ({
  page,
}, testInfo) => {
  const asked = await serveCells(page);
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await expect(theSwitch(page)).toBeHidden();
  await go(page, `stop=${STATION}`);
  await go(page, `stop=${STATION}&view=layers`);
  await expect(theSwitch(page)).toHaveAttribute('aria-checked', 'false');
  const credit = page.locator('#station-diagram [data-part="credit"]');
  await expect(credit).toBeHidden();
  expect(asked).toEqual([]);
  expect(await drawn(page)).toBeNull();

  await theSwitch(page).click();
  await expect(credit).toBeVisible();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect.poll(() => drawn(page)).toEqual(DRAWN);
  expect(asked.sort()).toEqual(Object.keys(FILES).sort());

  await reload(page);
  await expect.poll(() => drawn(page)).toEqual(DRAWN);

  // A basemap without a credit of its own.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).gtfsEditor.mapController['map'].setStyle(
      { version: 8, sources: {}, layers: [] },
      { diff: false }
    );
  });
  await expect.poll(() => drawn(page)).toEqual(DRAWN);
  await expect(mapCredit(page)).toBeVisible();

  await theSwitch(page).click();
  await expect.poll(() => drawn(page)).toBeNull();
  await expect(mapCredit(page)).toHaveCount(0);
  asked.length = 0;
  await reload(page);
  await expect(theSwitch(page)).toHaveAttribute('aria-checked', 'false');
  expect(asked).toEqual([]);
  expect(await drawn(page)).toBeNull();
});

test('are not in the export, and no edit', async ({ page }, testInfo) => {
  await serveCells(page);
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await go(page, `stop=${STATION}`);
  const before = await exported(page);
  await theSwitch(page).click();
  await expect.poll(() => drawn(page)).toEqual(DRAWN);
  expect(await exported(page)).toEqual(before);
  await expect(page.locator('#undo-btn')).toBeDisabled();
});

test('that do not load leave the station and give one notice', async ({
  page,
}, testInfo) => {
  const asked = await serveCells(page, true);
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await go(page, `stop=${STATION}`);
  await theSwitch(page).click();
  const notice = page.locator('.notification-item', { hasText: FAILED });
  await expect(notice).toHaveCount(1);
  await go(page, `stop=${OTHER_STATION}`);
  await expect.poll(() => asked.length).toBe(2);
  expect(await notice.count()).toBeLessThanOrEqual(1);
  expect(await drawn(page)).toBeNull();
  await expect(theSwitch(page)).toHaveAttribute('aria-checked', 'true');
  const isStationDrawn = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map = (window as any).gtfsEditor.mapController['map'];
    return ['stops-clickarea', 'station-ground-fill'].map(
      (id) => map.queryRenderedFeatures({ layers: [id] }).length > 0
    );
  });
  expect(isStationDrawn).toEqual([true, true]);
});
