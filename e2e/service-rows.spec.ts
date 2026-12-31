/**
 * A route's timetables as rows, on the MBTA demo feed: on the route page, the
 * stop page and in the timetable browser, a row opens the timetable, by mouse
 * or keyboard, and its button the service. In diff mode a changed service is
 * marked.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { expect, test } from '@playwright/test';
import {
  FEEDS,
  fixturePath,
  mbtaDemoManifest,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { go, openFeed } from './editor';

const STATION = mbtaDemoManifest().stations.charlesMgh.stationId;
const SERVICE = 'Spring/SummerWeekday';

test.describe('service rows', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  });

  for (const [name, hash, within] of [
    ['route page', 'route=Red', '#panel-content'],
    ['stop page', `stop=${STATION}`, '#panel-content'],
    ['timetable browser', 'route=Red&modal=timetables', '#timetable-browser'],
  ]) {
    test(`${name}: a row opens the timetable, its button the service`, async ({
      page,
    }) => {
      await go(page, hash);
      const row = page
        .locator(`${within} .service-ref-row[data-route-id="Red"]`)
        .first();
      await expect(row).toContainText(/\d trips?/);
      const grid = page.locator('[role=gridcell]').first();
      await row.getByRole('button').first().focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/modal=timetable&modal_route=Red/);
      await expect(grid).toBeVisible({ timeout: 30_000 });
      await go(page, hash);
      await expect(grid).toHaveCount(0);
      await row.click();
      await expect(page).toHaveURL(/modal=timetable&modal_route=Red/);
      await expect(grid).toBeVisible({ timeout: 30_000 });
      await go(page, hash);
      await expect(grid).toHaveCount(0);
      await row.getByRole('button', { name: 'View Service' }).click();
      await expect(page).toHaveURL(/#service=/);
      await expect(page).not.toHaveURL(/modal=/);
    });
  }

  test('a changed service is marked in diff mode', async ({ page }) => {
    await go(page, `service=${encodeURIComponent(SERVICE)}`);
    const friday = page
      .locator('[data-service-days]')
      .getByRole('button', { name: 'Friday', exact: true });
    await friday.click();
    await expect(friday).toHaveAttribute('aria-pressed', 'false');
    const dots = page
      .locator(
        `.service-ref-row[data-route-id="CR-Providence"][data-service-id="${SERVICE}"]`
      )
      .locator('[data-diff-dot="changed"]');
    await go(page, 'route=CR-Providence&diff=1');
    await expect(dots).toHaveCount(1, { timeout: 30_000 });
    // The route page's row, and the browser's over it.
    await go(page, 'route=CR-Providence&modal=timetables&diff=1');
    await expect(dots).toHaveCount(2);
  });
});
