/**
 * Numbering rules for one trip's `stop_sequence` values, given in trip order.
 *
 * A number is an identity: stop_times rows are keyed on it and translations
 * point at it, so an edit changes as few as it can. Values that are not
 * strictly ascending non-negative integers (a duplicate, a negative or a
 * non-number) name no order to keep, so any edit numbers such a trip again
 * from 0.
 */

function asNumbers(sequences: readonly string[]): number[] | null {
  const numbers = sequences.map((s) =>
    /^\d+$/.test(s) ? Number(s) : Number.NaN
  );
  const usable = numbers.every(
    (n, i) => Number.isSafeInteger(n) && (i === 0 || n > numbers[i - 1])
  );
  return usable ? numbers : null;
}

function renumber(count: number): string[] {
  return Array.from({ length: count }, (_, i) => String(i));
}

/** The values as they are, or 0..n-1 when they are not usable. */
export function keepSequences(sequences: readonly string[]): string[] {
  return asNumbers(sequences) ? [...sequences] : renumber(sequences.length);
}

/** The step a trip numbered 10, 20, 30 goes on with; 1 without a pattern. */
function stepOf(numbers: readonly number[]): number {
  const step = numbers[1] - numbers[0];
  return numbers.length > 1 &&
    numbers.every((n, i) => i === 0 || n - numbers[i - 1] === step)
    ? step
    : 1;
}

/** Whether `value` fits between the neighbours of index `at`, exclusive. */
function fits(
  value: string,
  previous: string | undefined,
  next: string | undefined
): boolean {
  return (
    asNumbers([previous, value, next].filter((s) => s !== undefined)) !== null
  );
}

/**
 * The trip's values with one more at index `slot`: `wanted` when it fits
 * there, else a free number between the neighbours. With none free, the rows
 * after it shift by as little as reaches the next gap.
 */
export function insertSequence(
  sequences: readonly string[],
  slot: number,
  wanted?: string
): string[] {
  const numbers = asNumbers(sequences);
  if (!numbers) {
    return renumber(sequences.length + 1);
  }
  const before = sequences.slice(0, slot);
  const after = sequences.slice(slot);
  if (wanted !== undefined && fits(wanted, before.at(-1), after[0])) {
    return [...before, wanted, ...after];
  }
  let last: number;
  if (slot === 0) {
    last = Math.floor((numbers[0] ?? 0) / 2);
  } else {
    const previous = numbers[slot - 1];
    const next = numbers[slot] ?? previous + 2 * stepOf(numbers);
    last = Math.max(previous + 1, Math.floor((previous + next) / 2));
  }
  const out = [...before, String(last)];
  after.forEach((sequence, i) => {
    const number = Math.max(numbers[slot + i], last + 1);
    out.push(number === numbers[slot + i] ? sequence : String(number));
    last = number;
  });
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
