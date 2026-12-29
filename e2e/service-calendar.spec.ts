/**
 * The service calendar in the modal and on the feed page, on the MBTA demo
 * feed with the clock at 2026-10-07: it opens on today's month, says in
 * words what each day runs, never waits for the holidays, and in diff mode
 * marks the days whose services changed.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  FEEDS,
  fixturePath,
  screenshot,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { go, openFeed } from './editor';

/** `data-day` of a date: days since 1970. */
const day = (date: string) => Date.parse(`${date}T00:00Z`) / 86_400_000;

const modal = (page: Page) => page.locator('.modal-open .modal-box');
const cell = (root: Locator, date: string) =>
  root.locator(`[data-day="${day(date)}"]`);

async function openCalendar(page: Page): Promise<Locator> {
  await go(page, 'modal=calendar');
  await modal(page).locator('[data-cal-grid]').waitFor();
  return modal(page);
}

test.describe('service calendar', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  });

  test('40 service-calendar-month', async ({ page }) => {
    const box = await openCalendar(page);
    await expect(box.getByRole('tab')).toHaveText(['Month', 'Year']);
    await expect(cell(box, '2026-10-07')).toHaveAttribute(
      'aria-current',
      'date'
    );
    // A special day names its weekday and what differs, and the holiday.
    await expect(cell(box, '2026-10-12')).toContainText('Monday');
    await expect(cell(box, '2026-10-12')).toContainText('15 services off,');
    await expect(cell(box, '2026-10-12')).toContainText('Columbus Day');
    await expect(cell(box, '2026-10-12')).not.toContainText('Special');
    await screenshot(page, '40-service-calendar-month');
  });

  test('41 service-calendar-year', async ({ page }) => {
    const box = await openCalendar(page);
    await box.getByRole('tab', { name: 'Year' }).click();
    await expect(box.locator('[data-cal-month]')).toHaveCount(4);
    await cell(box, '2026-10-12').click();
    await expect(box.locator('[data-cal-detail]')).toContainText(
      '15 services run on this day'
    );
    await screenshot(page, '41-service-calendar-year');
  });

  test('a day lists its services, each a link to its page', async ({
    page,
  }) => {
    const box = await openCalendar(page);
    await cell(box, '2026-10-12').click();
    const detail = box.locator('[data-cal-detail]');
    await expect(detail.locator('[data-cal-same-days] a')).toHaveCount(15);
    await expect(detail).toContainText('Rail, 5 services');
    await detail.getByRole('link', { name: 'Spring/SummerWeekday' }).click();
    await expect(modal(page)).toHaveCount(0);
    await expect(page).toHaveURL(/service=Spring/);
  });

  test('the feed page opens it on the month of today', async ({ page }) => {
    const card = page.locator('[data-service-calendar]');
    await card.getByRole('button', { name: 'Next month' }).click();
    await expect(card.locator('[aria-live]')).toHaveText('November 2026');
    await card.getByRole('button', { name: 'Open calendar' }).click();
    await expect(modal(page).locator('[aria-live]')).toHaveText('October 2026');
  });

  test('a type highlights its dates and leads to those off screen', async ({
    page,
  }) => {
    const box = await openCalendar(page);
    await box
      .getByRole('button', { name: /^Monday to Thursday/ })
      .and(page.locator('[data-cal="type"]'))
      .click();
    const bar = box.getByRole('status').filter({ hasText: 'Highlighted' });
    await expect(bar).toContainText('Monday to Thursday');
    await expect(cell(box, '2026-10-13')).toHaveClass(/ring-2/);
    await expect(cell(box, '2026-10-07')).toHaveClass(/opacity-30/);
    await bar.getByRole('button', { name: 'Later dates' }).click();
    await expect(box.locator('[aria-live]')).toHaveText('November 2026');
    await bar.getByRole('button', { name: 'Clear' }).click();
    await expect(bar).toHaveCount(0);
  });

  test('the keyboard reaches every day, and Escape closes the day first', async ({
    page,
  }) => {
    const box = await openCalendar(page);
    await cell(box, '2026-10-07').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(cell(box, '2026-10-15')).toBeFocused();
    await page.keyboard.press('PageDown');
    await expect(cell(box, '2026-11-15')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(box.locator('[data-cal-detail]')).toBeVisible();
    await expect(cell(box, '2026-11-15')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(box.locator('[data-cal-detail]')).toHaveCount(0);
    await expect(cell(box, '2026-11-15')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(modal(page)).toHaveCount(0);
  });

  test('holidays follow the time zone until a region is chosen', async ({
    page,
  }) => {
    const box = await openCalendar(page);
    const holidays = box.locator('[data-cal-holidays]');
    await expect(holidays).toContainText('United States');
    await expect(holidays).toContainText('America/New_York');
    const listed = holidays.getByRole('listitem');
    await expect(listed.filter({ hasText: 'Columbus Day' })).toContainText(
      'Special day:'
    );
    await expect(listed.filter({ hasText: 'Nevada' })).toHaveCount(1);
    await holidays.getByLabel('Country', { exact: true }).selectOption('CA');
    await expect(cell(box, '2026-10-12')).not.toContainText('Columbus Day');
    // Not a holiday in every province.
    await expect(cell(box, '2026-10-12')).toContainText(
      'Thanksgiving (9 states or provinces)'
    );
    await holidays.getByLabel('State or province').selectOption('QC');
    await expect(cell(box, '2026-10-12')).toContainText('Thanksgiving');
    await expect(cell(box, '2026-10-12')).not.toContainText('provinces');
    await expect(holidays).toContainText('chosen for this feed');
    await holidays.getByRole('button', { name: 'Use the time zone' }).click();
    await expect(cell(box, '2026-10-12')).toContainText('Columbus Day');
  });

  test('days whose services changed are marked in diff mode', async ({
    page,
  }) => {
    await go(page, 'service=Spring%2FSummerWeekday');
    for (const weekday of ['friday', 'saturday']) {
      const toggle = page.locator(`.day-toggle[data-day="${weekday}"]`);
      const was = await toggle.getAttribute('aria-pressed');
      await toggle.click();
      await expect(toggle).not.toHaveAttribute('aria-pressed', was ?? '');
    }
    await go(page, 'modal=calendar&diff=1');
    const box = modal(page);
    await expect(box.locator('[data-cal-diff]')).toContainText(
      'the feed as imported',
      { timeout: 30_000 }
    );
    await expect(cell(box, '2026-10-17')).toContainText('1 service now runs');
    await expect(cell(box, '2026-10-16')).toContainText(
      '1 service no longer runs'
    );
    await expect(cell(box, '2026-10-15')).not.toContainText('longer');
    await expect(
      box.locator('[data-cal-changed="Spring/SummerWeekday"]')
    ).toContainText('Changed');
    await box.getByRole('button', { name: 'Next change' }).click();
    await expect(box.locator('[data-cal-change]')).toContainText(
      'Spring/SummerWeekday'
    );
    await box.getByRole('tab', { name: 'Year' }).click();
    await expect(cell(box, '2026-10-17')).toContainText('1 now runs');
    await box
      .getByRole('button', { name: 'Close', exact: true })
      .last()
      .click();
    await expect(
      cell(page.locator('[data-service-calendar]'), '2026-10-17')
    ).toContainText('1 service now runs');
  });
});

test('holidays that fail to load do not block the calendar', async ({
  page,
}, testInfo) => {
  // The chunk of `date-holidays`, named after the package's entry file.
  const chunk = /\/assets\/browser-.*\.js/;
  await page.route(chunk, (route) => route.abort());
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  const box = await openCalendar(page);
  await expect(box.locator('[data-cal-holidays]')).toContainText(
    'could not be loaded'
  );
  await cell(box, '2026-10-12').click();
  await expect(box.locator('[data-cal-detail]')).toContainText(
    '15 services run on this day'
  );
  await page.unroute(chunk);
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(cell(box, '2026-10-12')).toContainText('Columbus Day');
});
