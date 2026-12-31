/**
 * Diff mode state: `diff=1` rides in the feed half of the hash, `labels=1`
 * only beside it, and both survive a round trip next to any page state, the summary totals add up every table,
 * a reference that did not load is named by why (full disk, out of memory,
 * anything else), the banner names the reference (the import when none is
 * chosen) and offers "Back to the import" only while one is, and a built
 * reference is recorded right after its build.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { describe, expect, it } from 'vitest';
import { PageStateManager } from 'gtfs-zone-web-common/ui/page-state-manager';
import type { DiffCounts } from '../src/feed/feed-diff';
import {
  MEMORY_MESSAGE,
  NO_IMPORT_MESSAGE,
  QUOTA_MESSAGE,
} from '../src/feed/quota';
import { t } from '../src/i18n/messages';
import type { PageState } from '../src/types/page-state';
import { pageStateCodec } from '../src/utils/page-state-codec';
import {
  diffInParams,
  diffLoadError,
  diffTotals,
  labelsInParams,
  referenceActions,
  referenceDisplayLabel,
  swapReference,
  urlHost,
  withDiffParams,
} from '../src/utils/diff-mode';

/** The full hash for a state with diff mode on or off, read back. */
function roundTrip(
  state: PageState,
  on: boolean,
  labels = false
): { state: PageState; diff: boolean; labels: boolean } {
  const manager = new PageStateManager<PageState>({ codec: pageStateCodec });
  manager.setFeedParams(
    withDiffParams(manager.getFeedParams(), on, labels),
    false
  );
  const params = new URLSearchParams(manager.buildHash(state));
  return {
    state: pageStateCodec.fromParams(params),
    diff: diffInParams(params),
    labels: labelsInParams(params),
  };
}

function counts(partial: Partial<DiffCounts>): DiffCounts {
  return {
    added: 0,
    removed: 0,
    changed: 0,
    formatting: 0,
    renamed: 0,
    addedColumns: [],
    removedColumns: [],
    ...partial,
  };
}

describe('diff=1 in the hash', () => {
  it('round trips on home', () => {
    const home: PageState = { type: 'home' };
    expect(roundTrip(home, true)).toEqual({
      state: home,
      diff: true,
      labels: false,
    });
  });

  it('round trips beside a page and a modal', () => {
    const state: PageState = {
      type: 'stop',
      stop_id: 'S1',
      modal: { type: 'check', table: 'stops.txt' },
    };
    expect(roundTrip(state, true, true)).toEqual({
      state,
      diff: true,
      labels: true,
    });
  });

  it('is absent when diff mode is off', () => {
    const state: PageState = { type: 'route', route_id: 'R1' };
    expect(roundTrip(state, false)).toEqual({
      state,
      diff: false,
      labels: false,
    });
  });

  it('keeps the other feed params when toggled', () => {
    const on = withDiffParams({ other: 'x' }, true, true);
    expect(on).toEqual({ other: 'x', diff: '1', labels: '1' });
    expect(withDiffParams(on, true, false)).toEqual({ other: 'x', diff: '1' });
    expect(withDiffParams(on, false, true)).toEqual({ other: 'x' });
  });

  it('reads labels=1 only beside diff=1', () => {
    expect(labelsInParams(new URLSearchParams('diff=1&labels=1'))).toBe(true);
    expect(labelsInParams(new URLSearchParams('labels=1'))).toBe(false);
    expect(labelsInParams(new URLSearchParams('diff=1&labels=0'))).toBe(false);
    expect(labelsInParams(new URLSearchParams('diff=1'))).toBe(false);
  });

  it('reads only diff=1 as on', () => {
    expect(diffInParams(new URLSearchParams('diff=0'))).toBe(false);
    expect(diffInParams(new URLSearchParams('diff='))).toBe(false);
    expect(diffInParams(new URLSearchParams(''))).toBe(false);
  });
});

describe('diffTotals', () => {
  it('adds every table', () => {
    const totals = diffTotals({
      stops: counts({ added: 2, changed: 3, formatting: 1 }),
      trips: counts({ removed: 4, changed: 1, renamed: 1 }),
      stop_times: counts({ changed: 5 }),
    });
    expect(totals).toEqual({
      added: 2,
      removed: 4,
      changed: 9,
      formatting: 1,
      total: 15,
    });
  });

  it('is zero for an empty summary', () => {
    expect(diffTotals({}).total).toBe(0);
  });
});

describe('diffLoadError', () => {
  it('names a full disk', () => {
    const err = new Error(QUOTA_MESSAGE);
    expect(diffLoadError(err)).toEqual({
      reason: 'quota',
      message: t('parse.quotaFull'),
    });
  });

  it('names out of memory, from the worker or as a RangeError', () => {
    const memory = { reason: 'memory', message: t('diff.outOfMemory') };
    expect(diffLoadError(new Error(MEMORY_MESSAGE))).toEqual(memory);
    expect(diffLoadError(new RangeError('Invalid array length'))).toEqual(
      memory
    );
  });

  it('says what to do when the import was not kept', () => {
    expect(diffLoadError(new Error(NO_IMPORT_MESSAGE))).toEqual({
      reason: 'noImport',
      message: t('diff.importNotKept'),
    });
  });

  it('passes anything else through', () => {
    expect(diffLoadError(new Error('boom'))).toEqual({
      reason: 'other',
      message: t('diff.loadFailed', { message: 'boom' }),
    });
  });
});

describe('the reference in the banner', () => {
  it('is the import when none is chosen', () => {
    expect(referenceDisplayLabel(null)).toBe(t('diff.referenceImport'));
    expect(referenceDisplayLabel('Metro 2026')).toBe('Metro 2026');
  });

  it('offers Back to the import only while a reference is chosen', () => {
    expect(referenceActions('on', null, false, true)).toEqual({
      compareEnabled: true,
      backToImport: false,
    });
    expect(referenceActions('on', 'Metro 2026', false, true).backToImport).toBe(
      true
    );
    expect(
      referenceActions('on', 'Metro 2026', false, false).backToImport
    ).toBe(false);
  });

  it('disables Compare with in session mode and while loading', () => {
    expect(referenceActions('on', null, true, true).compareEnabled).toBe(false);
    expect(referenceActions('loading', null, false, true).compareEnabled).toBe(
      false
    );
  });

  it('names a URL by its host', () => {
    expect(urlHost('https://example.org/gtfs.zip')).toBe('example.org');
    expect(urlHost('not a url')).toBe('not a url');
  });
});

describe('swapReference', () => {
  function fakeFeed(calls: string[]) {
    return {
      closeReference: async () => {
        calls.push('close');
      },
      setReference: async (name: string, label: string, bytes: number) => {
        calls.push(`set ${name} ${label} ${bytes}`);
      },
    };
  }

  it('closes, builds, then records the reference straight away', async () => {
    const calls: string[] = [];
    await swapReference(fakeFeed(calls), 'Metro', async () => {
      calls.push('build');
      return { name: 'reference-x.bin', bytes: 42 };
    });
    expect(calls).toEqual(['close', 'build', 'set reference-x.bin Metro 42']);
  });

  it('records nothing when the build fails', async () => {
    const calls: string[] = [];
    await expect(
      swapReference(fakeFeed(calls), 'Metro', () =>
        Promise.reject(new Error('boom'))
      )
    ).rejects.toThrow('boom');
    expect(calls).toEqual(['close']);
  });
});
