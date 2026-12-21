/**
 * Building a diff reference file from a picked feed: a URL or file is parsed
 * and normalised as an import, a stored feed is replayed to its current
 * edited version, and neither stores a feed or changes which feed is active.
 * A failed build leaves no file behind.
 * The feed database runs on fake-indexeddb, a fresh one per test. Node has no
 * OPFS or workers: base files are zips in memory, and the store client runs
 * the worker API in this thread.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#reference-file
 */

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { StoreContext } from 'gtfs-zone-web-common/gtfs/store/store-worker-core';
import { FeedDb } from '../src/feed/feed-log';
import { exportZip, importZip, readZip, zipCsvs } from './feed-io';

const { files, failSave } = vi.hoisted(() => ({
  /** Base files on "disk", each as an exported zip. */
  files: new Map<string, Uint8Array>(),
  failSave: { on: false },
}));

vi.mock('gtfs-zone-web-common/gtfs/store/opfs-base', () => ({
  saveBaseFile: async (store: FeedStore, _stream: unknown, name: string) => {
    files.set(name, await exportZip(store, 'files'));
    if (failSave.on) {
      throw new Error('disk gave up half way');
    }
    return files.get(name)!.length;
  },
  deleteBaseFile: async (name: string) => {
    files.delete(name);
  },
  sweepBaseFiles: async (keep: string[]) => {
    const gone = [...files.keys()].filter((f) => !keep.includes(f));
    gone.forEach((f) => files.delete(f));
    return gone;
  },
  clearBaseFiles: async () => files.clear(),
}));

vi.mock('gtfs-zone-web-common/gtfs/store/store-client', () => ({
  FeedStoreClient: {
    load: async (input: { url: string } | { file: File } | { base: string }) =>
      client(input),
  },
}));

const { feedWorkerApi } = await import('../src/feed/feed-worker-api');
const { prepareReference } = await import('../src/feed/feed-boot');

type Api = ReturnType<typeof feedWorkerApi>;

const AGENCY =
  'agency_id,agency_name,agency_url,agency_timezone\nA,Agency,https://example.com,Europe/Zurich\n';
const FEED = zipCsvs({
  agency: AGENCY,
  stops: 'stop_id,stop_name,stop_lat,stop_lon\nS1,One,47.0,8.0\n',
  routes:
    'route_id,agency_id,route_short_name,route_type,network_id\nR1,A,1,3,N1\n',
});
const OTHER = zipCsvs({
  agency: AGENCY,
  stops: 'stop_id,stop_name,stop_lat,stop_lon\nS9,Nine,47.0,8.0\n',
});

/** A worker context over a parsed zip. */
async function context(bytes: Uint8Array): Promise<StoreContext> {
  let store: FeedStore = (await importZip(bytes)).store;
  return {
    store: () => store,
    stream: () => ({}) as ReturnType<StoreContext['stream']>,
    replaceStore: (s) => {
      store = s;
    },
  };
}

const released = new Set<Api>();

/** What `FeedStoreClient.load` resolves to: the worker API, in this thread. */
async function client(
  input: { url: string } | { file: File } | { base: string }
) {
  let bytes: Uint8Array;
  if ('base' in input) {
    bytes = files.get(input.base)!;
  } else if ('file' in input) {
    bytes = new Uint8Array(await input.file.arrayBuffer());
  } else {
    bytes = FEED;
  }
  const api = feedWorkerApi(await context(bytes));
  return {
    call: (method: keyof Api, ...args: unknown[]) =>
      (api[method] as (...a: unknown[]) => unknown)(...args),
    release: () => released.add(api),
  };
}

async function activeId(): Promise<string | null> {
  const db = new FeedDb();
  try {
    return await db.activeId();
  } finally {
    db.close();
  }
}

async function storedIds(): Promise<string[]> {
  const db = new FeedDb();
  try {
    return (await db.list()).map((f) => f.id).sort();
  } finally {
    db.close();
  }
}

/** Import `bytes` as a stored feed, the way `importFeed` does. */
async function imported(bytes: Uint8Array) {
  const api = feedWorkerApi(await context(bytes));
  const { state } = await api.commitImport('Test', {
    url: null,
    modified: null,
  });
  return { api, state };
}

beforeEach(() => {
  files.clear();
  failSave.on = false;
  released.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({}) } });
});

describe('prepareReference', () => {
  it('saves a URL feed, normalised, without storing a feed', async () => {
    const { name, bytes } = await prepareReference({
      url: 'https://example.com/gtfs.zip',
    });
    expect(name).toMatch(/^reference-.+\.bin$/);
    expect([...files.keys()]).toEqual([name]);
    expect(bytes).toBe(files.get(name)!.length);
    const ref = readZip(files.get(name)!);
    expect(ref.route_networks.rows).toEqual([
      { network_id: 'N1', route_id: 'R1' },
    ]);
    expect(await storedIds()).toEqual([]);
    expect(released.size).toBe(1);
  });

  it('saves a picked file, leaving the active feed alone', async () => {
    const { state } = await imported(FEED);
    const { name } = await prepareReference({
      file: new File([OTHER as Uint8Array<ArrayBuffer>], 'other.zip'),
    });
    expect(readZip(files.get(name)!).stops.rows[0].stop_id).toBe('S9');
    expect(new Set(files.keys())).toEqual(new Set([state.baseName, name]));
    expect(await activeId()).toBe(state.id);
    expect(await storedIds()).toEqual([state.id]);
  });

  it('saves a stored feed at its edited version, not making it active', async () => {
    const first = await imported(FEED);
    await first.api.editFile('notes.txt', 'edited');
    const second = await imported(OTHER);
    expect(await activeId()).toBe(second.state.id);

    const { name } = await prepareReference({ stored: first.state.id });
    const ref = readZip(files.get(name)!);
    expect(ref.notes.rows).toEqual([]);
    expect(ref.notes.header).toEqual(['edited']);
    expect(ref.stops.rows[0].stop_id).toBe('S1');
    expect(await activeId()).toBe(second.state.id);
    expect(await storedIds()).toEqual(
      [first.state.id, second.state.id].sort()
    );
    expect(released.size).toBe(1);
  });

  it('leaves no file when the save fails', async () => {
    const { state } = await imported(FEED);
    failSave.on = true;
    await expect(prepareReference({ url: 'https://x' })).rejects.toThrow(
      'disk gave up half way'
    );
    expect([...files.keys()]).toEqual([state.baseName]);
    expect(released.size).toBe(1);
  });

  it('fails loudly on an unknown stored feed', async () => {
    await expect(prepareReference({ stored: 'nope' })).rejects.toThrow(
      'no stored feed nope'
    );
    expect(files.size).toBe(0);
  });
});

describe('saveAsReference', () => {
  it('refuses a worker with a feed bound', async () => {
    const { api } = await imported(FEED);
    await expect(api.saveAsReference('reference-x.bin')).rejects.toThrow(
      'a feed is bound'
    );
  });
});
