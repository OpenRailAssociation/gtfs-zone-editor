/**
 * The service page's calendar, on the MBTA demo feed with the clock at
 * 2026-10-07: selecting a day adds or removes it as one undoable edit, a
 * weekday over the days changes the weekly pattern, the start and end date are
 * picked in the calendar, it shows a year where one fits, and in diff mode the
 * changed days are marked and can be reverted.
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
/** The switch of a weekday, over the first month drawn. */
const weekday = (page: Page, name: string) =>
  days(page).getByRole('button', { name, exact: true }).first();
const bound = (page: Page, name: 'Starts' | 'Ends') =>
  days(page).getByRole('button', { name: new RegExp(`^${name}`) });
/** Room for a year of months, or for one. */
const widen = (page: Page) =>
  page
    .locator('.app-container')
    .evaluate((app: HTMLElement) =>
      app.style.setProperty('--panel-width', '1100px')
    );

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
    await expect(friday).not.toContainText('Runs');
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
    await friday.click();
    await expect(friday).toContainText('Removed');
    await expect(friday).toHaveAttribute('aria-pressed', 'false');
    await saturday.click();
    await expect(saturday).toContainText('Added');

    await page.locator('#undo-btn').click();
    await expect(saturday).not.toContainText('Added');
    await expect(friday).toContainText('Removed');
    await page.locator('#undo-btn').click();
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
  });

  test('selecting a changed day again leaves no row', async ({ page }) => {
    const saturday = cell(page, '2026-10-17');
    await saturday.click();
    await expect(saturday).toContainText('Added');
    await saturday.click();
    await expect(saturday).not.toContainText('Added');
    await expect(saturday).toHaveAttribute(
      'aria-label',
      'Sat, Oct 17, 2026: Does not run'
    );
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

  test('a year where it fits, else a month', async ({ page }) => {
    await expect(days(page).locator('[data-cal-month]')).toHaveCount(0);
    await widen(page);
    await expect(days(page).locator('[data-cal-month]')).toHaveCount(12);
    await expect(cell(page, '2026-09-22')).toContainText('Starts');
    await expect(cell(page, '2026-12-11')).toContainText('Ends');
    await cell(page, '2026-12-20').click();
    await expect(cell(page, '2026-12-20')).toContainText('Added');
    await expect(days(page).locator('[data-service-runs]')).toContainText(
      'before the start date or after the end date'
    );
    await days(page).getByRole('button', { name: '2027' }).click();
    await expect(cell(page, '2027-02-01')).toBeVisible();
  });

  test('a weekday over the days changes the pattern', async ({ page }) => {
    await expect(weekday(page, 'Friday')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await weekday(page, 'Friday').click();
    await expect(cell(page, '2026-10-16')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    await expect(weekday(page, 'Friday')).toBeFocused();
    await page.locator('#undo-btn').click();
    await expect(cell(page, '2026-10-16')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('the start and end are picked in the calendar', async ({ page }) => {
    await expect(bound(page, 'Starts')).toContainText('Tue, Sep 22, 2026');
    await bound(page, 'Ends').click();
    await expect(days(page).getByRole('status')).toContainText('ends');
    await days(page).getByRole('button', { name: 'Next month' }).click();
    await cell(page, '2027-01-29').click();
    await expect(bound(page, 'Ends')).toContainText('Fri, Jan 29, 2027');
    await expect(cell(page, '2027-01-28')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(days(page).getByRole('status')).toHaveCount(0);

    // From its mark; a day past the end is refused, and Escape stops it.
    await cell(page, '2027-01-29').getByText('Ends').click();
    await bound(page, 'Starts').click();
    await days(page).getByLabel('Year').selectOption('2027');
    await cell(page, '2027-09-30').click();
    await expect(
      page.getByText('cannot start after its end, Fri, Jan 29, 2027')
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bound(page, 'Starts')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    await expect(bound(page, 'Starts')).toContainText('Tue, Sep 22, 2026');
  });

  test('a timetable row opens the timetable, its button the route', async ({
    page,
  }) => {
    const row = page.locator('.route-ref-row').first();
    const route = await row.getAttribute('data-route-id');
    await row.getByRole('button', { name: 'View Route' }).click();
    await expect(page).toHaveURL(new RegExp(`#route=${route}(&|$)`));
    await go(page, WEEKDAY);
    await row.click();
    await expect(page).toHaveURL(/modal=timetable/);
  });

  test('holidays are named on their days', async ({ page }) => {
    await expect(cell(page, '2026-10-12')).toContainText('Columbus Day');
    await expect(cell(page, '2026-10-12')).toHaveAttribute(
      'title',
      /Columbus Day/
    );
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

  test('on a phone the calendar fits its width', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator('#mobile-dock').getByText('Browse').click();
    await expect(cell(page, '2026-10-09')).toBeVisible();
    const hidden = await days(page).evaluate(
      (root) => root.scrollWidth - root.clientWidth
    );
    expect(hidden).toBe(0);
  });

  test('42 service-page-diff', async ({ page }) => {
    await cell(page, '2026-10-17').click();
    await expect(cell(page, '2026-10-17')).toContainText('Added');
    await weekday(page, 'Friday').click();
    await expect(cell(page, '2026-10-16')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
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
    const friday = weekday(page, 'Friday');
    await cell(page, '2026-10-17').click();
    await expect(cell(page, '2026-10-17')).toContainText('Added');
    await friday.click();
    await expect(friday).toHaveAttribute('aria-pressed', 'false');
    await go(page, `${WEEKDAY}&diff=1`);
    await expect(cell(page, '2026-10-17')).toContainText('Now runs', {
      timeout: 30_000,
    });
    await days(page)
      .locator('[data-service-changed-dates] li')
      .filter({ hasText: 'Sat, Oct 17, 2026' })
      .locator('[data-diff-revert]')
      .click();
    await expect(cell(page, '2026-10-17')).not.toContainText('Added');
    await page
      .getByRole('button', { name: 'Revert the weekly pattern' })
      .click();
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
    await expect(cell(page, '2026-10-16')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(days(page)).toContainText('The same days as in the reference');
  });
});
