/**
 * The service page's calendar, on the MBTA demo feed with the clock at
 * 2026-10-07: selecting a day adds or removes it as one undoable edit, a
 * weekday over the days changes the weekly pattern, the start and end date are
 * picked in the calendar, it shows one month at every width, and in diff mode
 * the changed days are marked and can be reverted. A service active past the
 * feed's dates is marked there, and its fix in Check trims it. So is an added
 * date outside the service's own dates, with a fix to extend them and one to delete it.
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
/** The switch of a weekday, over the days. */
const weekday = (page: Page, name: string) =>
  days(page).getByRole('button', { name, exact: true });
const bound = (page: Page, name: 'Start' | 'End') =>
  days(page).getByRole('button', { name: new RegExp(`^Change ${name} Date`) });
const setPanelWidth = (page: Page, px: number) =>
  page
    .locator('.app-container')
    .evaluate(
      (app: HTMLElement, px) =>
        app.style.setProperty('--panel-width', `${px}px`),
      px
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
    await expect(friday).not.toContainText('Active');
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
    await friday.click();
    await expect(friday).toContainText('Service removed');
    await expect(friday).toHaveAttribute('aria-pressed', 'false');
    await saturday.click();
    await expect(saturday).toContainText('Service added');

    await page.locator('#undo-btn').click();
    await expect(saturday).not.toContainText('Service added');
    await expect(friday).toContainText('Service removed');
    await page.locator('#undo-btn').click();
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
  });

  test('selecting a changed day again leaves no row', async ({ page }) => {
    const saturday = cell(page, '2026-10-17');
    await saturday.click();
    await expect(saturday).toContainText('Service added');
    await saturday.click();
    await expect(saturday).not.toContainText('Service added');
    await expect(saturday).toHaveAttribute(
      'aria-label',
      'Sat, Oct 17, 2026: Inactive'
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
    await expect(cell(page, '2026-10-15')).toContainText('Service removed');
    await expect(cell(page, '2026-10-15')).toBeFocused();
    await expect(cell(page, '2026-10-15')).toHaveAttribute(
      'aria-label',
      'Thu, Oct 15, 2026: Inactive, service removed'
    );
    await page.keyboard.press('PageDown');
    await expect(cell(page, '2026-11-15')).toBeFocused();
  });

  test('one month at every width, and the arrows reach every month', async ({
    page,
  }) => {
    await expect(days(page).locator('[data-day]')).toHaveCount(31);
    await setPanelWidth(page, 1100);
    await expect(days(page).locator('[data-day]')).toHaveCount(31);
    await expect(days(page).getByLabel('Year')).toHaveCount(0);
    const name = days(page).locator('[aria-live]');
    const previous = days(page).getByRole('button', { name: 'Previous month' });
    const next = days(page).getByRole('button', { name: 'Next month' });
    await previous.click();
    await expect(cell(page, '2026-09-22')).toContainText('Start Date');
    for (let i = 0; i < 3; i++) {
      await next.click();
    }
    await expect(cell(page, '2026-12-11')).toContainText('End Date');
    await cell(page, '2026-12-20').click();
    await expect(cell(page, '2026-12-20')).toContainText('Service added');
    await expect(days(page).locator('[data-service-runs]')).toContainText(
      'before the start date or after the end date'
    );
    for (let i = 0; i < 12; i++) {
      await next.click();
    }
    await expect(name).toHaveText('December 2027');
    await expect(next).toBeDisabled();
    await days(page).getByRole('button', { name: 'Today' }).click();
    await expect(name).toHaveText('October 2026');
  });

  test('the tooltip of a day says what a click does', async ({ page }) => {
    const friday = cell(page, '2026-10-09');
    await expect(friday).toHaveAttribute('title', /Click to remove service$/);
    await friday.click();
    // The title is held elsewhere while the pointer rests on the day.
    await page.mouse.move(0, 0);
    await expect(friday).toHaveAttribute('title', /Click to add service$/);
    await bound(page, 'End').click();
    await expect(cell(page, '2026-12-11')).not.toHaveAttribute(
      'title',
      /Click to/
    );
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

  test('without an active weekday the page looks the same', async ({
    page,
  }) => {
    test.slow();
    const key = days(page).getByRole('list').last();
    const words = await key.innerText();
    await cell(page, '2026-10-17').click();
    for (const name of [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
    ]) {
      await weekday(page, name).click();
      await expect(weekday(page, name)).toHaveAttribute(
        'aria-pressed',
        'false'
      );
    }
    await expect(cell(page, '2026-10-17')).toContainText('Service added');
    await expect(cell(page, '2026-10-16')).toHaveAttribute(
      'title',
      /Click to add service$/
    );
    expect(await key.innerText()).toBe(words);
    await days(page).getByRole('button', { name: 'Previous month' }).click();
    await expect(cell(page, '2026-09-22')).toContainText('Start Date');
    await expect(cell(page, '2026-09-21')).toHaveAttribute(
      'aria-label',
      /Before the start date/
    );
  });

  test('the start and end are picked in the calendar', async ({ page }) => {
    await expect(bound(page, 'Start')).toContainText('Tue, Sep 22, 2026');
    await bound(page, 'End').click();
    await expect(days(page).getByRole('status')).toContainText('end date');
    await days(page).getByRole('button', { name: 'Next month' }).click();
    await cell(page, '2027-01-29').click();
    await expect(bound(page, 'End')).toContainText('Fri, Jan 29, 2027');
    await expect(cell(page, '2027-01-28')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(days(page).getByRole('status')).toHaveCount(0);

    // From its mark; a day past the end is refused, and Escape stops it.
    await cell(page, '2027-01-29').getByText('End Date').click();
    await bound(page, 'Start').click();
    // It goes to the month of the start date; the end is four months on.
    await expect(cell(page, '2026-09-22')).toBeVisible();
    for (let i = 0; i < 5; i++) {
      await days(page).getByRole('button', { name: 'Next month' }).click();
    }
    await cell(page, '2027-02-26').click();
    await expect(
      page.getByText(
        'start date cannot be after the end date, Fri, Jan 29, 2027'
      )
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bound(page, 'Start')).toHaveAttribute('aria-pressed', 'false');
    await expect(bound(page, 'Start')).toContainText('Tue, Sep 22, 2026');
  });

  test('a service past the feed end is marked, trimmed in Check and undone', async ({
    page,
  }) => {
    // Each edit waits for the whole feed to be checked again.
    test.slow();
    // The feed ends on 2026-12-12.
    const dates = days(page).locator('[data-service-date-issues]');
    // Others depend on today: the worker has the real clock.
    const marker = days(page).locator(
      '[data-field-issue-marker][aria-label*="active outside the feed dates"]'
    );
    await expect(marker).toHaveCount(0);
    await bound(page, 'End').click();
    // It goes to the month of the end date.
    await expect(cell(page, '2026-12-11')).toBeVisible();
    await days(page).getByRole('button', { name: 'Next month' }).click();
    await cell(page, '2027-01-28').click();
    await expect(bound(page, 'End')).toContainText('Thu, Jan 28, 2027');
    await cell(page, '2027-01-30').click();
    await expect(dates.getByRole('listitem')).toHaveText(/Sat, Jan 30, 2027/, {
      timeout: 30_000,
    });
    await expect(marker).toHaveCount(2);
    await expect(cell(page, '2027-01-30')).toHaveAttribute(
      'aria-label',
      /Has an issue in Check/
    );
    // The end date's; the added date is also outside the service's own dates.
    await marker.first().click();
    const check = page.locator('.modal-open, dialog[open]');
    await expect(check).toContainText(
      'whose service is active outside the feed dates'
    );
    await expect(check).toContainText(
      'Trim to Sep 22 - Dec 12, 2026, delete 1 exception'
    );
    // The marker opened Check with the service selected.
    await check.getByRole('button', { name: 'Trim 1 service' }).click();
    await page
      .locator('.modal-open, dialog[open]')
      .last()
      .getByRole('button', { name: 'Trim 1 service' })
      .click();
    await expect(page.getByText('Trimmed 1 service')).toBeVisible();
    const issue = check.getByText('Trim to Sep 22 - Dec 12, 2026');
    await expect(issue).toHaveCount(0, { timeout: 30_000 });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(issue).toHaveCount(1, { timeout: 30_000 });
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(issue).toHaveCount(0, { timeout: 30_000 });
    await go(page, WEEKDAY);
    await expect(bound(page, 'End')).toContainText('Sat, Dec 12, 2026');
    await expect(marker).toHaveCount(0, { timeout: 30_000 });
    await page.locator('#undo-btn').click();
    await expect(bound(page, 'End')).toContainText('Thu, Jan 28, 2027');
    await expect(marker).toHaveCount(2, { timeout: 30_000 });
  });

  test('an added date before the start is marked, and both its fixes undo', async ({
    page,
  }) => {
    // Each edit waits for the whole feed to be checked again.
    test.slow();
    const added = cell(page, '2026-09-17');
    const dates = days(page).locator('[data-service-date-issues]');
    await days(page).getByRole('button', { name: 'Previous month' }).click();
    await added.click();
    await expect(added).toHaveAttribute('aria-label', /Has an issue in Check/, {
      timeout: 30_000,
    });
    await expect(dates).toContainText('Thu, Sep 17, 2026');
    await dates.locator('[data-field-issue-marker]').first().click();
    const check = page.locator('.modal-open, dialog[open]');
    const issue = check.getByText(
      'Extend to Sep 17 - Dec 11, 2026, or delete 1 added date'
    );
    await expect(issue).toBeVisible();
    await screenshot(page, '44 check-added-date-outside');

    const run = async (name: string, confirm: string) => {
      await check.getByRole('button', { name }).click();
      const modal = page.locator('.modal-open, dialog[open]').last();
      await expect(modal).toContainText(confirm);
      await modal.getByRole('button', { name }).click();
      await expect(issue).toHaveCount(0, { timeout: 30_000 });
    };
    await run(
      'Extend 1 service',
      'moves 1 start or end date, adds 2 exceptions and deletes 1 exception'
    );
    await page.keyboard.press('ControlOrMeta+z');
    await expect(issue).toHaveCount(1, { timeout: 30_000 });
    await check.getByRole('radio', { name: 'Delete added dates' }).click();
    await issue.click();
    await run('Delete added dates of 1 service', '1 day becomes inactive');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(issue).toHaveCount(1, { timeout: 30_000 });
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
    await expect(cell(page, '2026-10-09')).toContainText('Service removed');
  });

  test('on a phone and in the narrowest panel the calendar fits', async ({
    page,
  }) => {
    const hidden = () =>
      days(page).evaluate((root) => root.scrollWidth - root.clientWidth);
    await setPanelWidth(page, 300);
    await expect(cell(page, '2026-10-09')).toBeVisible();
    expect(await hidden()).toBe(0);
    await expect(cell(page, '2026-10-12')).toContainText('Columbus Day');
    // Words on two lines, but for one with a dash to break at.
    const broken = await days(page).evaluate((root) =>
      [...root.querySelectorAll('[data-day] span')].flatMap((span) =>
        [...span.childNodes].flatMap((node) =>
          node.nodeType !== Node.TEXT_NODE
            ? []
            : [...node.textContent!.matchAll(/[^\s–-]+/g)].flatMap((word) => {
                const range = document.createRange();
                range.setStart(node, word.index);
                range.setEnd(node, word.index + word[0].length);
                const lines = new Set(
                  [...range.getClientRects()].map(({ top }) => Math.round(top))
                );
                return lines.size > 1 ? [word[0]] : [];
              })
        )
      )
    );
    expect(broken).toEqual([]);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator('#mobile-dock').getByText('Browse').click();
    await expect(cell(page, '2026-10-09')).toBeVisible();
    expect(await hidden()).toBe(0);
  });

  test('42 service-page-diff', async ({ page }) => {
    await cell(page, '2026-10-17').click();
    await expect(cell(page, '2026-10-17')).toContainText('Service added');
    await weekday(page, 'Friday').click();
    await expect(cell(page, '2026-10-16')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    await go(page, `${WEEKDAY}&diff=1`);
    await expect(cell(page, '2026-10-17')).toContainText('Now active', {
      timeout: 30_000,
    });
    await expect(cell(page, '2026-10-16')).toContainText('No longer active');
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
    await expect(cell(page, '2026-10-17')).toContainText('Service added');
    await friday.click();
    await expect(friday).toHaveAttribute('aria-pressed', 'false');
    await go(page, `${WEEKDAY}&diff=1`);
    await expect(cell(page, '2026-10-17')).toContainText('Now active', {
      timeout: 30_000,
    });
    await days(page)
      .locator('[data-service-changed-dates] li')
      .filter({ hasText: 'Sat, Oct 17, 2026' })
      .locator('[data-diff-revert]')
      .click();
    await expect(cell(page, '2026-10-17')).not.toContainText('Service added');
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
