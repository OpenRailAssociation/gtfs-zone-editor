/**
 * An edit changes as few `stop_sequence` values as it can: kept values stay
 * as written, an inserted stop takes a free number between its neighbours and
 * shifts rows only up to the next gap, and only a trip whose values are not
 * strictly ascending non-negative integers is numbered again from 0.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#stop-sequence-numbers
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  adoptSequences,
  insertSequence,
  keepSequences,
} from '../src/utils/stop-sequence';

describe('keepSequences', () => {
  it('keeps gaps, a first number other than 0 and zero padding', () => {
    expect(keepSequences(['01', '5', '70'])).toEqual(['01', '5', '70']);
  });

  it.each([
    ['a duplicate', ['1', '1', '2']],
    ['a padded duplicate', ['1', '01']],
    ['a negative', ['-1', '2']],
    ['a non-number', ['1', 'x']],
    ['an empty value', ['', '2']],
    ['a decimal', ['1', '1.5']],
    ['a descending pair', ['3', '2']],
  ])('numbers again from 0 with %s', (_, sequences) => {
    expect(keepSequences(sequences)).toEqual(sequences.map((_v, i) => `${i}`));
  });
});

describe('insertSequence', () => {
  it.each([
    [['10', '20'], 1, ['10', '15', '20']],
    [['1', '3'], 1, ['1', '2', '3']],
    // No gap: only the rows up to the next one shift.
    [['1', '2', '3', '7'], 1, ['1', '2', '3', '4', '7']],
    [['1', '2', '5', '6'], 1, ['1', '2', '3', '5', '6']],
    [['0', '1', '2'], 1, ['0', '1', '2', '3']],
    // Appending goes on with the trip's step.
    [['1', '2', '3'], 3, ['1', '2', '3', '4']],
    [['10', '20', '30'], 3, ['10', '20', '30', '40']],
    [['10', '20', '25'], 3, ['10', '20', '25', '26']],
    [['5'], 1, ['5', '6']],
    [[], 0, ['0']],
    // Before the first.
    [['1', '2'], 0, ['0', '1', '2']],
    [['10', '20'], 0, ['5', '10', '20']],
    [['0', '1', '5'], 0, ['0', '1', '2', '5']],
    [['0', '10'], 0, ['0', '1', '10']],
    [['1', '1'], 1, ['0', '1', '2']],
  ])('%j at %i gives %j', (sequences, slot, expected) => {
    expect(insertSequence(sequences, slot)).toEqual(expected);
  });

  it('takes the wanted number only where it fits', () => {
    expect(insertSequence(['1', '5'], 1, '4')).toEqual(['1', '4', '5']);
    expect(insertSequence(['1', '5'], 1, '5')).toEqual(['1', '3', '5']);
    expect(insertSequence(['1', '5'], 1, 'x')).toEqual(['1', '3', '5']);
  });

  it('always gives ascending numbers and moves only one run of rows', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.nat(30), { maxLength: 12 }),
        fc.nat(),
        (numbers, at) => {
          const before = numbers.sort((a, b) => a - b).map(String);
          const slot = at % (before.length + 1);
          const after = insertSequence(before, slot);
          expect(keepSequences(after)).toEqual(after);
          expect(new Set(after).size).toBe(before.length + 1);
          expect(after.slice(0, slot)).toEqual(before.slice(0, slot));
          const moved = before
            .slice(slot)
            .map((s, i) => Number(after[slot + 1 + i]) - Number(s));
          const settled = moved.indexOf(0);
          expect(moved.every((d) => d === 0 || d === 1)).toBe(true);
          expect(
            settled < 0 || moved.slice(settled).every((d) => d === 0)
          ).toBe(true);
        }
      )
    );
  });
});

describe('adoptSequences', () => {
  it('moves a run of rows together, up or down', () => {
    const up = new Map([
      [0, '1'],
      [1, '2'],
      [2, '3'],
    ]);
    expect(adoptSequences(['0', '1', '2'], up)).toEqual(['1', '2', '3']);
    const down = new Map([
      [0, '0'],
      [1, '1'],
    ]);
    expect(adoptSequences(['1', '2'], down)).toEqual(['0', '1']);
  });

  it('leaves a number that would collide or change the order', () => {
    expect(adoptSequences(['1', '2', '3'], new Map([[2, '2']]))).toEqual([
      '1',
      '2',
      '3',
    ]);
  });
});
