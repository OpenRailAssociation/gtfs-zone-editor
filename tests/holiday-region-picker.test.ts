/**
 * Changing the holiday region redraws every calendar that shows holidays,
 * once each, whichever picker changed it; a region that was not saved puts
 * only the picker used back. "Automatic" is the first country option: it names
 * the country of the agency's time zone, or says that none was found.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { describe, expect, it, vi } from 'vitest';
import { EditorFeed } from '../src/feed/editor-feed';
import type { FeedClient } from '../src/feed/feed-boot';
import {
  HolidayRegionPicker,
  type HolidayFeed,
} from '../src/modules/holiday-region-picker';
import type { HolidayRegion } from '../src/utils/holidays';

vi.mock('gtfs-zone-web-common/ui/notification-system', () => ({
  notify: { error: vi.fn() },
}));

class FakeClient extends EventTarget {
  readonly mirror = new Map();
  failing = false;

  async call(method: string): Promise<null> {
    if (method === 'setHolidayRegion' && this.failing) {
      throw new Error('storage full');
    }
    return null;
  }

  release(): void {}
}

async function adopted(): Promise<{ feed: EditorFeed; client: FakeClient }> {
  const feed = new EditorFeed();
  const client = new FakeClient();
  await feed.adopt(
    client as unknown as FeedClient,
    { currentVersion: 0, headVersion: 0 } as Parameters<EditorFeed['adopt']>[1],
    'session'
  );
  return { feed, client };
}

/** Select a country in the picker, through the events it is bound to. */
function choose(picker: HolidayRegionPicker, country: string): void {
  const root = new EventTarget();
  picker.bind(root as HTMLElement);
  const event = new Event('change');
  Object.defineProperty(event, 'target', {
    value: {
      value: country,
      matches: (selector: string) => selector === '[data-holiday-country]',
    },
  });
  root.dispatchEvent(event);
}

const settle = (): Promise<void> => new Promise((done) => setTimeout(done));

describe('HolidayRegionPicker', () => {
  it('redraws its own view and every other one, once each', async () => {
    const { feed } = await adopted();
    const own = vi.fn(() => expect(feed.holidayRegion?.country).toBe('CA'));
    const other = vi.fn();
    const picker = new HolidayRegionPicker(feed, own);
    const behind = new HolidayRegionPicker(feed, other);
    choose(picker, 'CA');
    await settle();
    expect(feed.holidayRegion).toEqual({ country: 'CA', state: null });
    expect(own).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
    expect(behind.status).toBe('loading');
  });

  it('redraws only its own view when the region is not saved', async () => {
    const { feed, client } = await adopted();
    const own = vi.fn();
    const other = vi.fn();
    const picker = new HolidayRegionPicker(feed, own);
    const behind = new HolidayRegionPicker(feed, other);
    client.failing = true;
    choose(picker, 'CA');
    await settle();
    expect(feed.holidayRegion).toBeNull();
    expect(own).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(behind.status).toBe('loading');
  });

  it('goes back to automatic when that option is picked', async () => {
    const { feed } = await adopted();
    const picker = new HolidayRegionPicker(feed, () => {});
    choose(picker, 'CA');
    await settle();
    choose(picker, '');
    await settle();
    expect(feed.holidayRegion).toBeNull();
  });
});

describe('the automatic option', () => {
  /** The first country option and the line above it, for one time zone. */
  async function drawn(
    zone: string,
    holidayRegion: HolidayRegion | null = null
  ): Promise<{ option: string; html: string }> {
    const picker = new HolidayRegionPicker(
      {
        table: () => [{ agency_timezone: zone }],
        holidayRegion,
        onHolidayRegionChanged: () => () => {},
      } as unknown as HolidayFeed,
      () => {}
    );
    await picker.load();
    const html = picker.render();
    return { option: /<option.*?<\/option>/.exec(html)?.[0] ?? '', html };
  }

  it('names the country of the time zone and is selected by default', async () => {
    expect((await drawn('America/New_York')).option).toBe(
      '<option value="" selected>Automatic (United States)</option>'
    );
  });

  it('still names that country when another one is chosen', async () => {
    const { option, html } = await drawn('America/New_York', {
      country: 'CA',
      state: null,
    });
    expect(option).toBe('<option value="">Automatic (United States)</option>');
    expect(html).toContain('<option value="CA" selected>');
  });

  it.each([
    ['', 'The agency has no time zone'],
    ['Mars/Olympus', 'from the time zone Mars/Olympus'],
    ['Europe/Zurich', 'The time zone Europe/Zurich is used by'],
  ])('says that no country was found for "%s"', async (zone, reason) => {
    const { option, html } = await drawn(zone);
    expect(option).toBe(
      '<option value="" selected>Automatic (no country found)</option>'
    );
    expect(html).toContain(reason);
    expect(html).toContain('<option value="CH">');
  });
});
