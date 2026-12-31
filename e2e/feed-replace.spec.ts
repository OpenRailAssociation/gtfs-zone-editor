/**
 * Nothing of one feed is shown on or written to the next, and a failed load
 * leaves the open feed as it was
 * (docs/architecture.md, "Feed-scoped caches").
 */

import { writeFileSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { openFeed } from './editor';

const MARKER = '#panel-content [data-field-issue-marker]';

/** A small feed; `lang` other than a language code is a feed_info error. */
function feedZip(publisher: string, lang: string): Uint8Array {
  const files = {
    'agency.txt':
      'agency_id,agency_name,agency_url,agency_timezone\nA1,Agency,https://example.com,America/New_York',
    'feed_info.txt': `feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version\n${publisher},https://example.com,${lang},20260101,20271231,1`,
    'routes.txt': 'route_id,agency_id,route_short_name,route_type\nR1,A1,1,3',
    'stops.txt':
      'stop_id,stop_name,stop_lat,stop_lon\nS1,One,42.1,-71.1\nS2,Two,42.2,-71.2',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSV1,1,1,1,1,1,0,0,20260101,20271231',
    'trips.txt': 'route_id,service_id,trip_id\nR1,SV1,T1',
    'stop_times.txt':
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S1,1\nT1,08:30:00,08:30:00,S2,2',
  };
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, strToU8(text)])
    )
  );
}

async function openFirst(page: Page, testInfo: TestInfo): Promise<void> {
  const path = testInfo.outputPath('first.zip');
  writeFileSync(path, feedZip('First Publisher', 'not a language'));
  await openFeed(page, testInfo, path);
  await expect(page.locator(MARKER)).not.toHaveCount(0);
}

/** Load `bytes` as a dropped file is. */
async function load(page: Page, bytes: Uint8Array): Promise<void> {
  await page.evaluate(
    async (data) => {
      const file = new File([Uint8Array.from(data)], 'second.zip');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (window as any).gtfsEditor.uiController.loadGTFSFile(file);
    },
    [...bytes]
  );
}

const feedState = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { feed } = (window as any).gtfsEditor;
    return {
      publisher: feed.table('feed_info')[0].feed_publisher_name,
      edits: feed.version,
    };
  });

test('errors of the first feed are not on the next one', async ({
  page,
}, testInfo) => {
  await openFirst(page, testInfo);
  // Only a pass over the second feed may say anything about it.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).gtfsEditor.validator.validateFeed = () =>
      new Promise(() => {});
  });
  await load(page, feedZip('Second Publisher', 'en'));

  await expect(page.locator('#panel-content')).toContainText(
    'Second Publisher'
  );
  await expect(page.locator(MARKER)).toHaveCount(0);
  await expect(page.locator('#check-count-badge .loading')).toHaveCount(1);
});

test('what was open during a load does not reach the next feed', async ({
  page,
}, testInfo) => {
  await openFirst(page, testInfo);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { feed } = (window as any).gtfsEditor;
    const adopt = feed.adopt.bind(feed);
    // The last moment the page still shows the first feed.
    feed.adopt = (...args: unknown[]) => {
      document.getElementById('history-btn')!.click();
      const field = [
        ...document.querySelectorAll<HTMLElement>(
          '#panel-content .inline-editable-field'
        ),
      ].find((el) => el.textContent!.includes('First Publisher'))!;
      // The open modal would swallow a click, so it is opened under it.
      const modal = document.querySelector('.modal-open')!;
      modal.append(field);
      field.click();
      const input =
        document.querySelector<HTMLInputElement>('.editor-input-live')!;
      input.value = 'Typed too late';
      return adopt(...args);
    };
  });
  await load(page, feedZip('Second Publisher', 'en'));

  expect(await feedState(page)).toEqual({
    publisher: 'Second Publisher',
    edits: 0,
  });
  await expect(page.locator('.modal-open')).toHaveCount(0);
  await expect(page.locator('.editor-input-live')).toHaveCount(0);
});

test('a failed load keeps the open feed, its last edit and its map', async ({
  page,
}, testInfo) => {
  await openFirst(page, testInfo);
  await page
    .locator('#panel-content .inline-editable-field', {
      hasText: 'First Publisher',
    })
    .click();
  await page.locator('.editor-input-live').fill('Edited Publisher');
  await page.route('**/missing.zip', (route) => route.fulfill({ status: 404 }));
  await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).gtfsEditor.uiController.loadGTFSFromURL(
      `${window.location.origin}/missing.zip`
    )
  );

  expect(await feedState(page)).toEqual({
    publisher: 'Edited Publisher',
    edits: 1,
  });
  await expect(page.locator('#panel-content')).toContainText(
    'Edited Publisher'
  );
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const map = (window as any).gtfsEditor.mapController['map'];
          return map.getLayer('stops-clickarea')
            ? map.querySourceFeatures('stops', { sourceLayer: 'stops' }).length
            : 0;
        }),
      { timeout: 30_000 }
    )
    .toBeGreaterThan(0);
});

test('a modal named by the boot link opens with the feed', async ({
  page,
}, testInfo) => {
  await openFirst(page, testInfo);
  await page.evaluate(() => {
    window.history.replaceState(null, '', '#modal=check');
    window.location.reload();
  });
  await expect(page.locator('.modal-open [data-issue-open]')).not.toHaveCount(
    0,
    { timeout: 30_000 }
  );
  await expect(page).toHaveURL(/modal=check/);
});
