/**
 * The Localization modal, on the MBTA demo feed with the clock at 2026-10-07:
 * units and language reload the page with the feed, its edits and the modal
 * still there, and the holiday region is saved with the feed and redraws the
 * calendar behind the modal.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#localization
 */

import { expect, test, type Page } from '@playwright/test';
import {
  FEEDS,
  fixturePath,
  screenshot,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { clearToasts, go, openFeed, settle } from './editor';

const WEEKDAY = 'service=Spring%2FSummerWeekday';

/** `data-day` of a date: days since 1970. */
const day = (date: string) => Date.parse(`${date}T00:00Z`) / 86_400_000;
const cell = (page: Page, date: string) =>
  page.locator(`[data-service-days] [data-day="${day(date)}"]`);

const modal = (page: Page) => page.locator('.modal-open .modal-box');
const close = (page: Page) =>
  modal(page).getByRole('button', { name: 'Close', exact: true }).last();
const country = (page: Page) =>
  modal(page).getByLabel('Country', { exact: true });

async function openLocalization(page: Page): Promise<void> {
  await page.locator('#localization-btn').click();
  await expect(country(page)).toBeVisible();
}

test.describe('localization', () => {
  // A reload opens the feed a second time.
  test.slow();

  test.beforeEach(async ({ page }, testInfo) => {
    await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  });

  test('units take effect, with the edits and the modal kept', async ({
    page,
  }) => {
    await go(page, WEEKDAY);
    await cell(page, '2026-10-17').click();
    await expect(cell(page, '2026-10-17')).toContainText('Added');
    await openLocalization(page);
    const units = modal(page).getByLabel('Units');
    await expect(units).toHaveValue('metric');
    await Promise.all([
      page.waitForEvent('load'),
      units.selectOption('imperial'),
    ]);
    await expect(units).toHaveValue('imperial', { timeout: 60_000 });
    await close(page).click();
    await expect(modal(page)).toHaveCount(0);
    await expect(cell(page, '2026-10-17')).toContainText('Added');
    await expect(page.locator('#undo-btn')).toBeEnabled();
    await go(page, 'shape=010154');
    await expect(page.locator('#panel-content')).toContainText(/\d mi \(/);
  });

  test('the language changes the whole app', async ({ page }) => {
    await openLocalization(page);
    await Promise.all([
      page.waitForEvent('load'),
      modal(page).getByLabel('Language').selectOption('fr'),
    ]);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(modal(page).getByLabel('Langue')).toHaveValue('fr', {
      timeout: 60_000,
    });
  });

  test('the holiday region is saved and redraws the calendar behind', async ({
    page,
  }) => {
    await go(page, WEEKDAY);
    await expect(cell(page, '2026-10-12')).toContainText('Columbus Day');
    await openLocalization(page);
    await expect(modal(page)).toContainText('America/New_York');
    await country(page).focus();
    await country(page).selectOption('CA');
    await expect(country(page)).toBeFocused();
    await expect(cell(page, '2026-10-12')).toContainText('Thanksgiving');
    await modal(page).getByLabel('State or province').selectOption('QC');
    await expect(modal(page)).toContainText('chosen for this feed');

    await page.reload();
    await expect(country(page)).toHaveValue('CA', { timeout: 60_000 });
    await expect(modal(page).getByLabel('State or province')).toHaveValue('QC');
    await modal(page)
      .getByRole('button', { name: 'Use the time zone' })
      .click();
    await expect(country(page)).toHaveValue('US');
    await expect(country(page)).toBeFocused();
    await expect(cell(page, '2026-10-12')).toContainText('Columbus Day');
  });

  test('43 localization', async ({ page }) => {
    await openLocalization(page);
    await country(page).selectOption('CA');
    await expect(modal(page)).toContainText('chosen for this feed');
    await settle(page);
    await clearToasts(page);
    await screenshot(page, '43-localization');
  });
});
