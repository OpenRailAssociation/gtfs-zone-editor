/**
 * What the service calendar compares with the reference (ADR 0001: nothing
 * hidden): every service that differs is listed, one gone from live as
 * removed; removed rows of a renamed service are its own, never a service
 * under its old id; and the calendar reaches the days nothing runs on any
 * more. A page is only offered for a removed service whose `calendar.txt`
 * row it can show.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { epochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import type { EditorFeed } from '../src/feed/editor-feed';
import type { DiffCounts, DiffEntry } from '../src/feed/feed-diff';
import type { DiffView } from '../src/modules/diff-controller';
import {
  ServiceDatesBuilder,
  type ServiceCalendar,
} from '../src/utils/service-calendar';

const COUNTS: DiffCounts = {
  added: 0,
  removed: 1,
  changed: 0,
  formatting: 0,
  renamed: 0,
  addedColumns: [],
  removedColumns: [],
};

const MONDAYS = ['1', '0', '0', '0', '0', '0', '0'];

type Entry = DiffEntry & { key: string };
const entry = (key: string, rest: Partial<Entry> = {}): Entry => ({
  key,
  kind: 'removed',
  changed: [],
  formatting: false,
  ...rest,
});

const ENTRIES: Record<string, Entry[]> = {
  calendar: [
    entry('GONE'),
    entry('NEW', { kind: 'changed', renamedFrom: 'OLD' }),
    entry('PADDED', { kind: 'changed', formatting: true }),
  ],
  calendar_dates: [entry('DATES:20260201'), entry('OLD:20260107')],
};

function calendar(
  rows: [id: string, start: string, end: string][],
  added: [id: string, date: string][]
): ServiceCalendar {
  const builder = new ServiceDatesBuilder();
  for (const [id, start, end] of rows) {
    builder.addCalendar(id, start, end, MONDAYS);
  }
  for (const [id, date] of added) {
    builder.addException(id, date, '1');
  }
  return {
    services: builder.services,
    trips: new Map([...builder.services.keys()].map((id) => [id, 1])),
  };
}

const LIVE = calendar(
  [
    ['LIVE', '20260105', '20260126'],
    ['NEW', '20260105', '20260126'],
    ['PADDED', '20260105', '20260126'],
  ],
  []
);
const REFERENCE = calendar(
  [
    ['LIVE', '20260105', '20260126'],
    // Renamed services are under their live ids.
    ['NEW', '20260105', '20260126'],
    ['PADDED', '20260105', '20260126'],
    ['GONE', '20260105', '20260119'],
  ],
  [
    ['DATES', '20260201'],
    ['NEW', '20260107'],
  ]
);

const feed = {
  referenceOpen: true,
  serviceCalendar: async (side?: string) =>
    side === 'reference' ? REFERENCE : LIVE,
  countBy2: async () => ({ R2: { LIVE: 1, X: 1 }, R10: { LIVE: 3 } }),
  table: (name: string) =>
    name === 'routes'
      ? [{ route_id: 'R2', route_short_name: '2', route_type: '3' }]
      : [],
} as unknown as EditorFeed;

type Model = typeof import('../src/modules/service-calendar-model');
let model: Model;
let view: DiffView;

beforeEach(async () => {
  vi.resetModules();
  view = {
    status: 'on',
    summary: { calendar: COUNTS, calendar_dates: COUNTS },
    totals: null,
  };
  const pd = await import('../src/modules/page-diff');
  pd.installPageDiff({
    feed: {
      diffList: vi.fn(async (table: string) => ENTRIES[table] ?? []),
      diffEntities: vi.fn(async () => []),
      diffFileEntity: vi.fn(async () => null),
      onEdit: () => () => {},
      onFeedReplaced: () => {},
    },
    diff: { view, onChange: () => {} },
  });
  model = await import('../src/modules/service-calendar-model');
});

describe('loadCalendarModel', () => {
  it('lists every service that differs, removed and renamed ones too', async () => {
    const { diff } = await model.loadCalendarModel(feed);
    expect(Object.fromEntries(diff!.services)).toEqual({
      DATES: {
        kind: 'removed',
        formatting: false,
        renamedFrom: undefined,
        hasRemovedPage: false,
      },
      GONE: {
        kind: 'removed',
        formatting: false,
        renamedFrom: undefined,
        hasRemovedPage: true,
      },
      NEW: {
        kind: 'changed',
        formatting: false,
        renamedFrom: 'OLD',
        hasRemovedPage: false,
      },
      PADDED: {
        kind: 'changed',
        formatting: true,
        renamedFrom: undefined,
        hasRemovedPage: false,
      },
    });
  });

  it('widens to the days a service no longer runs on', async () => {
    const { span, types, diff } = await model.loadCalendarModel(feed);
    expect(types.range?.last).toBe(epochDay('20260126'));
    expect(span).toEqual({
      first: epochDay('20260105'),
      last: epochDay('20260201'),
    });
    expect(diff?.days.get(epochDay('20260201'))?.stopped).toEqual(['DATES']);
  });

  it('compares nothing while diff mode is off', async () => {
    view.status = 'off';
    expect((await model.loadCalendarModel(feed)).diff).toBeNull();
  });

  it('names routes in reading order, one missing from routes by its id', async () => {
    const { routes } = await model.loadCalendarModel(feed);
    expect(routes.names.get('LIVE')).toEqual(['2', 'R10']);
    expect(routes.types.get('LIVE')).toEqual(new Set(['3', '']));
  });
});
