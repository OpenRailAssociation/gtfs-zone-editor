/**
 * A redraw of the open page (an earlier edit's, or the diff refresh's) that
 * lands while a field is being typed in waits for the field to close, on the
 * MBTA demo feed: the half-typed value is not saved, and the page is redrawn
 * after a commit as well as after a cancel.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#redraws-and-the-open-field
 */

import { expect, test, type Page } from '@playwright/test';
import {
  FEEDS,
  fixturePath,
  mbtaDemoManifest,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { go, openFeed } from './editor';

const STOP = mbtaDemoManifest().stations.charlesMgh.stationId;

const field = (page: Page, name: string) =>
  page.locator(`.inline-editable-field[data-field="${name}"]`).first();
const redraw = (page: Page) =>
  page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).gtfsEditor.browseNavigation.refresh()
  );
const stopName = (page: Page) =>
  page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (id) => (window as any).gtfsEditor.feed.byKey('stops', id).stop_name,
    STOP
  );

test('a redraw waits for the open field', async ({ page }, testInfo) => {
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await go(page, `stop=${STOP}`);
  const before = await stopName(page);
  const mark = () =>
    page.evaluate(() => {
      document.querySelector<HTMLElement>('.browse-navigation')!.dataset.stale =
        '1';
    });
  const stale = page.locator('.browse-navigation[data-stale]');

  await mark();
  await field(page, 'stop_name').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Half ');
  await redraw(page);
  await expect(stale).toHaveCount(1);
  expect(await stopName(page)).toBe(before);
  await page.keyboard.type('typed');
  await page.keyboard.press('Enter');
  await expect.poll(() => stopName(page)).toBe('Half typed');
  await expect(stale).toHaveCount(0);

  await mark();
  await field(page, 'stop_name').click();
  await page.keyboard.type('Dropped');
  await redraw(page);
  await expect(stale).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(stale).toHaveCount(0);
  await expect(field(page, 'stop_name')).toHaveText(/Half typed/);
  expect(await stopName(page)).toBe('Half typed');
});
