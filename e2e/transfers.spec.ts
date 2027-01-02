/**
 * The Transfers modal opened from a transfer line of the open stop, on the MBTA
 * demo feed: the whole list, scrolled to the rows between the two stops, which
 * are marked. Closing leaves the stop page as it was, an edit keeps the rows
 * marked, and an id in a row opens its object rather than the row's editor.
 */

import { expect, test, type Page } from '@playwright/test';
import { FEEDS, fixturePath } from 'gtfs-zone-web-common/testing/helpers.js';
import { go, openFeed, projectToPage } from './editor';

/** A Blue Line platform of Airport. */
const BOWDOIN = '70047';

/** A bus berth of Airport, far enough away for a line to be drawn to it. */
const BERTH = '7096';

const marked = (page: Page) =>
  page.locator('#transfers-groups tr[data-et-row].bg-primary\\/10');
const cell = (page: Page, row: number, field: string) =>
  marked(page).nth(row).locator(`[data-field="${field}"]`);

/** Click the middle of the line between the two stops, on the map. */
async function clickTransfer(page: Page): Promise<void> {
  await go(page, `stop=${BOWDOIN}`);
  const middle = await page.evaluate(
    (ids) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { feed } = (window as any).gtfsEditor;
      const [a, b] = ids.map((id) => feed.byKey('stops', id));
      return [
        (Number(a.stop_lon) + Number(b.stop_lon)) / 2,
        (Number(a.stop_lat) + Number(b.stop_lat)) / 2,
      ] as [number, number];
    },
    [BOWDOIN, BERTH]
  );
  // The lines come after the page and the map have settled.
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { map } = (window as any).gtfsEditor.mapController;
    const layers = ['transfer-edges-clickarea'];
    return (
      map.getLayer(layers[0]) && map.queryRenderedFeatures({ layers }).length
    );
  });
  const { x, y } = await projectToPage(page, middle);
  await page.mouse.click(x, y);
  await expect(marked(page)).toHaveCount(2);
}

test.beforeEach(async ({ page }, testInfo) => {
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await clickTransfer(page);
});

test('a transfer line opens the full list at its rows', async ({ page }) => {
  await expect(page.locator('#transfers-search')).toBeVisible();
  await expect(page.locator('#transfers-groups details[open]')).toHaveCount(1);
  await expect(marked(page).first()).toBeInViewport();
  for (const [row, from, to] of [
    [0, BOWDOIN, BERTH],
    [1, BERTH, BOWDOIN],
  ] as const) {
    const ends = [
      await cell(page, row, 'from_stop_id').getAttribute('data-value'),
      await cell(page, row, 'to_stop_id').getAttribute('data-value'),
    ];
    expect([
      [from, to],
      [to, from],
    ]).toContainEqual(ends);
  }
  await expect(cell(page, 0, 'from_stop_id')).toContainText('Airport');

  await page.keyboard.press('Escape');
  await expect(page.locator('#transfers-groups')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.location.hash))
    .toBe(`#stop=${BOWDOIN}`);
});

test('the rows stay marked after an edit', async ({ page }) => {
  await cell(page, 0, 'min_transfer_time').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('123');
  await page.keyboard.press('Enter');
  await expect(marked(page).first()).toContainText('123');
  await expect(marked(page)).toHaveCount(2);
});

test('an id opens its object, and the rest of the cell its editor', async ({
  page,
}) => {
  const berth = marked(page).getByRole('link', { name: BERTH, exact: true });
  await berth.first().click();
  await expect(page.locator('#transfers-groups')).toHaveCount(0);
  await expect(page.locator('#option-picker-search')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.location.hash))
    .toBe(`#stop=${BERTH}`);

  await clickTransfer(page);
  await cell(page, 0, 'from_stop_id').getByText('Airport').first().click();
  await expect(page.locator('#option-picker-search')).toBeVisible();
});
