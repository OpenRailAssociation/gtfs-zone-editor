/**
 * Added dates outside a service's own dates: added_date_outside_service_dates
 * is raised once per service with a usable calendar row, and each of its fixes
 * is one undo step. Extending leaves the set of active days as it was and no
 * exception that repeats the calendar; deleting takes away only those dates.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#check-issues
 */

import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { EditorFeed, FeedRow } from '../src/feed/editor-feed';
import { applyPatch } from '../src/feed/patch-apply';
import { batch } from '../src/feed/patch-build';
import { FeedValidator } from '../src/feed/feed-validate';
import {
  getFeedIssueGroups,
  getIssueAction,
  getServiceDateIssues,
  refreshFeedIssuesIfStale,
  setFeedIssueRevalidator,
} from '../src/modules/feed-issues';
import type { FeedPatch, SingleGTFSPatch } from '../src/types/patch';
import {
  deleteAddedOutside,
  extendToAddedDates,
} from '../src/utils/added-outside';
import { dayDate, dayNumber, serviceRuns } from '../src/utils/calendar-rules';
import { importZip, zipCsvs } from './feed-io';

const CODE = 'added_date_outside_service_dates';
const CALENDAR =
  'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date';
const WEEKDAYS = '1,1,1,1,1,0,0';
const NONE = '0,0,0,0,0,0,0';
/** Monday 2026-03-02 to Friday 2026-03-13. */
const RANGE = '20260302,20260313';

async function open(calendar: string[], dates: string[]) {
  const { store } = await importZip(
    zipCsvs({
      ...(calendar.length > 0 && {
        calendar: [CALENDAR, ...calendar].join('\n'),
      }),
      calendar_dates: ['service_id,date,exception_type', ...dates].join('\n'),
    })
  );
  return store;
}

function sweep(store: FeedStore) {
  const validator = new FeedValidator();
  for (;;) {
    const step = validator.step(store, 0, {}, 5);
    if (step.done) {
      return step.results;
    }
  }
}

const found = (store: FeedStore, code = CODE) =>
  sweep(store)
    .info.filter((message) => message.code === code)
    .map(({ entity }) => entity!);

const rowsOf = (store: FeedStore, table: string): FeedRow[] =>
  store.hasTable(table) ? store.rows(table).map(({ row }) => row) : [];

/** The parts of the feed a fix uses, over the store. */
function feedOver(store: FeedStore) {
  const patches: FeedPatch[] = [];
  const feed = {
    byKeys: async (table: string, ids: string[]) =>
      ids.map(
        (id) => rowsOf(store, table).find((r) => r.service_id === id) ?? null
      ),
    where: async (table: string, [{ in: ids }]: { in: string[] }[]) =>
      rowsOf(store, table).filter((row) => ids.includes(row.service_id)),
    apply: async (ops: (SingleGTFSPatch | null)[], label?: string) => {
      const patch = batch(ops, label)!;
      applyPatch(store, patch, 'forward');
      patches.push(patch);
      return true;
    },
  } as unknown as EditorFeed;
  return { feed, patches };
}

const runsOf = (store: FeedStore) =>
  Object.fromEntries(
    serviceRuns(rowsOf(store, 'calendar'), rowsOf(store, 'calendar_dates'))
  );

const exceptionsOf = (store: FeedStore) =>
  rowsOf(store, 'calendar_dates')
    .map((r) => `${r.service_id} ${r.date} ${r.exception_type}`)
    .sort();

const dump = (store: FeedStore) => [
  rowsOf(store, 'calendar').map((r) => `${r.start_date} ${r.end_date}`),
  exceptionsOf(store),
];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe(CODE, () => {
  it.each([
    ['before', ['S,20260227,1'], ['20260227'], '20260227 20260313'],
    ['after', ['S,20260316,1'], ['20260316'], '20260302 20260316'],
    [
      'on both sides',
      ['S,20260316,1', 'S,20260227,1', 'S,20260307,1'],
      ['20260227', '20260316'],
      '20260227 20260316',
    ],
  ])('names the added dates %s', async (_, dates, outside, after) => {
    for (const days of [WEEKDAYS, NONE]) {
      const issues = found(await open([`S,${days},${RANGE}`], dates));
      expect(issues).toMatchObject([
        {
          file: 'calendar.txt',
          id: 'S',
          concerns: { fields: [], dates: outside },
          cleanup: { after },
        },
      ]);
    }
  });

  it.each([
    ['the start and end date', [`S,${WEEKDAYS},${RANGE}`], ['20260302,1']],
    ['removed dates outside', [`S,${WEEKDAYS},${RANGE}`], ['20260401,2']],
    ['no calendar row', [], ['20260401,1']],
    ['a reversed range', [`S,${WEEKDAYS},20260313,20260302`], ['20260401,1']],
    ['no end date', [`S,${WEEKDAYS},20260302,`], ['20260401,1']],
    ['an invalid date', [`S,${WEEKDAYS},20260231,20260313`], ['20260401,1']],
  ])('is not raised for %s', async (_, calendar, dates) => {
    const store = await open(
      calendar,
      dates.map((date) => `S,${date}`)
    );
    expect(found(store)).toEqual([]);
  });
});

describe('extendToAddedDates', () => {
  it('fixes many services as one patch, which undo reverts', async () => {
    const store = await open(
      [`A,${WEEKDAYS},${RANGE}`, `B,${NONE},${RANGE}`],
      ['A,20260317,1', 'A,20260322,1', 'A,20260318,2', 'B,20260401,1']
    );
    const [before, runs] = [dump(store), runsOf(store)];
    const { feed, patches } = feedOver(store);
    expect(await extendToAddedDates(found(store), feed)).toEqual({
      services: 2,
      // Monday the 16th, Thursday the 19th and Friday the 20th.
      added: 3,
      deleted: 1,
      missing: 0,
      stale: 0,
    });
    expect(patches).toHaveLength(1);
    expect(dump(store)).toEqual([
      ['20260302 20260322', '20260302 20260401'],
      [
        'A 20260316 2',
        'A 20260318 2',
        'A 20260319 2',
        'A 20260320 2',
        'A 20260322 1',
        'B 20260401 1',
      ],
    ]);
    expect(runsOf(store)).toEqual(runs);
    expect(found(store)).toEqual([]);
    expect(found(store, 'redundant_exception')).toEqual([]);

    applyPatch(store, patches[0], 'inverse');
    expect(dump(store)).toEqual(before);
  });

  it('never changes the active days, and undo gives the rows back', async () => {
    const start = dayNumber('20260302')!;
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.boolean(), { minLength: 7, maxLength: 7 }),
        fc.nat(20),
        fc.dictionary(
          fc.integer({ min: -30, max: 50 }).map(String),
          fc.constantFrom('1', '2'),
          { maxKeys: 12 }
        ),
        async (days, length, exceptions) => {
          const store = await open(
            [
              `S,${days.map(Number)},${dayDate(start)},${dayDate(start + length)}`,
            ],
            Object.entries(exceptions).map(
              ([at, type]) => `S,${dayDate(start + Number(at))},${type}`
            )
          );
          const issues = found(store);
          const outside = Object.entries(exceptions).filter(
            ([at, type]) =>
              type === '1' && (Number(at) < 0 || Number(at) > length)
          );
          expect(issues).toHaveLength(outside.length > 0 ? 1 : 0);
          if (issues.length === 0) {
            return;
          }
          const redundant = () =>
            found(store, 'redundant_exception').flatMap(({ value }) =>
              value.split(' ')
            );
          const [before, runs, repeated] = [
            dump(store),
            runsOf(store),
            redundant(),
          ];
          const { feed, patches } = feedOver(store);
          const result = await extendToAddedDates(issues, feed);
          expect(result).toMatchObject({
            added: issues[0].cleanup!.adds,
            deleted: issues[0].cleanup!.removes,
          });
          expect(runsOf(store)).toEqual(runs);
          expect(found(store)).toEqual([]);
          expect(repeated).toEqual(expect.arrayContaining(redundant()));
          applyPatch(store, patches[0], 'inverse');
          expect(dump(store)).toEqual(before);
        }
      ),
      { numRuns: 60 }
    );
  });
});

describe('deleteAddedOutside', () => {
  it('deletes only the added dates outside, as one patch', async () => {
    const store = await open(
      [`S,${WEEKDAYS},${RANGE}`],
      ['S,20260227,1', 'S,20260307,1', 'S,20260401,1', 'S,20260402,2']
    );
    const before = dump(store);
    const { feed, patches } = feedOver(store);
    expect(await deleteAddedOutside(found(store), feed)).toMatchObject({
      services: 1,
      deleted: 2,
    });
    expect(patches).toHaveLength(1);
    expect(dump(store)).toEqual([
      ['20260302 20260313'],
      ['S 20260307 1', 'S 20260402 2'],
    ]);
    expect(found(store)).toEqual([]);
    applyPatch(store, patches[0], 'inverse');
    expect(dump(store)).toEqual(before);
  });

  it('skips a service that changed or went since the check', async () => {
    const issues = found(
      await open(
        [`S,${WEEKDAYS},${RANGE}`, `GONE,${WEEKDAYS},${RANGE}`],
        ['S,20260401,1', 'GONE,20260401,1']
      )
    );
    const { feed, patches } = feedOver(
      await open([`S,${WEEKDAYS},${RANGE}`], ['S,20260401,2'])
    );
    for (const fix of [deleteAddedOutside, extendToAddedDates]) {
      expect(await fix(issues, feed)).toMatchObject({
        services: 0,
        missing: 1,
        stale: 1,
      });
    }
    expect(patches).toEqual([]);
  });
});

describe('in Check and on the service page', () => {
  it('offers both fixes with their counts, and marks the dates', async () => {
    const results = sweep(
      await open(
        [`S,${WEEKDAYS},${RANGE}`],
        ['S,20260317,1', 'S,20260322,1', 'S,20260318,2']
      )
    );
    setFeedIssueRevalidator({
      validate: () => Promise.resolve(results),
      source: { isMirrored: () => false } as unknown as EditorFeed,
      getStalenessKey: () => 'both',
      getFeedGeneration: () => null,
    });
    await refreshFeedIssuesIfStale();
    const group = getFeedIssueGroups().find(({ code }) => code === CODE)!;
    const confirm = (action: string) =>
      getIssueAction(group, action)!.confirm(group.entities);
    expect(confirm('extend-to-added-dates')).toContain(
      'moves 1 start or end date, adds 3 exceptions and deletes 1 exception'
    );
    expect(confirm('delete-added-dates')).toContain('2 days become inactive');
    expect(
      [...getServiceDateIssues('S')]
        .filter(([, issues]) => issues.some(({ code }) => code === CODE))
        .map(([date]) => date)
    ).toEqual(['20260317', '20260322']);
  });
});
