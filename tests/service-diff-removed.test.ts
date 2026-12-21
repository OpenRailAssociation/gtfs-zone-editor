/**
 * A service in the reference and gone from live shows as a ghost row after
 * the live services, with every day it ran on as no longer run (ADR 0001:
 * removed rows are ghosts, nothing hidden). Removed rows of a live or
 * renamed service are lost days of that service, never a ghost of their
 * own. The calendar month grid marks each day a service gained or lost.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffCounts, DiffEntity } from '../src/feed/feed-diff';
import type { DiffView } from '../src/modules/diff-controller';
import type { ServiceDataMap } from '../src/modules/service-timeline';

type Timeline = typeof import('../src/modules/service-timeline');

const WEEKDAYS = {
  monday: '1',
  tuesday: '0',
  wednesday: '0',
  thursday: '0',
  friday: '0',
  saturday: '0',
  sunday: '0',
};

const COUNTS: DiffCounts = {
  added: 0,
  removed: 1,
  changed: 0,
  formatting: 0,
  renamed: 0,
  addedColumns: [],
  removedColumns: [],
};

function removed(key: string, reference: Record<string, string>): DiffEntity {
  return {
    key,
    kind: 'removed',
    changed: [],
    formatting: false,
    reference,
    live: null,
  };
}

const ENTITIES: Record<string, Record<string, DiffEntity>> = {
  calendar: {
    GONE: removed('GONE', {
      service_id: 'GONE',
      ...WEEKDAYS,
      start_date: '20260105',
      end_date: '20260119',
    }),
    NEW: {
      key: 'NEW',
      kind: 'changed',
      changed: ['service_id'],
      formatting: false,
      renamedFrom: 'OLD',
      reference: { service_id: 'OLD' },
      live: { service_id: 'NEW' },
    },
  },
  calendar_dates: {
    'GONE:20260110': removed('GONE:20260110', {
      service_id: 'GONE',
      date: '20260110',
      exception_type: '1',
    }),
    'DATES:20260201': removed('DATES:20260201', {
      service_id: 'DATES',
      date: '20260201',
      exception_type: '1',
    }),
    'LIVE:20260105': removed('LIVE:20260105', {
      service_id: 'LIVE',
      date: '20260105',
      exception_type: '1',
    }),
    'OLD:20260107': removed('OLD:20260107', {
      service_id: 'OLD',
      date: '20260107',
      exception_type: '1',
    }),
  },
};

let tl: Timeline;

beforeEach(async () => {
  vi.resetModules();
  const pd = await import('../src/modules/page-diff');
  const view: DiffView = {
    status: 'on',
    summary: { calendar: COUNTS, calendar_dates: COUNTS },
    totals: null,
  };
  pd.installPageDiff({
    feed: {
      diffList: vi.fn(async (table: string) =>
        Object.values(ENTITIES[table] ?? {}).map(
          ({ key, kind, changed, formatting, renamedFrom }) => ({
            key,
            kind,
            changed,
            formatting,
            renamedFrom,
          })
        )
      ),
      diffEntities: vi.fn(async (table: string, keys: string[]) =>
        keys.flatMap((k) => ENTITIES[table]?.[k] ?? [])
      ),
      diffFileEntity: vi.fn(async () => null),
      onEdit: () => () => {},
      onFeedReplaced: () => {},
    },
    diff: { view, onChange: () => {} },
  });
  tl = await import('../src/modules/service-timeline');
});

describe('removed services', () => {
  it('groups reference rows by service, leaving out live and renamed ones', () => {
    const rows = tl.removedServiceRows(
      [{ service_id: 'B' }, { service_id: 'LIVE' }],
      [
        { service_id: 'B', date: '20260101' },
        { service_id: 'A', date: '20260102' },
        { service_id: 'OLD', date: '20260103' },
      ],
      (sid) => sid === 'LIVE',
      new Set(['OLD'])
    );
    expect([...rows.keys()]).toEqual(['A', 'B']);
    expect(rows.get('A')).toEqual({
      calendar: null,
      exceptions: [{ service_id: 'A', date: '20260102' }],
    });
    expect(rows.get('B')?.calendar).toEqual({ service_id: 'B' });
  });

  it('loads ghosts with every day they ran on as no longer run', async () => {
    const ghosts = await tl.loadRemovedServices(new Set(['LIVE', 'NEW']));
    expect([...ghosts.keys()]).toEqual(['DATES', 'GONE']);
    expect(ghosts.get('GONE')?.diff).toEqual({
      kind: 'removed',
      formatting: false,
      runs: [],
      stopped: ['20260105', '20260110', '20260112', '20260119'],
    });
    expect(ghosts.get('DATES')?.diff?.stopped).toEqual(['20260201']);
  });

  it('keeps a ghost diff through loadServiceDiffs', async () => {
    const ghosts = await tl.loadRemovedServices(new Set());
    const before = ghosts.get('GONE')?.diff;
    await tl.loadServiceDiffs(ghosts);
    expect(ghosts.get('GONE')?.diff).toBe(before);
  });

  it('draws a ghost row struck and without a click target', async () => {
    const ghosts = await tl.loadRemovedServices(new Set(['LIVE', 'NEW']));
    const span = tl.timelineSpan(ghosts)!;
    const html = tl.renderServiceTimelineRows(
      tl.timelineFrame(span, ghosts.keys()),
      [['GONE', ghosts.get('GONE')!]]
    );
    expect(html).toContain('data-diff-removed');
    expect(html).toContain('line-through');
    expect(html).not.toContain('timeline-row');
    expect(html).toContain('data-diff-dot="removed"');
  });
});

describe('service day marks', () => {
  it('maps each date to the services that gained or lost it', () => {
    const data: ServiceDataMap = new Map([
      [
        'A',
        {
          calendar: null,
          exceptions: [],
          color: '',
          label: 'A',
          diff: {
            kind: 'changed',
            formatting: false,
            runs: ['20260101'],
            stopped: ['20260102'],
          },
        },
      ],
      ['B', { calendar: null, exceptions: [], color: '', label: 'B' }],
    ]);
    const marks = tl.serviceDayMarks(data);
    expect(marks.get('20260101')?.get('A')).toBe('runs');
    expect(marks.get('20260102')?.get('A')).toBe('stopped');
    expect(marks.size).toBe(2);
  });
});
