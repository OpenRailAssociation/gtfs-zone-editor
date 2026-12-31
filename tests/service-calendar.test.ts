/**
 * Service calendar reads: the reference side holds a renamed service under
 * its live id; `EditorFeed.serviceCalendar` reads each side once until an
 * edit, an undo or a reference swap can change it; and the holiday region is
 * kept in the feed state, never in the exported feed.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { describe, expect, it } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { StoreContext } from 'gtfs-zone-web-common/gtfs/store/store-worker-core';
import { dayOf } from '../src/feed/diff-calendars';
import { EditorFeed } from '../src/feed/editor-feed';
import type { FeedClient } from '../src/feed/feed-boot';
import { FeedDiff } from '../src/feed/feed-diff';
import { feedWorkerApi } from '../src/feed/feed-worker-api';
import { updateOp } from '../src/feed/patch-build';
import { readServiceCalendar } from '../src/feed/service-calendar';
import { ServiceDatesBuilder } from '../src/utils/service-calendar';
import { serviceDays } from '../src/utils/service-day-changes';
import { importZip, readZip, zipCsvs } from './feed-io';

function feed(service: string): Uint8Array {
  return zipCsvs({
    agency:
      'agency_id,agency_name,agency_url,agency_timezone\nA,Agency,https://example.com,Europe/Zurich\n',
    routes: 'route_id,agency_id,route_short_name,route_type\nR1,A,1,3\n',
    calendar: `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n${service},1,1,1,1,1,0,0,20260101,20261231\n`,
    calendar_dates: `service_id,date,exception_type\n${service},20260103,1\n${service},20260105,2\nX,20260106,1\n`,
    trips: `route_id,service_id,trip_id\nR1,${service},T1\nR1,${service},T2\n`,
  });
}

const storeOf = async (service: string): Promise<FeedStore> =>
  (await importZip(feed(service))).store;

describe('readServiceCalendar', () => {
  it('reads dates and trip counts, services without a calendar row too', async () => {
    const { services, trips } = readServiceCalendar(await storeOf('WD'));
    expect([...services.keys()]).toEqual(['WD', 'X']);
    expect(services.get('WD')).toEqual({
      first: dayOf('20260101'),
      last: dayOf('20261231'),
      weekdays: [true, true, true, true, true, false, false],
      added: new Set([dayOf('20260103')]),
      removed: new Set([dayOf('20260105')]),
    });
    expect(services.get('X')).toMatchObject({ first: 0, last: -1 });
    expect(trips).toEqual(new Map([['WD', 2]]));
  });

  it('reads no day from a date that does not exist, nor from a bad range', () => {
    const builder = new ServiceDatesBuilder();
    const week = ['1', '1', '1', '1', '1', '1', '1'];
    builder.addCalendar('REVERSED', '20260131', '20260101', week);
    builder.addCalendar('BAD', '20260101', '20261301', week);
    builder.addException('BAD', '20260231', '1');
    builder.addException('BAD', '2026-03-01', '1');
    for (const id of ['REVERSED', 'BAD']) {
      expect(serviceDays(builder.services.get(id)!)).toEqual([]);
    }
    expect(builder.skipped).toBe(3);
  });

  it('keeps the first exception of a date', () => {
    const builder = new ServiceDatesBuilder();
    builder.addException('S', '20260103', '1');
    builder.addException('S', '20260103', '2');
    expect(serviceDays(builder.services.get('S')!)).toEqual([
      dayOf('20260103'),
    ]);
  });

  it('stops at 2199 for an end date that means none', () => {
    const builder = new ServiceDatesBuilder();
    builder.addCalendar('S', '20260101', '99991231', ['1']);
    expect(builder.services.get('S')).toMatchObject({
      first: dayOf('20260101'),
      last: dayOf('21991231'),
    });
  });

  it('gives a renamed service of the reference its live id', async () => {
    const reference = await storeOf('OLD');
    const live = await storeOf('NEW');
    const renames = FeedDiff.compute(reference, live).liveServiceIds;
    expect(readServiceCalendar(reference, renames)).toEqual(
      readServiceCalendar(live)
    );
  });
});

/** A client that numbers its `serviceCalendar` replies. */
class FakeClient extends EventTarget {
  readonly mirror = new Map();
  readonly reads: string[] = [];
  failNext = false;

  async call(method: string, ...args: unknown[]): Promise<unknown> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('worker failed');
    }
    switch (method) {
      case 'serviceCalendar':
        this.reads.push(args[0] as string);
        return { read: this.reads.length };
      case 'undo':
        return { versions: {}, renames: [], tables: ['trips'], files: [] };
      case 'edit':
        return {};
      default:
        return null;
    }
  }

  release(): void {}
}

async function adopted(): Promise<{ feed: EditorFeed; client: FakeClient }> {
  const editor = new EditorFeed();
  const client = new FakeClient();
  await editor.adopt(
    client as unknown as FeedClient,
    { currentVersion: 0, headVersion: 0 } as Parameters<EditorFeed['adopt']>[1],
    'session'
  );
  return { feed: editor, client };
}

const editStop = (editor: EditorFeed): Promise<boolean> =>
  editor.apply([
    updateOp(
      'stops',
      { stop_id: '1', stop_name: 'One' },
      { stop_id: '1', stop_name: 'Two' }
    ),
  ]);

describe('EditorFeed.serviceCalendar', () => {
  it('reads each side once', async () => {
    const { feed: editor, client } = await adopted();
    const first = await editor.serviceCalendar();
    expect(await editor.serviceCalendar('live')).toBe(first);
    await editor.serviceCalendar('reference');
    await editor.serviceCalendar('reference');
    expect(client.reads).toEqual(['live', 'reference']);
  });

  it('reads the live side again after an undo of its tables', async () => {
    const { feed: editor, client } = await adopted();
    await editor.serviceCalendar();
    await editor.undo();
    await editor.serviceCalendar();
    expect(client.reads).toEqual(['live', 'live']);
  });

  it('reads only the reference again after an edit elsewhere', async () => {
    const { feed: editor, client } = await adopted();
    await editor.serviceCalendar();
    await editor.serviceCalendar('reference');
    await editStop(editor);
    await editor.serviceCalendar();
    await editor.serviceCalendar('reference');
    expect(client.reads).toEqual(['live', 'reference', 'reference']);
  });

  it('reads the reference again after it closes or opens', async () => {
    const { feed: editor, client } = await adopted();
    await editor.serviceCalendar('reference');
    await editor.closeReference();
    await editor.serviceCalendar('reference');
    await editor.openReference();
    await editor.serviceCalendar('reference');
    expect(client.reads).toHaveLength(3);
  });

  it('keeps neither a failed read nor one made during a failed edit', async () => {
    const { feed: editor, client } = await adopted();
    client.failNext = true;
    await expect(editor.serviceCalendar()).rejects.toThrow('worker failed');
    await editor.serviceCalendar();
    expect(client.reads).toEqual(['live']);
    client.failNext = true;
    await expect(editStop(editor)).rejects.toThrow('worker failed');
    await editor.serviceCalendar();
    expect(client.reads).toEqual(['live', 'live']);
  });
});

describe('holiday region', () => {
  it('is in the feed state and not in the export', async () => {
    let store = await storeOf('WD');
    const api = feedWorkerApi({
      store: () => store,
      stream: () => ({}) as ReturnType<StoreContext['stream']>,
      replaceStore: (next) => {
        store = next;
      },
    });
    await api.commitImport('Test', { url: null, modified: null });
    expect(api.state().holidayRegion).toBeNull();
    const exported = async () => {
      for (;;) {
        const step = api.exportStep();
        if (step.done) {
          return readZip(new Uint8Array(await step.zip.arrayBuffer()));
        }
      }
    };
    const before = await exported();
    await api.setHolidayRegion({ country: 'CH', state: 'ZH' });
    expect(api.state().holidayRegion).toEqual({ country: 'CH', state: 'ZH' });
    expect(await exported()).toEqual(before);
    expect(api.versions().head).toBe(0);
  });
});
