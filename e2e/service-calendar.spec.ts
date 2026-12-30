/**
 * The service calendar in its window and on the feed page, on the MBTA demo
 * feed with the clock at 2026-10-07: a year beside the list of services where
 * both fit, else a month over it; it opens on today, says in words what each
 * day runs, lists the services of a selected day, never waits for the
 * holidays, and in diff mode marks what changed.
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

const rows = (root: Locator) => root.locator('[data-service-row]');
const heading = (root: Locator) => root.locator('[data-cal-part="heading"]');

/** Too narrow for a year beside the list. */
const STACKED = { width: 1000, height: 800 };

async function openCalendar(page: Page): Promise<Locator> {
  await go(page, 'modal=calendar');
  await rows(modal(page)).first().waitFor();
  return modal(page);
}

test.describe('service calendar', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  });

  test('40 service-calendar-month', async ({ page }) => {
    await page.setViewportSize(STACKED);
    const box = await openCalendar(page);
    await expect(box.locator('[data-day]')).toHaveCount(31);
    await expect(cell(box, '2026-10-07')).toHaveAttribute(
      'aria-current',
      'date'
    );
    // A special day names its weekday and what differs, and the holiday.
    await expect(cell(box, '2026-10-12')).toContainText('Monday');
    await expect(cell(box, '2026-10-12')).toContainText('15 off,');
    await expect(cell(box, '2026-10-12')).toContainText('Columbus Day');
    await expect(cell(box, '2026-10-12')).toHaveAttribute(
      'title',
      /Compared with Monday to Thursday: 15 services off, /
    );
    await screenshot(page, '40-service-calendar-month');
  });

  test('41 service-calendar-year', async ({ page }) => {
    const box = await openCalendar(page);
    await expect(box.locator('[data-cal-month]')).toHaveCount(4);
    await cell(box, '2026-10-12').click();
    await expect(heading(box)).toContainText(
      'Services on Mon, Oct 12, 2026, 15'
    );
    await expect(heading(box)).toContainText('Public holiday: Columbus Day');
    await expect(heading(box)).toContainText(
      'Compared with Monday to Thursday: 15 services off, '
    );
    await screenshot(page, '41-service-calendar-year');
  });

  test('a day filters the list, and all services come back', async ({
    page,
  }) => {
    const box = await openCalendar(page);
    const all = await heading(box).getByRole('heading').textContent();
    expect(all).toMatch(/^Services, \d+$/);
    await cell(box, '2026-10-12').click();
    await expect(rows(box)).toHaveCount(15);
    await box.getByRole('button', { name: 'Show all services' }).click();
    await expect(heading(box).getByRole('heading')).toHaveText(all!);
    await expect(cell(box, '2026-10-12')).toBeFocused();
    await cell(box, '2026-10-12').click();
    await expect(rows(box)).toHaveCount(15);
    await cell(box, '2026-10-12').click();
    await expect(heading(box).getByRole('heading')).toHaveText(all!);
    await cell(box, '2026-10-12').click();
    await rows(box).getByRole('link', { name: 'Spring/SummerWeekday' }).click();
    await expect(modal(page)).toHaveCount(0);
    await expect(page).toHaveURL(/service=Spring/);
  });

  test('the list has the services with the most trips first', async ({
    page,
  }) => {
    const box = await openCalendar(page);
    const trips = (
      await rows(box).locator('td:last-child').allTextContents()
    ).map((text) => Number(text.replaceAll(',', '')));
    expect(trips.length).toBeGreaterThan(1);
    expect(trips).toEqual([...trips].sort((a, b) => b - a));
  });

  test('the search narrows the list, on a day too', async ({ page }) => {
    const box = await openCalendar(page);
    const search = box.getByRole('searchbox', { name: 'Search services' });
    await search.fill('spring/summerweekday');
    await expect(rows(box)).toHaveCount(1);
    await cell(box, '2026-10-12').click();
    await expect(rows(box)).toHaveCount(1);
    await search.fill('no such service');
    await expect(rows(box)).toHaveCount(0);
    await expect(box).toContainText('contains "no such service"');
  });

  test('a year beside the list where both fit, else a month over it', async ({
    page,
  }) => {
    const box = await openCalendar(page);
    const place = async () => ({
      grid: (await box.locator('[data-cal-grid]').boundingBox())!,
      list: (await heading(box).boundingBox())!,
    });
    await cell(box, '2026-10-12').click();
    const beside = await place();
    expect(beside.list.x).toBeGreaterThan(beside.grid.x + beside.grid.width);

    await page.setViewportSize(STACKED);
    await expect(box.locator('[data-cal-month]')).toHaveCount(0);
    await expect(box.locator('[data-day]')).toHaveCount(31);
    // The day is kept.
    await expect(rows(box)).toHaveCount(15);
    const under = await place();
    expect(under.list.y).toBeGreaterThanOrEqual(
      under.grid.y + under.grid.height
    );
    // Selecting a day brings the list into view under it.
    await cell(box, '2026-10-29').click();
    await expect(heading(box)).toBeInViewport();
    await expect(rows(box).first()).toBeInViewport();

    await page.setViewportSize({ width: 1600, height: 1000 });
    await expect(box.locator('[data-cal-month]')).toHaveCount(4);
  });

  test('the feed page has it too, and opens the window on today', async ({
    page,
  }) => {
    const card = page.locator('[data-service-calendar]');
    await cell(card, '2026-10-12').click();
    await expect(rows(card)).toHaveCount(15);
    await expect(heading(card)).toBeInViewport();
    await card.getByRole('button', { name: 'Show all services' }).click();
    await card.getByRole('button', { name: 'Next month' }).click();
    await expect(card.locator('[aria-live]')).toHaveText('November 2026');
    await page.setViewportSize(STACKED);
    await card.getByRole('button', { name: 'Open calendar' }).click();
    await expect(modal(page).locator('[aria-live]')).toHaveText('October 2026');
  });

  test('the keyboard reaches every day, and Escape clears the day first', async ({
    page,
  }) => {
    await page.setViewportSize(STACKED);
    const box = await openCalendar(page);
    await cell(box, '2026-10-07').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(cell(box, '2026-10-15')).toBeFocused();
    await page.keyboard.press('PageDown');
    await expect(cell(box, '2026-11-15')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(heading(box)).toContainText('Services on Sun, Nov 15, 2026');
    await expect(cell(box, '2026-11-15')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(heading(box)).toContainText(/^Services, /);
    await expect(cell(box, '2026-11-15')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(modal(page)).toHaveCount(0);
  });

  test('what changed is marked on its days and in the list in diff mode', async ({
    page,
  }) => {
    await go(page, 'service=Spring%2FSummerWeekday');
    for (const weekday of ['friday', 'saturday']) {
      const toggle = page
        .locator(
          `[data-service-days] [data-cal="weekday"][data-value="${weekday}"]`
        )
        .first();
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
    await expect(cell(box, '2026-10-17')).toContainText('1 now active');
    await expect(cell(box, '2026-10-16')).toContainText('1 no longer active');
    await expect(cell(box, '2026-10-15')).not.toContainText('longer');
    const row = box.locator('[data-service-row="Spring/SummerWeekday"]');
    await box
      .getByRole('searchbox', { name: 'Search services' })
      .fill('Spring/SummerWeekday');
    await expect(row).toContainText('Changed, ');
    await expect(row.locator('[data-diff-dot="changed"]')).toBeVisible();

    await cell(box, '2026-10-16').click();
    await expect(row).toContainText('No longer active on this day');
    await expect(row.locator('[data-diff-dot="removed"]')).toBeVisible();
    await expect(row.getByRole('link')).toHaveClass(/line-through/);
    await box.getByRole('button', { name: 'Next change' }).click();
    await expect(heading(box)).toContainText('Services on Sat, Oct 17, 2026');
    await expect(row).toContainText('Now active on this day');
    await expect(row.locator('[data-diff-dot="added"]')).toBeVisible();

    await box
      .getByRole('button', { name: 'Close', exact: true })
      .last()
      .click();
    await expect(
      cell(page.locator('[data-service-calendar]'), '2026-10-17')
    ).toContainText('1 service now active');
  });
});

test('holidays that fail to load do not block the calendar', async ({
  page,
}, testInfo) => {
  // The chunk of `date-holidays`, named after the package's entry file.
  await page.route(/\/assets\/browser-.*\.js/, (route) => route.abort());
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  const box = await openCalendar(page);
  await cell(box, '2026-10-12').click();
  await expect(rows(box)).toHaveCount(15);
  await expect(heading(box)).not.toContainText('Public holiday');
});
