/**
 * The page of a pathway says whether it is one-way, and its two rows switch in
 * the same order from either. The pairs are those of web-common's
 * `gtfs/pathway-connections`.
 */
import { describe, expect, it } from 'vitest';
import { pathwayDirection } from '../src/utils/pathway-direction';

const row = (
  pathway_id: string,
  from_stop_id: string,
  to_stop_id: string,
  pathway_mode = '2',
  is_bidirectional = '0'
) => ({ pathway_id, from_stop_id, to_stop_id, pathway_mode, is_bidirectional });

describe('pathwayDirection', () => {
  it('has the same two rows in the same order from either', () => {
    const [up, down] = [row('p2', 'a', 'b'), row('p1', 'b', 'a')];
    const seen = [up, down].map((each) => pathwayDirection([up, down], each));
    expect(seen[0]).toEqual({ isTwoWay: true, rows: [down, up] });
    expect(seen[1]).toEqual(seen[0]);
  });

  it('takes a row of its own at its word', () => {
    const one = row('p1', 'a', 'b');
    const both = row('p2', 'a', 'c', '1', '1');
    expect(pathwayDirection([one, both], one)).toEqual({
      isTwoWay: false,
      rows: [],
    });
    expect(pathwayDirection([one, both], both)).toEqual({
      isTwoWay: true,
      rows: [],
    });
  });

  it('leaves two escalators beside each other one-way', () => {
    const [up, down] = [row('p1', 'a', 'b', '4'), row('p2', 'b', 'a', '4')];
    expect(pathwayDirection([up, down], up)).toEqual({
      isTwoWay: false,
      rows: [],
    });
  });
});
