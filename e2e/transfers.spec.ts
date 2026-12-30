/**
 * The transfers modal opened on one connection, on the MBTA demo feed: it
 * lists only the rows between the two stops, both ways, each naming its
 * platform; a row edited to join another stop stays until the modal closes;
 * and the full list is one button away.
 */

import { expect, test, type Page } from '@playwright/test';
import { FEEDS, fixturePath } from 'gtfs-zone-web-common/testing/helpers.js';
import { openFeed } from './editor';

/** The two Blue Line platforms of Airport, which share its name. */
const BOWDOIN = '70047';
const WONDERLAND = '70048';

const table = (page: Page) =>
  page.locator('[data-et-table="transfers-connection"]');
const rows = (page: Page) => table(page).locator('tr[data-et-row]');
const from = (page: Page, row: number) =>
  rows(page).nth(row).locator('[data-field="from_stop_id"]');
const to = (page: Page, row: number) =>
  rows(page).nth(row).locator('[data-field="to_stop_id"]');

async function openConnection(page: Page): Promise<void> {
  await page.evaluate(
    async ([from_stop_id, to_stop_id]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const w = globalThis as any;
      w[Symbol.for('gtfs-zone-web-common.moduleState')]
        .get('ui/modal-router')
        .instance.setPendingTransient({
          connection: { from_stop_id, to_stop_id },
        });
      await w.gtfsEditor.pageStateManager.navigateTo({
        type: 'home',
        modal: { type: 'transfers' },
      });
    },
    [BOWDOIN, WONDERLAND]
  );
  await expect(rows(page)).toHaveCount(2);
}

test.describe('transfers of one connection', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
    await openConnection(page);
  });

  test('names the platforms and leads to the full list', async ({ page }) => {
    await expect(from(page, 0)).toContainText('Airport - Blue Line - Bowdoin');
    await expect(from(page, 1)).toContainText(
      'Airport - Blue Line - Wonderland'
    );
    await expect(page.locator('#transfers-search')).toHaveCount(0);

    await page.getByRole('button', { name: 'Show all transfers' }).click();
    await expect(page.locator('#transfers-search')).toBeVisible();
    const open = page.locator('#transfers-groups details[open]');
    await expect(open).toHaveCount(1);
    await expect(open.locator('summary')).toContainText('Airport');
    await expect(open.locator('tr[data-et-row]').first()).toBeVisible();
  });

  test('keeps a row edited to join another stop, and can end up empty', async ({
    page,
  }) => {
    await to(page, 0).click();
    await page.locator('#option-picker-search').fill('70001 Forest Hills');
    await page.locator('#option-picker-results').getByText('70001').click();
    await expect(to(page, 0)).toContainText('70001 · ');
    await expect(rows(page)).toHaveCount(2);

    for (const left of [1, 0]) {
      await rows(page).first().locator('.editable-table-delete').click();
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(rows(page)).toHaveCount(left);
    }
    await expect(table(page)).toContainText('No transfers between these stops');
    await expect(
      page.getByRole('button', { name: 'Show all transfers' })
    ).toBeVisible();
  });
});
