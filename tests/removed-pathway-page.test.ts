/**
 * The page of a removed pathway switches to the other row of its connection when
 * that is removed too, as the list "At this place" of web-common takes for
 * granted: it opens such a connection without asking. A row that is still live is
 * no choice there.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPageStateManager } from '../src/modules/page-state-manager';
import {
  installRemovedEntityView,
  renderRemovedEntity,
} from '../src/modules/removed-entity-view';

type Row = Record<string, string>;

const way = (
  pathway_id: string,
  from: string,
  to: string,
  mode = '5'
): Row => ({
  pathway_id,
  from_stop_id: from,
  to_stop_id: to,
  pathway_mode: mode,
  is_bidirectional: '0',
});
const REMOVED: Record<string, Row[]> = {
  pathways: [
    way('down', 'b', 'a'),
    way('up', 'a', 'b'),
    way('half', 'b', 'c'),
    way('esc-up', 'a', 'b', '4'),
    way('esc-down', 'b', 'a', '4'),
  ],
  stops: [{ stop_id: 'a', stop_name: 'Street' }],
};
const LIVE: Row[] = [{ stop_id: 'b', stop_name: 'Tracks' }];

vi.mock('../src/modules/page-diff', () => ({
  pageDiffOn: () => true,
  guardDiffRead: (read: Promise<unknown>) => read,
  removedEntities: async (table: string) =>
    REMOVED[table].map((row) => ({ key: Object.values(row)[0], row })),
}));

let click: (event: unknown) => void;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal('document', {
    addEventListener: (_: string, listener: typeof click) => {
      click = listener;
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the page of a removed pathway', () => {
  it('switches between two removed directions only', async () => {
    installRemovedEntityView({
      feed: {
        diffEntity: async (_: string, key: string) => ({
          key,
          kind: 'removed',
          reference: REMOVED.pathways.find((row) => row.pathway_id === key),
        }),
        diffRevert: async () => null,
        byKeys: async (_: string, keys: string[]) =>
          keys.map((key) => LIVE.find((row) => row.stop_id === key) ?? null),
      },
      diff: {},
    } as unknown as Parameters<typeof installRemovedEntityView>[0]);
    const targets = async (key: string) =>
      (await renderRemovedEntity('pathways', key)).match(
        /(?<=data-removed-pathway=")[^"]+/g
      );

    expect(await targets('up')).toEqual(['down']);
    expect(await targets('down')).toEqual(['up']);
    expect(await targets('half')).toBeNull();
    expect(await targets('esc-up')).toBeNull();
    const page = await renderRemovedEntity('pathways', 'up');
    expect(page).toContain('To Street');
    expect(page).toContain('To Tracks');

    const navigateTo = vi
      .spyOn(getPageStateManager(), 'navigateTo')
      .mockResolvedValue(undefined);
    const button = { getAttribute: () => 'down' };
    click({
      target: {
        closest: (selector: string) =>
          selector === '[data-removed-pathway]' ? button : null,
      },
    });
    expect(navigateTo).toHaveBeenCalledWith({
      type: 'removed',
      table: 'pathways',
      key: 'down',
    });
  });
});
