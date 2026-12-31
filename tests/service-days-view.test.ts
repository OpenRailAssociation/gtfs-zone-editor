/**
 * The month the service page opens on: today's while the service's dates hold
 * it, else the nearest month it runs in. And its days look the same with and
 * without an active weekday, and for a service only in calendar_dates.txt but
 * for the start and end it does not have.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#editing-a-services-days
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { epochDay, isoDate } from 'gtfs-zone-web-common/gtfs/service-rule';
import type { EditorFeed } from '../src/feed/editor-feed';
import {
  openingMonth,
  ServiceDaysView,
} from '../src/modules/service-days-view';
import { ServiceDatesBuilder } from '../src/utils/service-calendar';

vi.mock('gtfs-zone-web-common/ui/notification-system', () => ({
  notify: { error: vi.fn() },
}));

const month = (days: string[], range: [string, string] | null, today: string) =>
  isoDate(
    openingMonth(
      days.map((date) => epochDay(date)),
      range && { first: epochDay(range[0]), last: epochDay(range[1]) },
      epochDay(today)
    )
  );

describe('openingMonth', () => {
  const days = ['20260310', '20260511'];

  it('is the current month between the first and last date', () => {
    expect(month(days, ['20260310', '20260511'], '20260420')).toBe(
      '2026-04-01'
    );
  });

  it('is the first month with service before it starts, the last after', () => {
    const range: [string, string] = ['20260201', '20260630'];
    expect(month(days, range, '20260110')).toBe('2026-03-01');
    expect(month(days, range, '20260801')).toBe('2026-05-01');
  });

  it('is the start or end of a range without service, or today', () => {
    expect(month([], ['20260201', '20260630'], '20260110')).toBe('2026-02-01');
    expect(month([], null, '20260110')).toBe('2026-01-01');
  });
});

describe('the days of a service', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-03-18T12:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const WEEKDAYS = ['1', '1', '1', '1', '1', '0', '0'];
  const NO_DAYS = WEEKDAYS.map(() => '0');

  /** The page's March 2026; a calendar row is active March 9 to 27. */
  async function draw(weekdays: string[] | null, added: string[]) {
    const builder = new ServiceDatesBuilder();
    if (weekdays) {
      builder.addCalendar('S', '20260309', '20260327', weekdays);
    }
    added.forEach((date) => builder.addException('S', date, '1'));
    const row = weekdays && {
      service_id: 'S',
      start_date: '20260309',
      end_date: '20260327',
    };
    const view = new ServiceDaysView({
      feedGeneration: 1,
      holidayRegion: null,
      onHolidayRegionChanged: () => () => {},
      table: () => [],
      byKey: () => row,
      serviceCalendar: async () => ({
        services: builder.services,
        trips: new Map(),
      }),
    } as unknown as EditorFeed);
    await view.load('S');
    const html = view.render();
    const cell = (date: string) => {
      const found = new RegExp(
        `<button[^>]*data-day="${epochDay(date)}"[\\s\\S]*?</button>`
      ).exec(html);
      if (!found) {
        throw new Error(`${date} is not drawn`);
      }
      return found[0];
    };
    return { html, cell, key: html.slice(html.lastIndexOf('</button>')) };
  }

  it.each([
    ['weekdays', WEEKDAYS],
    ['no weekdays', NO_DAYS],
  ])('marks start, end, beyond and added with %s', async (_, weekdays) => {
    const { html, cell } = await draw(weekdays, ['20260314', '20260329']);
    expect(cell('20260309')).toContain('data-bound="start_date"');
    expect(cell('20260327')).toContain('data-bound="end_date"');
    expect(cell('20260308')).toContain('Before the start date');
    expect(cell('20260328')).toContain('After the end date');
    expect(cell('20260315')).not.toMatch(/Before the start|After the end/);
    for (const date of ['20260314', '20260329']) {
      expect(cell(date)).toContain('Active, service added');
      expect(cell(date)).toContain('Click to remove service');
    }
    expect(html).toContain('1 added date is before the start date or after');
  });

  it('adds the days of a service only in calendar_dates.txt', async () => {
    const { html, cell } = await draw(null, ['20260314']);
    expect(cell('20260314')).toContain('Active, service added');
    expect(cell('20260315')).toContain('Click to add service');
    expect(html).not.toContain('data-bound');
    expect(cell('20260301')).not.toContain('Before the start date');
  });

  it('has one key for every service', async () => {
    const { key } = await draw(WEEKDAYS, []);
    expect(key).toContain('Service added: ');
    expect(key).toContain('Before the start date or after the end date');
    expect((await draw(NO_DAYS, [])).key).toBe(key);
    expect((await draw(null, ['20260314'])).key).toBe(key);
  });
});
