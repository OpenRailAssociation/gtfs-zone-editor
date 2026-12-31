/**
 * What the service calendar compares with the reference (ADR 0001: nothing
 * hidden): every service that differs is listed, one gone from live as
 * removed; removed rows of a renamed service are its own, never a service
 * under its old id; and the calendar reaches the days nothing runs on any
 * more. A removed service is drawn struck, and a page is only offered for one
 * whose `calendar.txt` row it can show.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { epochDay, isoDate } from 'gtfs-zone-web-common/gtfs/service-rule';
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
  calendar_dates: [
    entry('DATES:20260201'),
    entry('LIVE:20260106'),
    entry('OLD:20260107'),
  ],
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
    ['LIVE', '20260106'],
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
        runs: 0,
        stopped: 1,
        hasRemovedPage: false,
      },
      GONE: {
        kind: 'removed',
        formatting: false,
        renamedFrom: undefined,
        runs: 0,
        stopped: 3,
        hasRemovedPage: true,
      },
      LIVE: {
        kind: 'changed',
        formatting: false,
        renamedFrom: undefined,
        runs: 0,
        stopped: 1,
        hasRemovedPage: false,
      },
      NEW: {
        kind: 'changed',
        formatting: false,
        renamedFrom: 'OLD',
        runs: 0,
        stopped: 1,
        hasRemovedPage: false,
      },
      PADDED: {
        kind: 'changed',
        formatting: true,
        renamedFrom: undefined,
        runs: 0,
        stopped: 0,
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

  it('marks every day a removed service ran on', async () => {
    const { diff } = await model.loadCalendarModel(feed);
    expect(
      [...diff!.days]
        .filter(([, { stopped }]) => stopped.includes('GONE'))
        .map(([day]) => isoDate(day))
    ).toEqual(['2026-01-05', '2026-01-12', '2026-01-19']);
    // Nothing gained a day, and lost days of live services are their own.
    expect([...diff!.days.values()].flatMap(({ runs }) => runs)).toEqual([]);
    expect(diff!.days.get(epochDay('20260106'))?.stopped).toEqual(['LIVE']);
    expect(diff!.days.get(epochDay('20260107'))?.stopped).toEqual(['NEW']);
  });

  it('compares nothing while diff mode is off', async () => {
    view.status = 'off';
    expect((await model.loadCalendarModel(feed)).diff).toBeNull();
  });

  it('names routes in reading order, one missing from routes by its id', async () => {
    const { routes } = await model.loadCalendarModel(feed);
    expect(routes.get('LIVE')).toEqual(['2', 'R10']);
  });
});

describe('loadServices', () => {
  it('has the services whose own rows differ, a renamed one by its live id', async () => {
    const { calendar, diffs } = await model.loadServices(feed);
    expect(calendar).toBe(LIVE);
    const changed = { kind: 'changed', formatting: false };
    expect(Object.fromEntries(diffs)).toEqual({
      GONE: { kind: 'removed', formatting: false },
      DATES: { kind: 'removed', formatting: false },
      LIVE: changed,
      NEW: { ...changed, renamedFrom: 'OLD' },
      PADDED: { ...changed, formatting: true },
    });
  });

  it('compares nothing while diff mode is off', async () => {
    view.status = 'off';
    expect((await model.loadServices(feed)).diffs.size).toBe(0);
  });
});

describe('services and days that differ, drawn', () => {
  it('strikes a removed service, linked only when it has a page', async () => {
    const { listedServices, renderServiceRow } =
      await import('../src/modules/service-calendar-services');
    const at = await model.loadCalendarModel(feed);
    expect(listedServices(at, null)).toEqual([
      'LIVE',
      'NEW',
      'PADDED',
      'DATES',
      'GONE',
    ]);
    const row = (id: string) => renderServiceRow(at, id, null);
    expect(row('GONE')).toMatch(/<a class="[^"]*line-through[^"]*"/);
    expect(row('GONE')).toContain('data-cal="removed-service"');
    expect(row('GONE')).toContain('data-diff-dot="removed"');
    expect(row('GONE')).toContain('Removed, 3 days no longer active');
    // The days it had, from the reference.
    expect(row('GONE')).toContain('Jan 5, 2026');
    expect(row('DATES')).not.toContain('<a ');
    expect(row('NEW')).toContain('data-cal="service"');
    expect(row('NEW')).toContain('Renamed from OLD');
    expect(row('PADDED')).toContain('Formatting only');
  });

  it('lists what no longer runs on a day after what does', async () => {
    const { listedServices, renderServiceRow } =
      await import('../src/modules/service-calendar-services');
    const at = await model.loadCalendarModel(feed);
    const monday = epochDay('20260112');
    expect(listedServices(at, monday)).toEqual([
      'LIVE',
      'NEW',
      'PADDED',
      'GONE',
    ]);
    expect(renderServiceRow(at, 'GONE', monday)).toContain(
      'No longer active on this day'
    );
    // Live, but not on this day any more: struck, and still its live page.
    const tuesday = epochDay('20260106');
    expect(listedServices(at, tuesday)).toEqual(['LIVE']);
    expect(renderServiceRow(at, 'LIVE', tuesday)).toMatch(
      /line-through[^>]*data-cal="service"/
    );
    expect(renderServiceRow(at, 'LIVE', monday)).not.toContain('line-through');
  });

  it('lists most trips first then by id, removed services last', async () => {
    const { listedServices } =
      await import('../src/modules/service-calendar-services');
    const withTrips = (side: ServiceCalendar, trips: [string, number][]) => ({
      services: side.services,
      trips: new Map(trips),
    });
    const at = await model.loadCalendarModel({
      ...feed,
      serviceCalendar: async (side?: string) =>
        side === 'reference'
          ? withTrips(REFERENCE, [
              ['LIVE', 99],
              ['DATES', 50],
              ['GONE', 60],
            ])
          : withTrips(LIVE, [
              ['PADDED', 10],
              ['NEW', 10],
              ['LIVE', 9],
            ]),
    } as unknown as EditorFeed);
    expect(listedServices(at, null)).toEqual([
      'NEW',
      'PADDED',
      'LIVE',
      'GONE',
      'DATES',
    ]);
    expect(listedServices(at, epochDay('20260112'))).toEqual([
      'NEW',
      'PADDED',
      'LIVE',
      'GONE',
    ]);
  });

  it('says why a service never runs, and lists one no file defines', async () => {
    const { listedServices, renderServiceRow } =
      await import('../src/modules/service-calendar-services');
    const { services, trips } = calendar(
      [['EMPTY', '20260126', '20260105']],
      []
    );
    const at = await model.loadCalendarModel({
      ...feed,
      referenceOpen: false,
      serviceCalendar: async () => ({
        services,
        trips: new Map([...trips, ['EMPTY', 0], ['UNDEFINED', 2]]),
      }),
    } as unknown as EditorFeed);
    expect(listedServices(at, null)).toEqual(['UNDEFINED', 'EMPTY']);
    expect(renderServiceRow(at, 'EMPTY', null)).toContain('No trips use it');
    expect(renderServiceRow(at, 'EMPTY', null)).toContain('it has no dates');
    expect(renderServiceRow(at, 'UNDEFINED', null)).toContain('not defined in');
  });

  it('marks the cell of a day a service no longer runs on', async () => {
    const { calendarCell } =
      await import('../src/modules/service-calendar-cell');
    const at = await model.loadCalendarModel(feed);
    const cell = (date: string) =>
      calendarCell(at, epochDay(date), {
        holidays: [],
        selected: false,
      });
    expect(cell('20260201').body).toContain('data-diff-dot="removed"');
    expect(cell('20260201').label).toContain('1 service no longer active');
    expect(cell('20260126').body).not.toContain('data-diff-dot');
  });
});
