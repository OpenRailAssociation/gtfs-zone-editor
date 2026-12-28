/**
 * Reverting stop_times always leaves a valid trip: whatever rows or fields
 * are taken back, its numbers ascend with none used twice, each reverted
 * stop sits between the stops the reference has around it, and the diff
 * updated from the patch equals a fresh one. Reverting the whole trip gives
 * back the reference's rows exactly, numbers included, with the translations
 * naming them.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import fc from 'fast-check';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RevertRequest, RevertRow } from '../src/feed/diff-revert';
import { FeedDiff, type DiffGroupEntity } from '../src/feed/feed-diff';
import { applyPatch } from '../src/feed/patch-apply';
import { batch, touchedKeys } from '../src/feed/patch-build';
import { importZip, zipCsvs } from './feed-io';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const STOPS = ['A', 'B', 'C', 'D', 'E'];
const TRANSLATIONS =
  'table_name,field_name,language,translation,record_id,record_sub_id,field_value\n';

/** A feed of trip T from `stop@sequence@minute` tokens and `sub:text` rows. */
async function store(
  tokens: string,
  translations: string[] = []
): Promise<FeedStore> {
  const rows = tokens.split(' ').map((token) => {
    const [stop, seq, minute = '0'] = token.split('@');
    const time = `08:${minute.padStart(2, '0')}:00`;
    return `T,${stop},${seq},${time},${time}\n`;
  });
  return (
    await importZip(
      zipCsvs({
        stops: `stop_id,stop_name\n${STOPS.map((s) => `${s},Stop ${s}\n`).join('')}`,
        trips: 'route_id,service_id,trip_id\nR,S,T\n',
        stop_times: `trip_id,stop_id,stop_sequence,arrival_time,departure_time\n${rows.join('')}`,
        translations:
          TRANSLATIONS +
          translations
            .map((entry) => entry.split(':'))
            .map(
              ([sub, text]) => `stop_times,stop_headsign,fr,${text},T,${sub},\n`
            )
            .join(''),
      })
    )
  ).store;
}

function show(s: FeedStore): string {
  return s
    .stopTimesForTrip('T')
    .map((r) => `${r.stop_id}@${r.stop_sequence}`)
    .join(' ');
}

function translated(s: FeedStore): string[] {
  return s
    .rows('translations')
    .map(({ row }) => `${row.record_sub_id}:${row.translation}`)
    .sort();
}

function entity(diff: FeedDiff, live: FeedStore): DiffGroupEntity | null {
  return diff.entity(live, 'stop_times', 'T') as DiffGroupEntity | null;
}

/**
 * Rows to add and take out to turn one side into the other. A stop replaced by
 * another pairs on its number but is both, and a restored row can split it.
 */
function distance(e: DiffGroupEntity | null): number {
  const replaced = (e?.pairs ?? []).filter(
    ({ kind, changed }) => kind === 'changed' && changed.includes('stop_id')
  );
  return (e?.rows.added ?? 0) + (e?.rows.removed ?? 0) + 2 * replaced.length;
}

/** Apply a revert; the diff must follow it, and its undo, exactly. */
function revert(
  ref: FeedStore,
  live: FeedStore,
  diff: FeedDiff,
  req: Omit<RevertRequest, 'table' | 'key'> = {}
): void {
  const result = diff.revert(live, { table: 'stop_times', key: 'T', ...req })!;
  const patch = batch(result.ops, result.label);
  if (!patch) {
    return;
  }
  const state = () => ({
    rows: live.stopTimesForTrip('T'),
    translations: translated(live),
    summary: diff.summary(),
    entity: entity(diff, live),
  });
  const step = (dir: 'forward' | 'inverse') => {
    applyPatch(live, patch, dir);
    diff.update(live, touchedKeys(patch));
    const fresh = FeedDiff.compute(ref, live);
    expect(diff.summary()).toEqual(fresh.summary());
    expect(entity(diff, live)).toEqual(entity(fresh, live));
  };
  const before = state();
  step('forward');
  const after = state();
  step('inverse');
  expect(state()).toEqual(before);
  step('forward');
  expect(state()).toEqual(after);
}

async function setUp(
  reference: string,
  tokens: string,
  translations: [string[], string[]] = [[], []]
) {
  const ref = await store(reference, translations[0]);
  const live = await store(tokens, translations[1]);
  const diff = FeedDiff.compute(ref, live);
  return {
    ref,
    live,
    diff,
    revert: (rows?: RevertRow[], fields?: string[]) =>
      revert(ref, live, diff, {
        ...(rows && { rows }),
        ...(fields && { fields }),
      }),
  };
}

describe('stop_times revert', () => {
  it('takes a time back on its own stop after an insert shifted the numbers', async () => {
    const t = await setUp('A@1@0 B@2@10 C@3@20', 'A@1@0 X@2@5 B@3@11 C@4@20');
    t.revert([{ live: '3', reference: '2' }]);
    expect(show(t.live)).toBe('A@1 X@2 B@3 C@4');
    expect(t.live.stopTimesForTrip('T')[2].arrival_time).toBe('08:10:00');
    t.revert([{ live: '2' }]);
    expect(show(t.live)).toBe('A@1 B@3 C@4');
    expect(entity(t.diff, t.live)?.formatting).toBe(true);
    t.revert();
    expect(show(t.live)).toBe('A@1 B@2 C@3');
    expect(entity(t.diff, t.live)).toBeNull();
  });

  it('restores a removed stop between its neighbours, on its number when free', async () => {
    const free = await setUp('A@1 B@2 C@3', 'A@1 C@3');
    free.revert([{ reference: '2' }]);
    expect(show(free.live)).toBe('A@1 B@2 C@3');
    const gap = await setUp('A@1 B@2 C@3', 'A@10 C@20');
    gap.revert([{ reference: '2' }]);
    expect(show(gap.live)).toBe('A@10 B@15 C@20');
    const full = await setUp('A@1 B@2 C@3 D@4', 'A@0 C@1 D@2');
    full.revert([{ reference: '2' }]);
    expect(show(full.live)).toBe('A@0 B@1 C@2 D@3');
  });

  it('leaves a number that cannot be taken back alone', async () => {
    const t = await setUp('A@1 B@2', 'A@1 X@2 B@3');
    const result = t.diff.revert(t.live, {
      table: 'stop_times',
      key: 'T',
      rows: [{ live: '3', reference: '2' }],
    });
    expect(result?.ops).toEqual([]);
  });

  it('moves translations back with the rows they name', async () => {
    const t = await setUp('A@1 B@2 C@3', 'A@1 X@2 B@3 C@4', [
      ['2:b', '3:c'],
      ['2:x', '3:b', '4:c'],
    ]);
    t.revert();
    expect(translated(t.live)).toEqual(['2:b', '3:c']);
    expect(t.diff.summary()).toEqual({});
  });

  it('restores a removed stop with its translations, at its new number', async () => {
    const same = await setUp('A@1 B@2 C@3', 'A@1 C@3', [['2:b'], []]);
    same.revert([{ reference: '2' }]);
    expect(translated(same.live)).toEqual(['2:b']);
    expect(same.diff.summary()).toEqual({});

    const moved = await setUp('A@1 B@2 C@3', 'A@1 C@2', [
      ['2:b', '3:c'],
      ['2:c'],
    ]);
    moved.revert([{ reference: '2' }]);
    expect(show(moved.live)).toBe('A@1 B@2 C@3');
    expect(translated(moved.live)).toEqual(['2:b', '3:c']);

    // One left behind in live is not doubled.
    const kept = await setUp('A@1 B@2', 'A@1', [['2:b'], ['2:b']]);
    kept.revert();
    expect(translated(kept.live)).toEqual(['2:b']);
    expect(kept.diff.summary()).toEqual({});
  });

  it('removes an added stop with its translations', async () => {
    const t = await setUp('A@1 C@3', 'A@1 B@2 C@3', [['3:c'], ['2:b', '3:c']]);
    t.revert([{ live: '2' }]);
    expect(translated(t.live)).toEqual(['3:c']);
    expect(t.diff.summary()).toEqual({});
  });

  it('restores a reference that repeats a number', async () => {
    const t = await setUp('A@1 B@1 C@2', 'A@0 B@1 C@2');
    t.revert();
    expect(show(t.live)).toBe('A@1 B@1 C@2');
    expect(t.diff.summary()).toEqual({});
  });

  it('keeps repeated numbers when one of their rows is reverted', async () => {
    const t = await setUp('A@1@0 B@1@5 C@4', 'A@1@0 B@1@6 C@4');
    t.revert([{ live: '1', reference: '1' }]);
    expect(show(t.live)).toBe('A@1 B@1 C@4');
    expect(t.diff.summary()).toEqual({});
  });

  it('keeps any trip valid, and gives the reference back whole', async () => {
    const side = fc
      .array(
        fc.record({
          stop: fc.constantFrom(...STOPS),
          step: fc.integer({ min: 1, max: 3 }),
          minute: fc.nat(3),
        }),
        { minLength: 1, maxLength: 7 }
      )
      .map((rows) => {
        let seq = -1;
        return rows
          .map((r) => `${r.stop}@${(seq += r.step)}@${r.minute}`)
          .join(' ');
      });
    await fc.assert(
      fc.asyncProperty(
        side,
        side,
        fc.array(fc.record({ at: fc.nat(), fields: fc.boolean() }), {
          maxLength: 4,
        }),
        async (reference, tokens, picks) => {
          const t = await setUp(reference, tokens);
          for (const { at, fields } of picks) {
            const now = entity(t.diff, t.live);
            const differing = now?.pairs.filter((p) => p.kind !== 'unchanged');
            // An added or removed trip reverts whole only.
            if (now?.kind !== 'changed' || !differing?.length) {
              return;
            }
            const pair = differing[at % differing.length];
            t.revert(
              [
                {
                  ...(pair.live && { live: pair.live.stop_sequence }),
                  ...(pair.reference && {
                    reference: pair.reference.stop_sequence,
                  }),
                },
              ],
              fields ? ['arrival_time'] : undefined
            );
            const numbers = t.live
              .stopTimesForTrip('T')
              .map((r) => Number(r.stop_sequence));
            expect(
              numbers.every((n, i) => n >= 0 && (!i || n > numbers[i - 1]))
            ).toBe(true);
            if (!fields && pair.kind !== 'changed') {
              expect(distance(entity(t.diff, t.live))).toBeLessThan(
                distance(now)
              );
            }
          }
          if (entity(t.diff, t.live)) {
            t.revert();
          }
          expect(t.live.stopTimesForTrip('T')).toEqual(
            t.ref.stopTimesForTrip('T')
          );
          expect(t.diff.summary()).toEqual({});
        }
      ),
      {
        numRuns: 60,
        examples: [
          [
            'A@0@0 A@2@0 C@5@0 B@6@0 B@9@0',
            'A@0@0 A@1@0 A@4@0 A@6@0 C@8@0 A@9@0',
            [{ at: 4, fields: false }],
          ],
        ],
      }
    );
  }, 60_000);
});
