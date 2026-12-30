/**
 * The transfers of a stop are drawn as one connection per other stop: an arrow
 * only where the connection goes one way, crossed out only where no row allows
 * it, and nothing for the types that link two trips.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#transfer-lines
 */

import { describe, expect, it } from 'vitest';
import { drawnTransfers } from '../src/utils/drawn-transfers';

const row = (
  from_stop_id: string,
  to_stop_id: string,
  transfer_type = '2'
) => ({
  from_stop_id,
  to_stop_id,
  transfer_type,
});

describe('drawnTransfers', () => {
  it('draws both directions once, and a click leaves the stop', () => {
    const drawn = drawnTransfers('A', [row('B', 'A'), row('A', 'B')]);
    expect(drawn).toEqual([
      {
        other_stop_id: 'B',
        from_stop_id: 'A',
        to_stop_id: 'B',
        path: ['A', 'B'],
        kind: 'rule',
        is_one_way: false,
      },
    ]);
  });

  it('draws a one-way connection the way it goes', () => {
    const [out, back] = drawnTransfers('A', [row('A', 'B'), row('C', 'A')]);
    expect(out).toMatchObject({ path: ['A', 'B'], is_one_way: true });
    expect(back).toMatchObject({
      from_stop_id: 'C',
      to_stop_id: 'A',
      path: ['C', 'A'],
      is_one_way: true,
    });
  });

  it('leaves out types 4 and 5, also as the way back', () => {
    const drawn = drawnTransfers('A', [
      row('A', 'B', '4'),
      row('A', 'C'),
      row('C', 'A', '5'),
    ]);
    expect(drawn.map((d) => d.other_stop_id)).toEqual(['C']);
    expect(drawn[0].is_one_way).toBe(true);
  });

  it('is suggested or impossible only when every row is', () => {
    const kindOf = (...types: string[]) =>
      drawnTransfers(
        'A',
        types.map((type, i) => (i ? row('B', 'A', type) : row('A', 'B', type)))
      )[0].kind;
    expect(kindOf('0', '')).toBe('suggested');
    expect(kindOf('0', '2')).toBe('rule');
    expect(kindOf('3', '3')).toBe('impossible');
    expect(kindOf('3', '0')).toBe('suggested');
  });

  it('points away from a direction that is impossible', () => {
    const [drawn] = drawnTransfers('A', [row('A', 'B', '3'), row('B', 'A')]);
    expect(drawn).toMatchObject({
      from_stop_id: 'A',
      to_stop_id: 'B',
      path: ['B', 'A'],
      kind: 'rule',
      is_one_way: true,
    });
  });

  it('merges rows of one pair for different routes and trips', () => {
    const drawn = drawnTransfers('A', [
      row('A', 'B'),
      { ...row('A', 'B', '1'), from_route_id: 'R' },
    ]);
    expect(drawn).toHaveLength(1);
  });

  it('has no direction for a transfer within the stop', () => {
    const [drawn] = drawnTransfers('A', [row('A', 'A')]);
    expect(drawn).toMatchObject({ other_stop_id: 'A', is_one_way: false });
  });
});
