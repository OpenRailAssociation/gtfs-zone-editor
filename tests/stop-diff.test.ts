/**
 * A station's page lists the children it lost (ADR 0001: nothing hidden):
 * a removed stop counts as a child when its reference row named the station
 * as `parent_station`, and its row is struck and marked removed, never a
 * live stop row a click would open. A child moved to another parent is
 * listed the same way on its old parent, linking to its live page.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { describe, expect, it } from 'vitest';
import type { DiffEntity } from '../src/feed/feed-diff';
import { STOP_REF_ROW } from '../src/utils/entity-references';
import {
  movedChildStops,
  removedChildStops,
  renderRemovedStopRow,
} from '../src/utils/stop-diff';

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

const P1 = removed('P1', {
  stop_id: 'P1',
  stop_name: 'Platform 1',
  parent_station: 'ST',
  location_type: '0',
});
const P2 = removed('P2', { stop_id: 'P2', parent_station: 'OTHER' });

describe('removedChildStops', () => {
  it('keeps removed stops whose reference parent is the stop', () => {
    const rows = [P1, P2].map((e) => ({ key: e.key, row: e.reference! }));
    expect(removedChildStops(rows, 'ST')).toEqual([
      { key: 'P1', reference: P1.reference },
    ]);
  });
});

describe('renderRemovedStopRow', () => {
  it('strikes the reference label and marks it removed', () => {
    const html = renderRemovedStopRow({
      key: 'P1',
      reference: P1.reference as Record<string, string>,
    });
    expect(html).toContain('data-diff-removed="P1"');
    expect(html).toContain('data-diff-dot="removed"');
    expect(html).toMatch(/line-through[^>]*>.*Platform 1/);
    expect(html).not.toContain(STOP_REF_ROW);
  });
});

describe('movedChildStops', () => {
  const moved = (key: string, from: string, to: string) => ({
    key,
    reference: { stop_id: key, parent_station: from, location_type: '0' },
    live: { stop_id: key, parent_station: to, location_type: '0' },
  });
  const label = (id: string) => `Station ${id}`;

  it('keeps stops that left the parent, naming the new one', () => {
    expect(movedChildStops([moved('P1', 'ST', 'NEW')], 'ST', label)).toEqual([
      {
        key: 'P1',
        reference: moved('P1', 'ST', 'NEW').reference,
        movedTo: 'Station NEW',
      },
    ]);
  });

  it('gives an empty movedTo when the stop has no parent now', () => {
    expect(movedChildStops([moved('P1', 'ST', '')], 'ST', label)[0]).toEqual(
      expect.objectContaining({ movedTo: '' })
    );
  });

  it('skips stops that arrived at or never belonged to the parent', () => {
    expect(
      movedChildStops(
        [moved('P1', 'OLD', 'ST'), moved('P2', 'A', 'B')],
        'ST',
        label
      )
    ).toEqual([]);
  });
});

describe('renderRemovedStopRow for a moved stop', () => {
  it('strikes the old row, says where it went and links its live page', () => {
    const html = renderRemovedStopRow({
      key: 'P1',
      reference: P1.reference as Record<string, string>,
      movedTo: 'Central',
    });
    expect(html).toContain('data-diff-moved="P1"');
    expect(html).not.toContain('data-diff-removed');
    expect(html).toContain('data-diff-dot="removed"');
    expect(html).toMatch(/line-through[^>]*>.*Platform 1/);
    expect(html).toContain('Moved to Central');
    expect(html).toContain('href="#stop=P1"');
  });
});
