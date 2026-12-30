/**
 * Creating a service, on the MBTA demo feed: the form asks for the ID only,
 * and the new service's page opens with the feed's dates and no active day.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#editing-a-services-days
 */

import { expect, test } from '@playwright/test';
import { FEEDS, fixturePath } from 'gtfs-zone-web-common/testing/helpers.js';
import { openFeed } from './editor';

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
