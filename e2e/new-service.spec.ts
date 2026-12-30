/**
 * Creating a service, on the MBTA demo feed: the form asks for the ID only,
 * and the new service's page opens with the feed's dates and no active day.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#editing-a-services-days
 */

import { expect, test } from '@playwright/test';
import { FEEDS, fixturePath } from 'gtfs-zone-web-common/testing/helpers.js';
import { go, openFeed } from './editor';

test('a new service asks for its ID and opens its page', async ({
  page,
}, testInfo) => {
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await page.locator('[data-entity-create="service"]').click();
  const form = page.locator('[data-entity-form]');
  await expect(form.locator('input, select, button')).toHaveCount(1);
  await expect(form.locator('input')).toHaveValue('service_1');
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/service=service_1/);
  await expect(page.locator('[data-service-days]')).toBeVisible();
  await expect(page.locator('.notification-item')).toHaveCount(1);
  const row = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const feed = (window as any).gtfsEditor.feed;
    const { feed_start_date, feed_end_date } = feed.table('feed_info')[0];
    return {
      ...feed.byKey('calendar', 'service_1'),
      feed: [feed_start_date, feed_end_date],
    };
  });
  expect([row.start_date, row.end_date]).toEqual(row.feed);
  expect([
    row.monday,
    row.tuesday,
    row.wednesday,
    row.thursday,
    row.friday,
    row.saturday,
    row.sunday,
  ]).toEqual(Array(7).fill('0'));
});

test('a delete confirm whose service is undone says so and can be closed', async ({
  page,
}, testInfo) => {
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await page.locator('[data-entity-create="service"]').click();
  await expect(page.locator('[data-entity-form]')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-service-days]')).toBeVisible();

  await page.locator('.delete-service-btn').click();
  const modal = page.locator('.modal-open');
  await expect(modal).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(
    () =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      !(window as any).gtfsEditor.feed.byKey('calendar', 'service_1')
  );
  await modal.locator('[data-modal-primary]').click();

  await expect(
    page.locator('.notification-item', { hasText: 'calendar has no row' })
  ).toBeVisible();
  await expect(modal.locator('button:disabled')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
});

test('undoing a new service closes its timetable, redo brings the service back', async ({
  page,
}, testInfo) => {
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await go(page, 'route=Red');
  const has = (id: string) =>
    page.evaluate(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (id) => !!(window as any).gtfsEditor.feed.byKey('calendar', id),
      id
    );
  await page.locator('.open-timetable-btn').click();
  await page.locator('.timetable-service-picker').click();
  await page.getByRole('button', { name: /^New service/ }).click();
  await expect(page.locator('[data-entity-form]')).toBeVisible();
  await page.keyboard.press('Enter');
  const timetable = page.locator('#schedule-view');
  await expect(timetable).toBeVisible();
  await expect(page).toHaveURL(/modal_service=service_1/);

  await page.keyboard.press('Control+z');
  await expect(timetable).toHaveCount(0);
  await expect(page.locator('.modal-open')).toHaveCount(0);
  await expect(page).not.toHaveURL(/modal/);
  await expect(page).toHaveURL(/route=Red/);
  expect(await has('service_1')).toBe(false);

  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => has('service_1')).toBe(true);
  await expect(page.locator('.modal-open')).toHaveCount(0);
});

test('a timetable follows its service through undo and redo of a rename', async ({
  page,
}, testInfo) => {
  const old = 'Spring/SummerWeekday';
  await openFeed(page, testInfo, fixturePath(FEEDS.mbtaDemo));
  await go(page, `service=${encodeURIComponent(old)}`);
  await page.locator('[data-rename-table]').first().click();
  await page.locator('#rename-id-input').fill('renamed');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/service=renamed/);
  await go(
    page,
    'route=Red&modal=timetable&modal_route=Red&modal_service=renamed'
  );
  const picker = page.locator('#schedule-view .timetable-service-picker');
  await expect(picker).toContainText('renamed');

  await page.keyboard.press('Control+z');
  await expect(picker).toContainText(old);
  await page.keyboard.press('Control+Shift+z');
  await expect(picker).toContainText('renamed');
  await expect(page).toHaveURL(/modal_service=renamed/);
});
