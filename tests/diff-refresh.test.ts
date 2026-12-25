/**
 * With diff mode on, views wait for the summary refresh to show an edit, so
 * every edit notifies them once, after the refresh, whether it worked or not.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#cost-of-an-edit
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorFeed } from '../src/feed/editor-feed';
import { DiffController } from '../src/modules/diff-controller';
import type { PageStateManager } from '../src/modules/page-state-manager';

vi.mock('../src/feed/feed-loader', () => ({ buildReference: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

/** Any property is a no-op method that returns nothing. */
function element(): unknown {
  return new Proxy(
    { classList: { toggle: () => {} } } as Record<string, unknown>,
    {
      get: (at, name: string) => at[name] ?? (() => undefined),
      set: () => true,
    }
  );
}

describe('diff summary refresh', () => {
  it('notifies once per edit, a failed refresh included', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('window', {
      location: { hash: '#diff=1' },
      addEventListener: () => {},
    });
    vi.stubGlobal('document', {
      getElementById: () => null,
      createElement: element,
    });
    let edit = () => {};
    const diffSummary = vi.fn(async () => ({}));
    const controller = new DiffController(
      {
        isOpen: true,
        feedGeneration: 1,
        persistence: 'indexeddb',
        referenceLabel: null,
        openReference: async () => ({}),
        diffSummary,
        onFeedReplaced: () => {},
        onEdit: (listener: () => void) => {
          edit = listener;
        },
      } as unknown as EditorFeed,
      {
        getFeedParams: () => ({}),
        setFeedParams: () => {},
      } as unknown as PageStateManager,
      async () => null
    );
    controller.initialize();
    await vi.waitFor(() => expect(controller.enabled).toBe(true));

    const changed = vi.fn();
    controller.onChange(changed);
    edit();
    expect(changed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));

    diffSummary.mockRejectedValueOnce(new Error('worker gone'));
    edit();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
    expect(error).toHaveBeenCalled();
  });
});
