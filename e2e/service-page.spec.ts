/**
 * The service page's calendar, on the MBTA demo feed with the clock at
 * 2026-10-07: selecting a day adds or removes it as one undoable edit that
 * the exception lists show too, holidays are listed before they are excluded,
 * and in diff mode the changed days are marked and can be reverted.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#editing-a-services-days
 */

import { expect, test, type Page } from '@playwright/test';
import {
  FEEDS,
  fixturePath,
  screenshot,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { clearToasts, go, openFeed } from './editor';

/** Monday to Friday, 2026-09-22 to 2026-12-11. */
const WEEKDAY = 'service=Spring%2FSummerWeekday';

/** `data-day` of a date: days since 1970. */
const day = (date: string) => Date.parse(`${date}T00:00Z`) / 86_400_000;

const days = (page: Page) => page.locator('[data-service-days]');
const cell = (page: Page, date: string) =>
  days(page).locator(`[data-day="${day(date)}"]`);
const exceptions = (page: Page) => page.locator('[data-service-exceptions]');
const table = (page: Page, type: 1 | 2) =>
  exceptions(page).locator(`table:has([data-et^="calendar-dates-${type}-"])`);

test.describe('service page', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
    await go(page, WEEKDAY);
  });

  test('selecting a day adds or removes it, as one undo step', async ({
    page,
  }) => {
    const friday = cell(page, '2026-10-09');
    const saturday = cell(page, '2026-10-17');
    await expect(friday).toContainText('Runs');
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
    await friday.click();
    await expect(friday).toContainText('Removed');
    await expect(friday).toHaveAttribute('aria-pressed', 'false');
    await expect(table(page, 2)).toContainText('Fri, Oct 9, 2026');
    await saturday.click();
    await expect(saturday).toContainText('Added');
    await expect(table(page, 1)).toContainText('Sat, Oct 17, 2026');

    await page.locator('#undo-btn').click();
    await expect(saturday).not.toContainText('Added');
    await expect(friday).toContainText('Removed');
    await page.locator('#undo-btn').click();
    await expect(friday).toContainText('Runs');
    await expect(exceptions(page)).not.toContainText('Oct 9, 2026');
  });

  test('selecting a changed day again leaves no row', async ({ page }) => {
    const saturday = cell(page, '2026-10-17');
    await saturday.click();
    await expect(saturday).toContainText('Added');
    await saturday.click();
    await expect(saturday).not.toContainText('Added');
    await expect(exceptions(page)).not.toContainText('Oct 17, 2026');
  });

  test('the keyboard moves over the days, selects, and keeps its place', async ({
    page,
  }) => {
    await cell(page, '2026-10-07').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, '2026-10-15')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cell(page, '2026-10-15')).toContainText('Removed');
    await expect(cell(page, '2026-10-15')).toBeFocused();
    await expect(cell(page, '2026-10-15')).toHaveAttribute(
      'aria-label',
      'Thu, Oct 15, 2026: Does not run, removed date'
    );
    await page.keyboard.press('PageDown');
    await expect(cell(page, '2026-11-15')).toBeFocused();
  });

  test('all months, and a date after the end', async ({ page }) => {
    await days(page).getByRole('button', { name: 'All months' }).click();
    await expect(days(page).locator('[data-cal-month]')).toHaveCount(4);
    await expect(cell(page, '2026-09-22')).toContainText('Starts');
    await expect(cell(page, '2026-12-11')).toContainText('Ends');
    const before = await days(page).locator('[data-service-runs]').innerText();
    await cell(page, '2026-12-20').click();
    await expect(cell(page, '2026-12-20')).toContainText('Added');
    await expect(days(page).locator('[data-service-runs]')).toContainText(
      'before the start date or after the end date'
    );
    expect(before).toContain('Runs Monday to Friday');
  });

  test('services with the same days are listed as links', async ({ page }) => {
    await go(page, 'service=Boat-F1-Weekday-Summer-26');
    const same = page.locator('[data-service-same-days]');
    await same.locator('summary').click();
    await same.getByRole('link', { name: 'Boat-F4-Weekday-Summer-26' }).click();
    await expect(page).toHaveURL(/service=Boat-F4/);
    await expect(
      page.locator('.inline-editable-field, [data-rename]').first()
    ).toBeVisible();
  });

  test('holidays are listed, and excluded in one step', async ({ page }) => {
    await exceptions(page).getByText('Exclude holidays').click();
    const rows = exceptions(page).locator('[data-holiday="pick"]');
    const names = await rows.allInnerTexts();
    expect(names.join()).toContain('Thanksgiving Day');
    const veterans = rows.filter({ hasText: 'Veterans Day' });
    await veterans.click();
    await expect(veterans).toHaveAttribute('aria-pressed', 'false');
    const nevada = rows.filter({ hasText: '(Nevada)' });
    await expect(nevada).toHaveAttribute('aria-pressed', 'false');
    const before = names.length;
    const ticked = await rows
      .and(page.locator('[aria-pressed="true"]'))
      .count();
    const removed = await table(page, 2).locator('tbody tr').count();
    await exceptions(page)
      .getByRole('button', { name: `Exclude ${ticked} holiday` })
      .click();
    await expect(rows).toHaveCount(before - ticked);
    await expect(table(page, 2)).toContainText('Thanksgiving Day');
    await expect(table(page, 2)).not.toContainText('Veterans Day');

    await page.locator('#undo-btn').click();
    await expect(rows).toHaveCount(before);
    await expect(table(page, 2).locator('tbody tr')).toHaveCount(removed);

    await exceptions(page)
      .getByLabel('Country', { exact: true })
      .selectOption('CA');
    await expect(exceptions(page)).toContainText('chosen for this feed');
    await expect(
      rows.filter({ hasText: 'Thanksgiving (9 states or provinces)' })
    ).toHaveAttribute('aria-pressed', 'false');
  });

  test('a selected day is kept when the page is left at once', async ({
    page,
  }) => {
    await cell(page, '2026-10-09').evaluate((button: HTMLElement) => {
      button.click();
      window.location.hash = 'service=Boat-F1-Weekday-Summer-26';
    });
    await expect(page.locator('#undo-btn')).toBeEnabled();
    await go(page, WEEKDAY);
    await expect(cell(page, '2026-10-09')).toContainText('Removed');
  });

  test('on a phone the exception lists fit their width', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator('#mobile-dock').getByText('Browse').click();
    await exceptions(page).getByText('Exclude holidays').click();
    await exceptions(page)
      .getByLabel('Country', { exact: true })
      .selectOption('NA');
    await exceptions(page)
      .getByRole('button', { name: /^Exclude \d+ holiday/ })
      .click();
    await expect(table(page, 2)).toContainText(
      'International Human Rights Day'
    );
    const hidden = await table(page, 2).evaluate(
      ({ parentElement: box }) => box!.scrollWidth - box!.clientWidth
    );
    expect(hidden).toBe(0);
  });

  test('42 service-page-diff', async ({ page }) => {
    await cell(page, '2026-10-17').click();
    await expect(cell(page, '2026-10-17')).toContainText('Added');
    await page.locator('.day-toggle[data-day="friday"]').click();
    await expect(cell(page, '2026-10-16')).not.toContainText('Runs');
    await go(page, `${WEEKDAY}&diff=1`);
    await expect(cell(page, '2026-10-17')).toContainText('Now runs', {
      timeout: 30_000,
    });
    await expect(cell(page, '2026-10-16')).toContainText('No longer runs');
    await expect(cell(page, '2026-10-15')).not.toContainText('longer');
    await days(page).scrollIntoViewIfNeeded();
    await clearToasts(page);
    await screenshot(page, '42-service-page-diff');
  });

  test('an exception and the weekly pattern revert in diff mode', async ({
    page,
  }) => {
    const friday = page.locator('.day-toggle[data-day="friday"]');
    await cell(page, '2026-10-17').click();
    await expect(cell(page, '2026-10-17')).toContainText('Added');
    await friday.click();
    await expect(cell(page, '2026-10-16')).not.toContainText('Runs');
    await go(page, `${WEEKDAY}&diff=1`);
    await expect(cell(page, '2026-10-17')).toContainText('Now runs', {
      timeout: 30_000,
    });
    await table(page, 1).locator('[data-diff-revert]').click();
    await expect(cell(page, '2026-10-17')).not.toContainText('Added');
    await page
      .getByRole('button', { name: 'Revert the weekly pattern' })
      .click();
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
    await expect(cell(page, '2026-10-16')).toContainText('Runs');
    await expect(days(page)).toContainText('The same days as in the reference');
  });
});
