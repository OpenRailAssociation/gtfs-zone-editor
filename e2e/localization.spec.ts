/**
 * The language menu and the Localization modal, on the MBTA demo feed with the
 * clock at 2026-10-07: language and units reload the page with the feed and its
 * edits still there, or ask first when the session has no storage, and the
 * holiday region is saved with the feed and redraws the calendar behind.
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

async function pickLanguage(page: Page, name: string): Promise<void> {
  await page.locator('#locale-toggle').click();
  await page.getByRole('button', { name, exact: true }).click();
}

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
    await expect(cell(page, '2026-10-17')).toContainText('Service added');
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
    await expect(cell(page, '2026-10-17')).toContainText('Service added');
    await expect(page.locator('#undo-btn')).toBeEnabled();
    await go(page, 'shape=010154');
    await expect(page.locator('#panel-content')).toContainText(/\d mi \(/);
  });

  test('the language changes the whole app, with the edits kept', async ({
    page,
  }) => {
    await go(page, WEEKDAY);
    await cell(page, '2026-10-17').click();
    await Promise.all([
      page.waitForEvent('load'),
      pickLanguage(page, 'Français'),
    ]);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.locator('#locale-toggle')).toContainText('FR');
    await expect(page.locator('#undo-btn')).toBeEnabled({ timeout: 60_000 });
    await expect(cell(page, '2026-10-17')).toBeVisible();
  });

  test('changing the language on the home page keeps the feed open', async ({
    page,
  }) => {
    await Promise.all([
      page.waitForEvent('load'),
      pickLanguage(page, 'Deutsch'),
    ]);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('#export-btn')).toBeEnabled({ timeout: 60_000 });
    await expect(modal(page)).toHaveCount(0);
  });

  test('without storage the language menu asks before losing edits', async ({
    page,
  }) => {
    await go(page, WEEKDAY);
    await cell(page, '2026-10-17').click();
    await expect(page.locator('#undo-btn')).toBeEnabled();
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).gtfsEditor.feed.feedPersistence = 'session';
    });
    await pickLanguage(page, 'Deutsch');
    await expect(modal(page)).toContainText('Reload and lose your edits?');
    await modal(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(modal(page)).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#undo-btn')).toBeEnabled();
    expect(await page.evaluate(() => localStorage.getItem('locale'))).not.toBe(
      'de'
    );

    await pickLanguage(page, 'Deutsch');
    await Promise.all([
      page.waitForEvent('load'),
      modal(page).getByRole('button', { name: 'Reload' }).click(),
    ]);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  });

  test('the holiday region is saved and redraws the calendar behind', async ({
    page,
  }) => {
    await go(page, WEEKDAY);
    await expect(cell(page, '2026-10-12')).toContainText('Columbus Day');
    await openLocalization(page);
    await expect(modal(page)).toContainText('America/New_York');
    await expect(country(page).locator('option:checked')).toHaveText(
      'Automatic (United States)'
    );
    await country(page).focus();
    await country(page).selectOption('CA');
    await expect(country(page)).toBeFocused();
    await expect(cell(page, '2026-10-12')).toContainText('Thanksgiving');
    await modal(page).getByLabel('State or province').selectOption('QC');
    await expect(modal(page)).toContainText('chosen for this feed');

    await page.reload();
    await expect(country(page)).toHaveValue('CA', { timeout: 60_000 });
    await expect(modal(page).getByLabel('State or province')).toHaveValue('QC');
    await country(page).focus();
    await country(page).selectOption('Automatic (United States)');
    await expect(country(page)).toHaveValue('');
    await expect(country(page)).toBeFocused();
    await expect(cell(page, '2026-10-12')).toContainText('Columbus Day');

    await page.reload();
    await expect(country(page)).toHaveValue('', { timeout: 60_000 });
  });

  test('letters typed in the country select search on after a change', async ({
    page,
  }) => {
    await openLocalization(page);
    await country(page).focus();
    const select = await country(page).elementHandle();
    await page.keyboard.press('d');
    await expect(modal(page)).toContainText('Denmark, chosen for this feed');
    // The browser keeps the letters with the element.
    expect(await select?.evaluate((e) => e === document.activeElement)).toBe(
      true
    );
    await expect(country(page)).toHaveValue('DK');
  });

  test('undo and redo run right after a country is picked', async ({
    page,
  }) => {
    await go(page, WEEKDAY);
    await cell(page, '2026-10-17').click();
    await expect(cell(page, '2026-10-17')).toContainText('Service added');
    await openLocalization(page);
    await country(page).focus();
    await country(page).selectOption('CA');
    await expect(country(page)).toBeFocused();
    await page.keyboard.press('Control+z');
    await expect(cell(page, '2026-10-17')).not.toContainText('Service added');
    await page.keyboard.press('Control+Shift+z');
    await expect(cell(page, '2026-10-17')).toContainText('Service added');
    await expect(country(page)).toBeFocused();
    await expect(country(page)).toHaveValue('CA');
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
