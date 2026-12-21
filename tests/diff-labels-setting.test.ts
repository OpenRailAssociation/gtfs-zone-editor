/**
 * Diff map labels setting: off for a user who never set it and on an
 * unknown stored value, and a set value is read back.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDiffLabels, setDiffLabels } from '../src/utils/diff-labels-setting';

describe('getDiffLabels / setDiffLabels', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is off when nothing is stored', () => {
    expect(getDiffLabels()).toBe(false);
  });

  it('is off on an unknown stored value', () => {
    store.set('gtfs-editor.diffLabels', 'yes');
    expect(getDiffLabels()).toBe(false);
  });

  it('reads back what was set', () => {
    setDiffLabels(true);
    expect(getDiffLabels()).toBe(true);
    setDiffLabels(false);
    expect(getDiffLabels()).toBe(false);
  });
});
