/**
 * The stop_times diff compares each stop of a trip with itself: rows at the
 * same stop pair in order however the trip is numbered, a repeated stop
 * pairs with the visit it equals, a stop replaced by another pairs on its
 * number, and every row of both sides is in exactly one pair, in trip order.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import fc from 'fast-check';
import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { describe, expect, it } from 'vitest';
import { pairStopTimes } from '../src/feed/diff-stop-pairs';

/** Rows from `stop@sequence` or `stop@sequence@time` tokens. */
function trip(text: string): Row[] {
  return text
    .split(' ')
    .filter(Boolean)
    .map((token) => {
      const [stop_id, stop_sequence, time = ''] = token.split('@');
      const at = time && `08:${time}:00`;
      return { stop_id, stop_sequence, arrival_time: at, departure_time: at };
    });
}

function name(row: Row | null): string {
  return row ? `${row.stop_id}${row.stop_sequence}` : '-';
}

/** The pairs as `reference>live` tokens, `-` for a missing side. */
function pairs(
  reference: string,
  live: string,
  renames: [string, string][] = []
): string {
  return pairStopTimes(trip(reference), trip(live), new Map(renames))
    .pairs.map((p) => `${name(p.reference)}>${name(p.live)}`)
    .join(' ');
}

describe('pairStopTimes', () => {
  it('pairs a trip numbered from 0 with one numbered from 1, or with gaps', () => {
    expect(pairs('A@1 B@2 C@3', 'A@0 B@1 C@2')).toBe('A1>A0 B2>B1 C3>C2');
    expect(pairs('A@1 B@2 C@3', 'A@10 B@20 C@30')).toBe('A1>A10 B2>B20 C3>C30');
  });

  it('keeps the other stops paired around an inserted or deleted one', () => {
    expect(pairs('A@1 B@2 C@3', 'A@1 X@2 B@3 C@4')).toBe(
      'A1>A1 ->X2 B2>B3 C3>C4'
    );
    expect(pairs('A@1 B@2 C@3', 'A@0 C@1')).toBe('A1>A0 B2>- C3>C1');
    expect(pairs('A@1 B@2', 'X@0 A@1 B@2 Y@3')).toBe('->X0 A1>A1 B2>B2 ->Y3');
  });

  it('follows a renamed stop', () => {
    expect(pairs('OLD@1 B@2', 'NEW@0 B@1', [['OLD', 'NEW']])).toBe(
      'OLD1>NEW0 B2>B1'
    );
  });

  it('pairs a stop replaced by another on its number', () => {
    expect(pairs('A@1 B@2 C@3', 'A@1 X@2 C@3')).toBe('A1>A1 B2>X2 C3>C3');
    expect(pairs('A@1 B@2 C@3', 'A@0 X@1 C@2')).toBe('A1>A0 ->X1 B2>- C3>C2');
  });

  it('never pairs a leftover across a same-stop pair', () => {
    expect(pairs('X@1 B@2', 'B@0 Y@1')).toBe('X1>- B2>B0 ->Y1');
  });

  it('shows a stop moved past others as removed and added', () => {
    expect(pairs('A@1 B@2 C@3', 'B@1 C@2 A@3')).toBe('A1>- B2>B1 C3>C2 ->A3');
  });

  it('pairs a loop with the visit its times name, then its number', () => {
    const loop = 'L@1@00 B@2@10 L@3@20';
    expect(pairs(loop, 'L@0@20')).toBe('L1>- B2>- L3>L0');
    expect(pairs(loop, 'L@3@25')).toBe('L1>- B2>- L3>L3');
    expect(pairs(loop, 'L@1@00 L@3@20')).toBe('L1>L1 B2>- L3>L3');
    // Nothing tells the visits apart: the first.
    expect(pairs(loop, 'L@7@45')).toBe('L1>L7 B2>- L3>-');
  });

  it('pairs a stop served twice in a row, one visit taken out', () => {
    expect(pairs('A@1@00 A@2@05 B@3@10', 'A@1@05 B@2@10')).toBe(
      'A1>- A2>A1 B3>B2'
    );
  });

  it('tells a zone from a stop with the same id', () => {
    const zone: Row[] = [{ stop_id: '', location_id: 'A', stop_sequence: '1' }];
    const { pairs: found } = pairStopTimes(trip('A@2'), zone, new Map());
    expect(found.map((p) => [name(p.reference), !!p.live])).toEqual([
      ['-', true],
      ['A2', false],
    ]);
  });

  it('reads rows in number order and counts repeated numbers', () => {
    const { pairs: found, repeats } = pairStopTimes(
      trip('B@10 A@9'),
      trip('A@1 B@1'),
      new Map()
    );
    expect(found.map((p) => [name(p.reference), name(p.live)])).toEqual([
      ['A9', 'A1'],
      ['B10', 'B1'],
    ]);
    expect(repeats).toBe(1);
  });

  it('holds every row once, in order, with as many same-stop pairs as fit', () => {
    const side = fc
      .array(fc.constantFrom('A', 'B', 'C', 'D'), { maxLength: 8 })
      .chain((stops) =>
        fc
          .tuple(fc.nat(3), fc.integer({ min: 1, max: 4 }))
          .map(([first, step]) =>
            stops.map((s, i) => `${s}@${first + i * step}`).join(' ')
          )
      );
    /** Longest common subsequence, by plain recursion. */
    const common = (a: string[], b: string[]): number =>
      a.length === 0 || b.length === 0
        ? 0
        : a[0] === b[0]
          ? 1 + common(a.slice(1), b.slice(1))
          : Math.max(common(a.slice(1), b), common(a, b.slice(1)));
    fc.assert(
      fc.property(side, side, (x, y) => {
        const [a, b] = [trip(x), trip(y)];
        const found = pairStopTimes(a, b, new Map()).pairs;
        expect(found.map((p) => p.reference).filter((r) => r !== null)).toEqual(
          a
        );
        expect(found.map((p) => p.live).filter((r) => r !== null)).toEqual(b);
        const same = found.filter(
          (p) => p.reference && p.reference.stop_id === p.live?.stop_id
        );
        expect(same.length).toBe(
          common(
            a.map((r) => r.stop_id),
            b.map((r) => r.stop_id)
          )
        );
      })
    );
  });
});
