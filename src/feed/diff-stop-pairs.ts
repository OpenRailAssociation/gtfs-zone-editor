/**
 * Row pairing for the stop_times diff of one trip, by the order of its stops.
 *
 * Rows at the same stop (its id read through the rename map) pair first, in
 * order, as many as possible: a longest common subsequence, so a trip
 * renumbered, or with a stop inserted or taken out, still compares each stop
 * with itself. Where a repeated stop leaves a choice, equal times decide,
 * then an equal number, then the earlier row. The rows left between two such
 * pairs pair on their stop_sequence compared as a number (a stop replaced by
 * another), and any other row is removed or added.
 */

import type { Row } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { canonFor } from './diff-cells';
import type { RowPair } from './diff-groups';

const TABLE = 'stop_times';
const TIME_COLS = [
  'arrival_time',
  'departure_time',
  'start_pickup_drop_off_window',
  'end_pickup_drop_off_window',
];
const REF_COLS = ['stop_id', 'location_group_id', 'location_id'];
/** The bonus of a pair with equal times; an equal number adds 1. */
const TIMES_BONUS = 2;
/** More cells than this pair on their numbers alone: 4000 x 4000 rows. */
const MAX_CELLS = 16_000_000;

const canonSeq = canonFor(TABLE, 'stop_sequence')!;
const canonTime = canonFor(TABLE, 'arrival_time')!;

interface Stop {
  row: Row;
  /** What the row serves, '' for nothing. */
  ref: string;
  sequence: string;
  /** Its times as seconds, '' when it has none. */
  times: string;
}

function stopsOf(rows: Row[], renames: ReadonlyMap<string, string>): Stop[] {
  const order = rows.map((row) => {
    const sequence = canonSeq(row.stop_sequence ?? '');
    const n = sequence === '' ? NaN : Number(sequence);
    return { row, sequence, at: Number.isFinite(n) ? n : Infinity };
  });
  // `|| 0`: Infinity - Infinity is NaN.
  order.sort((x, y) => x.at - y.at || 0);
  return order.map(({ row, sequence }) => {
    const col = REF_COLS.find((c) => row[c]);
    const id = col ? row[col] : '';
    const times = TIME_COLS.map((c) => canonTime(row[c] ?? ''));
    return {
      row,
      ref: col ? `${col}=${(col === 'stop_id' && renames.get(id)) || id}` : '',
      sequence,
      times: times.some((v) => v !== '') ? times.join() : '',
    };
  });
}

/** Rows whose number an earlier row of the trip has. */
function repeatsIn(stops: Stop[]): number {
  return stops.length - new Set(stops.map((s) => s.sequence)).size;
}

function bonus(a: Stop, b: Stop): number {
  return (
    (a.times !== '' && a.times === b.times ? TIMES_BONUS : 0) +
    (a.sequence === b.sequence ? 1 : 0)
  );
}

function sameStop(a: Stop, b: Stop): boolean {
  return a.ref !== '' && a.ref === b.ref;
}

function identical(a: Stop, b: Stop): boolean {
  return sameStop(a, b) && a.times === b.times && a.sequence === b.sequence;
}

/** Index pairs at the same stop, ascending on both sides. */
function pairSameStops(a: Stop[], b: Stop[]): [number, number][] {
  if (a.length === b.length && a.every((s, i) => sameStop(s, b[i]))) {
    return a.map((_, i) => [i, i]);
  }
  // An identical row at either end is in a best pairing, so only the middle
  // needs the table.
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && identical(a[start], b[start])) {
    start++;
  }
  while (endA > start && endB > start && identical(a[endA - 1], b[endB - 1])) {
    endA--;
    endB--;
  }
  const out: [number, number][] = [];
  for (let i = 0; i < start; i++) {
    out.push([i, i]);
  }
  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_CELLS) {
    console.warn(
      `[FeedDiff] trip ${a[0].row.trip_id}: ${n} x ${m} differing rows are too many to align by stop, pairing on stop_sequence`
    );
  } else if (n > 0 && m > 0) {
    // best[i * w + k]: the best score of a's rows from i with b's from k.
    // One pair outweighs every bonus together.
    const pairScore = (TIMES_BONUS + 1) * Math.min(n, m) + 1;
    const w = m + 1;
    const best = new Int32Array((n + 1) * w);
    const taking = (i: number, k: number) =>
      sameStop(a[start + i], b[start + k])
        ? pairScore +
          bonus(a[start + i], b[start + k]) +
          best[(i + 1) * w + k + 1]
        : -1;
    for (let i = n - 1; i >= 0; i--) {
      for (let k = m - 1; k >= 0; k--) {
        best[i * w + k] = Math.max(
          taking(i, k),
          best[(i + 1) * w + k],
          best[i * w + k + 1]
        );
      }
    }
    let i = 0;
    let k = 0;
    while (i < n && k < m) {
      const score = best[i * w + k];
      if (taking(i, k) === score) {
        out.push([start + i++, start + k++]);
      } else if (best[(i + 1) * w + k] === score) {
        i++;
      } else {
        k++;
      }
    }
  }
  for (let i = 0; endA + i < a.length; i++) {
    out.push([endA + i, endB + i]);
  }
  return out;
}

/** Pair the rows between two same-stop pairs, on equal numbers, in order. */
function pairLeftovers(a: Stop[], b: Stop[]): RowPair[] {
  const out: RowPair[] = [];
  let k = 0;
  const flushTo = (end: number) => {
    while (k < end) {
      out.push({ reference: null, live: b[k++].row });
    }
  };
  for (const stop of a) {
    const at = b.findIndex(
      (other, i) => i >= k && other.sequence === stop.sequence
    );
    if (at >= 0) {
      flushTo(at);
      out.push({ reference: stop.row, live: b[k++].row });
      continue;
    }
    while (k < b.length && Number(b[k].sequence) < Number(stop.sequence)) {
      flushTo(k + 1);
    }
    out.push({ reference: stop.row, live: null });
  }
  flushTo(b.length);
  return out;
}

/**
 * Pair one trip's reference rows with its live rows. The pairs hold every row
 * of both sides once, each side in trip order.
 */
export function pairStopTimes(
  reference: Row[],
  live: Row[],
  stopRenames: ReadonlyMap<string, string>
): { pairs: RowPair[]; repeats: number } {
  const a = stopsOf(reference, stopRenames);
  const b = stopsOf(live, new Map());
  const pairs: RowPair[] = [];
  let i = 0;
  let k = 0;
  const ends: [number, number][] = [
    ...pairSameStops(a, b),
    [a.length, b.length],
  ];
  for (const [nextA, nextB] of ends) {
    pairs.push(...pairLeftovers(a.slice(i, nextA), b.slice(k, nextB)));
    if (nextA < a.length && nextB < b.length) {
      pairs.push({ reference: a[nextA].row, live: b[nextB].row });
    }
    i = nextA + 1;
    k = nextB + 1;
  }
  return { pairs, repeats: repeatsIn(a) + repeatsIn(b) };
}
