/** The connections drawn on the map for the transfers of one stop. */

import type { FeedRow } from '../feed/editor-feed';

export interface DrawnTransfer {
  /** The stop at the other end, or the stop itself. One connection has each. */
  other_stop_id: string;
  /** The direction a click means: the one leaving the stop where it exists. */
  from_stop_id: string;
  to_stop_id: string;
  /** Where the line starts and ends; the way of the arrow when `is_one_way`. */
  path: [string, string];
  /**
   * `suggested` is only type 0 and `impossible` only type 3. Anything else has
   * a rule to transfer by.
   */
  kind: 'suggested' | 'rule' | 'impossible';
  is_one_way: boolean;
}

/** Types 4 and 5 link two trips rather than two places. */
const LINKED_TRIP_TYPES = new Set([4, 5]);

const typeOf = (row: FeedRow): number => Number(row.transfer_type ?? 0) || 0;

/**
 * One connection per stop that `stop_id` transfers to or from. A row that says
 * the transfer is impossible counts only where no other row allows it, so a
 * pair open one way and forbidden the other is a one-way connection.
 */
export function drawnTransfers(
  stop_id: string,
  rows: readonly FeedRow[]
): DrawnTransfer[] {
  const byOther = new Map<string, FeedRow[]>();
  for (const row of rows) {
    const from = row.from_stop_id ?? '';
    const to = row.to_stop_id ?? '';
    if (
      LINKED_TRIP_TYPES.has(typeOf(row)) ||
      (from !== stop_id && to !== stop_id)
    ) {
      continue;
    }
    const other = from === stop_id ? to : from;
    byOther.set(other, [...(byOther.get(other) ?? []), row]);
  }

  return [...byOther].map(([other, all]) => {
    const isOut = (row: FeedRow) => row.from_stop_id === stop_id;
    const allowed = all.filter((row) => typeOf(row) !== 3);
    const drawn = allowed.length > 0 ? allowed : all;
    const out: [string, string] = [stop_id, other];
    const back: [string, string] = [other, stop_id];
    const [from_stop_id, to_stop_id] = all.some(isOut) ? out : back;
    return {
      other_stop_id: other,
      from_stop_id,
      to_stop_id,
      path: drawn.some(isOut) ? out : back,
      kind:
        allowed.length === 0
          ? 'impossible'
          : allowed.every((row) => typeOf(row) === 0)
            ? 'suggested'
            : 'rule',
      is_one_way:
        other !== stop_id && (drawn.every(isOut) || !drawn.some(isOut)),
    };
  });
}
