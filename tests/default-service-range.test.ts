/**
 * The dates a new service starts with: each from feed_info, else from the
 * service window, else today and a year on, and never a start after the end.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#editing-a-services-days
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorFeed } from '../src/feed/editor-feed';
import {
  createDefaultService,
  defaultServiceRange,
} from '../src/utils/default-values';
import type { ServiceWindow } from '../src/utils/service-window';

const WINDOW: ServiceWindow = { start: '20260201', end: '20261130' };

function range(start: string, end: string, window?: ServiceWindow) {
  const feed = {
    table: () => [{ feed_start_date: start, feed_end_date: end }],
  } as unknown as EditorFeed;
  const { start: from, end: to } = defaultServiceRange(feed, window);
  return [from, to];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 15, 12));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('defaultServiceRange', () => {
  it('takes the feed dates over the service window', () => {
    expect(range('20260101', '20261231', WINDOW)).toEqual([
      '20260101',
      '20261231',
    ]);
  });

  it('falls back per date to the service window', () => {
    expect(range('20260101', '', WINDOW)).toEqual(['20260101', '20261130']);
    expect(range('', '20261231', WINDOW)).toEqual(['20260201', '20261231']);
    expect(range('', '', WINDOW)).toEqual(['20260201', '20261130']);
  });

  it('falls back to today and a year on without any service day', () => {
    expect(range('', '')).toEqual(['20260615', '20270615']);
    expect(range('20260101', '')).toEqual(['20260101', '20270615']);
    expect(range('', '20261231')).toEqual(['20260615', '20261231']);
  });

  it('reads a feed date that is not a date as none', () => {
    expect(range('2026-01-01', 'soon', WINDOW)).toEqual([
      '20260201',
      '20261130',
    ]);
  });

  it('never starts after the end', () => {
    // The window ends before the feed starts, or starts after it ends.
    expect(range('20270101', '', WINDOW)).toEqual(['20270101', '20270615']);
    expect(range('20280101', '', WINDOW)).toEqual(['20280101', '20290101']);
    expect(range('', '20260115', WINDOW)).toEqual(['20250115', '20260115']);
    expect(range('', '20250101')).toEqual(['20240101', '20250101']);
    // feed_info itself is the wrong way round.
    expect(range('20261231', '20260101')).toEqual(['20261231', '20270615']);
  });
});

it('a new service has no active weekday', () => {
  const row = createDefaultService('service_1', {
    start: '20260101',
    end: '20261231',
  });
  expect(row).toEqual({
    service_id: 'service_1',
    monday: '0',
    tuesday: '0',
    wednesday: '0',
    thursday: '0',
    friday: '0',
    saturday: '0',
    sunday: '0',
    start_date: '20260101',
    end_date: '20261231',
  });
});
