/**
 * Numbering rules for one trip's `stop_sequence` values, given in trip order.
 *
 * A number is an identity: stop_times rows are keyed on it and translations
 * point at it. Only an added stop changes any, and then as few as make it fit.
 * The values can be anything a feed holds: repeated, negative, decimal, empty
 * or text. The store sorts the last two after every number.
 */

/** The value as the store sorts it; one no whole number can follow is last. */
function orderOf(sequence: string): number {
  const n = sequence === '' ? NaN : Number(sequence);
  return Math.abs(n) < Number.MAX_SAFE_INTEGER ? n : Infinity;
}

/** The step a trip numbered 10, 20, 30 goes on with; 1 without a pattern. */
function stepOf(numbers: readonly number[]): number {
  const step = numbers[1] - numbers[0];
  return numbers.length > 1 &&
    numbers.every((n, i) => i === 0 || n - numbers[i - 1] === step)
    ? step
    : 1;
}

/** Whether `value` is valid and fits between two neighbours, exclusive. */
function fits(
  value: string,
  previous: string | undefined,
  next: string | undefined
): boolean {
  return (
    /^\d+$/.test(value) &&
    orderOf(value) < Infinity &&
    (previous === undefined || orderOf(previous) < orderOf(value)) &&
    (next === undefined || orderOf(value) < orderOf(next))
  );
}

/**
 * The trip's values with one more at index `slot`: `wanted` when it fits
 * there, else a free number between the neighbours. With none free, the rows
 * after it shift by as little as reaches the next gap. Rows before it change
 * only when they have no number to come after.
 */
export function insertSequence(
  sequences: readonly string[],
  slot: number,
  wanted?: string
): string[] {
  const before = sequences.slice(0, slot);
  const after = sequences.slice(slot);
  let last = -1;
  before.forEach((sequence, i) => {
    const number = orderOf(sequence);
    if (number === Infinity) {
      last = Math.max(0, Math.floor(last) + 1);
      before[i] = String(last);
    } else {
      last = number;
    }
  });
  if (wanted !== undefined && fits(wanted, before.at(-1), after[0])) {
    return [...before, wanted, ...after];
  }
  const following = after.length > 0 ? orderOf(after[0]) : Infinity;
  if (slot === 0) {
    last = following === Infinity ? 0 : Math.max(0, Math.floor(following / 2));
  } else {
    const next =
      following === Infinity
        ? last + 2 * stepOf(before.map(orderOf))
        : following;
    last = Math.max(0, Math.floor(last) + 1, Math.floor((last + next) / 2));
  }
  const out = [...before, String(last)];
  let shifting = true;
  for (const sequence of after) {
    shifting &&= orderOf(sequence) <= last;
    if (shifting) {
      last = Math.floor(last) + 1;
    }
    out.push(shifting ? String(last) : sequence);
  }
  return out;
}

/**
 * The trip's values with each `wanted` one taken where it fits between its
 * neighbours. Runs both ways, so a run of rows can move together.
 */
export function adoptSequences(
  sequences: readonly string[],
  wanted: ReadonlyMap<number, string>
): string[] {
  const out = [...sequences];
  const forward = [...wanted.keys()].sort((a, b) => a - b);
  for (const index of [...forward, ...forward.reverse()]) {
    const value = wanted.get(index)!;
    if (fits(value, out[index - 1], out[index + 1])) {
      out[index] = value;
    }
  }
  return out;
}
