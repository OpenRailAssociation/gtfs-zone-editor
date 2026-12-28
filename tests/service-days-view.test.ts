/**
 * The month the service page opens on: today's while the service's dates hold
 * it, else the nearest month it runs in.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#editing-a-services-days
 */

import { describe, expect, it } from 'vitest';
import { epochDay, isoDate } from 'gtfs-zone-web-common/gtfs/service-rule';
import { openingMonth } from '../src/modules/service-days-view';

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
