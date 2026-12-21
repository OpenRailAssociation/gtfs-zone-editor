/**
 * Reference file: compaction and the base file sweep keep the file named by
 * `referenceName` and the chosen compare file, and deleting or evicting the
 * stored feed deletes them with the base. Swapping the compare file deletes
 * the previous one, never the import's reference, and leaves edits alone.
 * The feed database runs on fake-indexeddb, a fresh one per test. Node has no
 * OPFS, so the base files are an in-memory stand-in.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#reference-file
 */

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { StoreContext } from 'gtfs-zone-web-common/gtfs/store/store-worker-core';
import { FeedDb, storedBytes } from '../src/feed/feed-log';
import { importZip, zipCsvs } from './feed-io';

const { files } = vi.hoisted(() => ({
  /** Base file names on "disk". */
  files: new Set<string>(),
}));

vi.mock('gtfs-zone-web-common/gtfs/store/opfs-base', () => ({
  saveBaseFile: async (_store: unknown, _stream: unknown, name: string) => {
    files.add(name);
    return 1;
  },
  deleteBaseFile: async (name: string) => {
    files.delete(name);
  },
  sweepBaseFiles: async (keep: string[]) => {
    const gone = [...files].filter((f) => !keep.includes(f));
    gone.forEach((f) => files.delete(f));
    return gone;
  },
  clearBaseFiles: async () => files.clear(),
}));

const { feedWorkerApi } = await import('../src/feed/feed-worker-api');
const { deleteStoredFeed } = await import('../src/feed/feed-boot');

const FEED = zipCsvs({
  agency:
    'agency_id,agency_name,agency_url,agency_timezone\nA,Agency,https://example.com,Europe/Zurich\n',
  stops:
    'stop_id,stop_name,stop_lat,stop_lon\nS1,One,47.0,8.0\nS2,Two,47.1,8.1\n',
  routes: 'route_id,agency_id,route_short_name,route_type\nR1,A,1,3\n',
  calendar:
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\n',
  trips: 'route_id,service_id,trip_id\nR1,WD,T1\n',
  stop_times:
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S1,1\nT1,08:10:00,08:10:00,S2,2\n',
});

/** The stored feeds, read through a fresh connection. */
async function storedFeeds() {
  const db = new FeedDb();
  try {
    return await db.list();
  } finally {
    db.close();
  }
}

/** A worker context over a freshly imported store. */
async function context(): Promise<StoreContext> {
  let store: FeedStore = (await importZip(FEED)).store;
  return {
    store: () => store,
    stream: () => ({}) as ReturnType<StoreContext['stream']>,
    replaceStore: (s) => {
      store = s;
    },
  };
}

beforeEach(() => {
  files.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({}) } });
});

describe('reference file', () => {
  it('is the imported base, kept through compaction and sweeps', async () => {
    const api = feedWorkerApi(await context());
    const { state } = await api.commitImport('Test', {
      url: null,
      modified: null,
    });
    const ref = state.referenceName;
    expect(ref).not.toBe('');
    expect(ref).toBe(state.baseName);
    expect([...files]).toEqual([ref]);

    const edited = await api.editFile('notes.txt', 'one');
    expect(edited.patch).toEqual({
      op: 'file',
      name: 'notes.txt',
      before: null,
      after: 'one',
    });
    expect((await api.editFile('notes.txt', 'one')).patch).toBeNull();
    const second = await api.compact();
    expect(second).not.toBe(ref);
    expect(new Set(files)).toEqual(new Set([ref, second]));

    await api.editFile('notes.txt', 'two');
    const third = await api.compact();
    expect(new Set(files)).toEqual(new Set([ref, third]));
    const [rec] = await storedFeeds();
    expect(rec.referenceName).toBe(ref);
    expect(rec.baseName).toBe(third);
    // Each stand-in file is 1 byte: the base plus the reference.
    expect(storedBytes(rec)).toBe(2);

    // Opening the feed again sweeps files no feed keeps.
    files.add('base-stray.bin');
    const reopened = feedWorkerApi(await context());
    await reopened.open(state.id, third);
    expect(new Set(files)).toEqual(new Set([ref, third]));
  });

  it('is deleted with the stored feed', async () => {
    const api = feedWorkerApi(await context());
    const { state } = await api.commitImport('Test', {
      url: null,
      modified: null,
    });
    await api.editFile('notes.txt', 'one');
    await api.compact();
    expect(files.size).toBe(2);

    await deleteStoredFeed(state.id);
    expect(files.size).toBe(0);
    expect(await storedFeeds()).toEqual([]);
  });

  it('is deleted when an unedited feed is evicted', async () => {
    const first = feedWorkerApi(await context());
    const { state } = await first.commitImport('First', {
      url: null,
      modified: null,
    });
    // Compacting with no edits gives a second file, but no edits to keep.
    await first.compact();
    expect(files.size).toBe(2);

    const second = feedWorkerApi(await context());
    const { state: next } = await second.commitImport('Second', {
      url: null,
      modified: null,
    });
    expect([...files]).toEqual([next.baseName]);
    expect((await storedFeeds()).map((f) => f.id)).toEqual([next.id]);
    expect(next.id).not.toBe(state.id);
  });

  it('swaps the compare file without touching the import reference', async () => {
    const api = feedWorkerApi(await context());
    const { state } = await api.commitImport('Test', {
      url: null,
      modified: null,
    });
    const ref = state.referenceName;
    expect(state.compare).toBeNull();
    await api.editFile('notes.txt', 'one');

    files.add('base-cmp1.bin');
    await api.setReference('base-cmp1.bin', 'One', 1);
    let [rec] = await storedFeeds();
    expect(rec.compare).toEqual({
      name: 'base-cmp1.bin',
      label: 'One',
      bytes: 1,
    });
    expect(storedBytes(rec)).toBe(2);

    files.add('base-cmp2.bin');
    await api.setReference('base-cmp2.bin', 'Two', 1);
    expect(new Set(files)).toEqual(new Set([ref, 'base-cmp2.bin']));
    [rec] = await storedFeeds();
    expect(rec.compare?.name).toBe('base-cmp2.bin');
    expect(rec.currentVersion).toBe(1);
    expect(await api.fileText('notes.txt')).toBe('one');

    await expect(api.setReference(ref, 'Import', 1)).rejects.toThrow();
    expect(files.has(ref)).toBe(true);

    // Sweeps and compaction keep the compare file.
    const second = await api.compact();
    expect(new Set(files)).toEqual(new Set([ref, second, 'base-cmp2.bin']));
    files.add('base-stray.bin');
    const reopened = feedWorkerApi(await context());
    await reopened.open(state.id, second);
    expect(new Set(files)).toEqual(new Set([ref, second, 'base-cmp2.bin']));

    await reopened.clearReference();
    expect(new Set(files)).toEqual(new Set([ref, second]));
    [rec] = await storedFeeds();
    expect(rec.compare).toBeNull();
    expect(rec.referenceName).toBe(ref);
    expect(rec.currentVersion).toBe(1);
  });

  it('deletes the compare file with the stored feed', async () => {
    const api = feedWorkerApi(await context());
    const { state } = await api.commitImport('Test', {
      url: null,
      modified: null,
    });
    files.add('base-cmp.bin');
    await api.setReference('base-cmp.bin', 'Other', 1);
    expect(files.size).toBe(2);

    await deleteStoredFeed(state.id);
    expect(files.size).toBe(0);
  });

  it('deletes the compare file when an unedited feed is evicted', async () => {
    const first = feedWorkerApi(await context());
    await first.commitImport('First', { url: null, modified: null });
    files.add('base-cmp.bin');
    await first.setReference('base-cmp.bin', 'Other', 1);

    const second = feedWorkerApi(await context());
    const { state: next } = await second.commitImport('Second', {
      url: null,
      modified: null,
    });
    expect([...files]).toEqual([next.baseName]);
  });
});
