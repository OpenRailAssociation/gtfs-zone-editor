/**
 * Services outside the feed's dates: service_outside_feed_dates is raised once
 * per service active before feed_start_date or after feed_end_date, on the row
 * that names it, and its fix trims the service to those dates as one undo step,
 * offered only where the service keeps an active day. Every issue on a
 * service's calendar and calendar_dates rows reaches its page.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#check-issues
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import type { EditorFeed, FeedRow } from '../src/feed/editor-feed';
import { applyPatch } from '../src/feed/patch-apply';
import { batch } from '../src/feed/patch-build';
import {
  FeedValidator,
  type ValidationMessage,
  type ValidationResults,
} from '../src/feed/feed-validate';
import {
  feedIssueInstances,
  getFeedIssueGroups,
  getFieldIssues,
  getIssueActions,
  getServiceDateIssues,
  refreshFeedIssuesIfStale,
  rowIssueSignature,
  setFeedIssueRevalidator,
} from '../src/modules/feed-issues';
import type { FeedPatch, SingleGTFSPatch } from '../src/types/patch';
import { WEEKDAY_COLUMNS } from '../src/utils/service-calendar';
import { trimServices } from '../src/utils/service-trim';
import { importZip, zipCsvs } from './feed-io';

const CODE = 'service_outside_feed_dates';
const CALENDAR =
  'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date';
const DAILY = '1,1,1,1,1,1,1';

interface Files {
  feed?: string;
  calendar?: string[];
  dates?: string[];
}

async function open({ feed = '20260101,20261231', calendar, dates }: Files) {
  const { store } = await importZip(
    zipCsvs({
      feed_info: `feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date\nP,https://example.com,en,${feed}`,
      ...(calendar && { calendar: [CALENDAR, ...calendar].join('\n') }),
      ...(dates && {
        calendar_dates: ['service_id,date,exception_type', ...dates].join('\n'),
      }),
    })
  );
  return store;
}

function sweep(store: FeedStore): ValidationResults {
  const validator = new FeedValidator();
  for (;;) {
    const step = validator.step(store, 0, {}, 5);
    if (step.done) {
      return step.results;
    }
  }
}

const outside = (store: FeedStore): ValidationMessage[] =>
  sweep(store).info.filter(({ code }) => code === CODE);

const rowsOf = (store: FeedStore, table: string): FeedRow[] =>
  store.hasTable(table) ? store.rows(table).map(({ row }) => row) : [];

/** The parts of the feed a trim uses, over the store. */
function feedOver(store: FeedStore) {
  const patches: FeedPatch[] = [];
  const feed = {
    table: (table: string) => rowsOf(store, table),
    byKeys: async (table: string, ids: string[]) =>
      ids.map(
        (id) => rowsOf(store, table).find((r) => r.service_id === id) ?? null
      ),
    where: async (table: string, [{ in: ids }]: { in: string[] }[]) =>
      rowsOf(store, table).filter((row) => ids.includes(row.service_id)),
    apply: async (ops: (SingleGTFSPatch | null)[], label?: string) => {
      const patch = batch(ops, label);
      if (!patch) {
        return false;
      }
      applyPatch(store, patch, 'forward');
      patches.push(patch);
      return true;
    },
  } as unknown as EditorFeed;
  return { feed, patches };
}

const entities = (messages: ValidationMessage[]) =>
  messages.map(({ entity }) => entity!);

const dump = (store: FeedStore) =>
  ['calendar', 'calendar_dates'].map((table) =>
    rowsOf(store, table)
      .map((row) => JSON.stringify(Object.entries(row).sort()))
      .sort()
  );

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

async function publish(store: FeedStore, key: string) {
  const results = sweep(store);
  setFeedIssueRevalidator({
    validate: () => Promise.resolve(results),
    source: { isMirrored: () => false } as unknown as EditorFeed,
    getStalenessKey: () => key,
    getFeedGeneration: () => null,
  });
  await refreshFeedIssuesIfStale();
}

describe('service_outside_feed_dates', () => {
  it.each([
    ['20251201,20260301', ['start_date']],
    ['20260301,20270115', ['end_date']],
    ['20251201,20270115', ['start_date', 'end_date']],
  ])('one issue for a service of %s, on %j', async (range, fields) => {
    const [issue, ...rest] = outside(
      await open({ calendar: [`S,${DAILY},${range}`] })
    );
    expect(rest).toEqual([]);
    expect(issue.entity).toMatchObject({
      file: 'calendar.txt',
      id: 'S',
      concerns: { fields, dates: [] },
    });
  });

  it('none inside the bounds, both days included', async () => {
    expect(
      outside(await open({ calendar: [`S,${DAILY},20260101,20261231`] }))
    ).toEqual([]);
  });

  it('checks a bound only when feed_info has it as a date', async () => {
    const calendar = [`S,${DAILY},20251201,20270115`];
    const fields = async (feed: string) =>
      outside(await open({ feed, calendar })).map(
        ({ entity }) => entity!.concerns!.fields
      );
    expect(await fields('20260101,')).toEqual([['start_date']]);
    expect(await fields(',20261231')).toEqual([['end_date']]);
    expect(await fields(',')).toEqual([]);
    expect(await fields('soon,20261231')).toEqual([['end_date']]);
    // No service could fit bounds the wrong way round.
    expect(await fields('20261231,20260101')).toEqual([]);
  });

  it('counts active days, not the dates of the row', async () => {
    // 2027-01-02 is a Saturday; the last active day is 2026-12-31.
    const calendar = ['S,0,0,0,1,0,0,0,20260301,20270102'];
    expect(outside(await open({ calendar }))).toEqual([]);
    expect(
      outside(
        await open({
          calendar: [`S,${DAILY},20260301,20270101`],
          dates: ['S,20270101,2'],
        })
      )
    ).toEqual([]);
  });

  it('counts added dates, also of a service without a calendar row', async () => {
    const issues = outside(
      await open({
        calendar: [`S,${DAILY},20260301,20260401`],
        dates: ['S,20270105,1', 'D,20260601,1', 'D,20270106,1', 'D,20270107,2'],
      })
    );
    expect(entities(issues)).toMatchObject([
      { file: 'calendar.txt', id: 'S', concerns: { dates: ['20270105'] } },
      {
        file: 'calendar_dates.txt',
        id: 'D:20270106',
        concerns: { dates: ['20270106'] },
      },
    ]);
  });
});

describe('the trim confirm', () => {
  const confirmOf = async (calendar: string[], dates: string[]) => {
    const store = await open({ calendar, dates });
    await publish(store, `confirm ${dates.length} ${dates[0]}`);
    const group = getFeedIssueGroups().find(({ code }) => code === CODE)!;
    return getIssueActions(group)[0].confirm(group.entities);
  };

  it('says how many exceptions go, and nothing of them when none do', async () => {
    const late = `S,${DAILY},20260101,20270131`;
    const none = await confirmOf([late], ['S,20260601,2']);
    expect(none).toContain('1 service ');
    expect(none).not.toContain('exception');
    expect(none).not.toContain('delete');
    expect(await confirmOf([late], ['S,20270115,2'])).toContain(
      'deletes 1 exception beyond'
    );
    expect(await confirmOf([late], ['S,20270115,2', 'S,20270116,2'])).toContain(
      'deletes 2 exceptions beyond'
    );
  });
});

describe('trimServices', () => {
  it('trims many services as one patch, which undo reverts', async () => {
    const store = await open({
      calendar: [
        `A,${DAILY},20251201,20270115`,
        `B,${DAILY},20260301,20270115`,
        `KEPT,${DAILY},20260301,20260401`,
      ],
      dates: [
        'A,20251215,2',
        'A,20260215,2',
        'A,20270110,2',
        'KEPT,20270110,2',
        'D,20260601,1',
        'D,20270106,1',
      ],
    });
    const before = dump(store);
    const { feed, patches } = feedOver(store);
    expect(await trimServices(entities(outside(store)), feed)).toEqual({
      services: 3,
      exceptions: 3,
      missing: 0,
      stale: 0,
    });
    expect(patches).toHaveLength(1);
    expect(
      rowsOf(store, 'calendar').map((r) => [r.start_date, r.end_date])
    ).toEqual([
      ['20260101', '20261231'],
      ['20260301', '20261231'],
      ['20260301', '20260401'],
    ]);
    expect(
      rowsOf(store, 'calendar_dates')
        .map((r) => `${r.service_id} ${r.date}`)
        .sort()
    ).toEqual(['A 20260215', 'D 20260601', 'KEPT 20270110']);
    expect(outside(store)).toEqual([]);

    applyPatch(store, patches[0], 'inverse');
    expect(dump(store)).toEqual(before);
  });

  it.each([
    ['its calendar', [`S,${DAILY},20250101,20250301`], undefined],
    [
      'its calendar, with an added date inside',
      [`S,${DAILY},20250101,20250301`],
      ['S,20260601,1'],
    ],
    ['every added date', undefined, ['S,20250101,1', 'S,20260601,2']],
    // Inside the feed's dates every day is removed.
    [
      'every active day',
      [`S,${DAILY},20251201,20260102`],
      ['S,20260101,2', 'S,20260102,2'],
    ],
  ])('is not offered with %s outside', async (_, calendar, dates) => {
    const store = await open({ calendar, dates });
    const issues = outside(store);
    expect(issues).toHaveLength(1);
    expect(issues[0].entity!.cleanup).toBeUndefined();
    const { feed, patches } = feedOver(store);
    expect(await trimServices(entities(issues), feed)).toMatchObject({
      services: 0,
      stale: 1,
    });
    expect(patches).toEqual([]);
  });
});

describe('service page', () => {
  it('selects only what the fix can trim, and links to the service', async () => {
    await publish(
      await open({
        calendar: [
          `A,${DAILY},20251201,20260301`,
          `B,${DAILY},20250101,20250301`,
        ],
        dates: ['D:1,20260601,1', 'D:1,20270106,1'],
      }),
      'select'
    );
    const instances = getFeedIssueGroups()
      .filter(({ code }) => code === CODE)
      .flatMap(feedIssueInstances)
      .map(({ instance }) => [instance.href, instance.change !== undefined]);
    expect(instances).toEqual([
      ['#service=A', true],
      ['#service=B', false],
      ['#service=D%3A1', true],
    ]);
  });

  it('shows every issue on the rows of a service', async () => {
    const store = await open({
      calendar: [
        'S,2,1,1,1,1,0,0,20251201,2026-13-01',
        `L,${DAILY},20200101,20200601`,
        'N,0,0,0,0,0,0,0,20260101,20260601',
        `F,${DAILY},20260101,20991231`,
        `G,${DAILY},20260101,20260201`,
        `G2,${DAILY},20260101,20260201`,
        `G3,${DAILY},20260101,20260201`,
        `X,${DAILY},,20260201`,
        `O,${DAILY},20260601,20260101`,
        `É,${DAILY},20260101,20260301`,
      ],
      dates: [
        'S,2026-13-02,1',
        'S,20260105,3',
        'S,20260106,',
        'S,20260107,1',
        'S,20260107,1',
        'S,,1',
        'G,20260601,1',
        'G,20260110,1',
        'D,20200101,1',
        'D,20260601,1',
      ],
    });
    await publish(store, 'all');
    const fields = ['service_id', 'start_date', 'end_date', ...WEEKDAY_COLUMNS];
    const seen = new Set<string>();
    for (const group of getFeedIssueGroups()) {
      for (const entity of group.entities) {
        if (
          entity.id === '' ||
          !['calendar.txt', 'calendar_dates.txt'].includes(entity.file)
        ) {
          continue;
        }
        const id =
          entity.file === 'calendar.txt' ? entity.id : entity.id.split(':')[0];
        const shown = [
          ...fields.flatMap((field) =>
            getFieldIssues('calendar.txt', id, field)
          ),
          ...[...getServiceDateIssues(id).values()].flat(),
        ];
        expect(
          shown.map((issue) => issue.entity),
          `${group.code} of ${entity.id}`
        ).toContain(entity);
        seen.add(group.code);
      }
    }
    expect([...seen]).toEqual(
      expect.arrayContaining([
        CODE,
        'big_gap_in_service',
        'duplicate_key',
        'duplicate_service',
        'expired_calendar',
        'invalid_date',
        'missing_required_field',
        'non_ascii_or_non_printable_char',
        'redundant_exception',
        'service_extends_far_in_the_future',
        'service_has_no_active_day_of_the_week',
        'start_and_end_range_out_of_order',
        'unexpected_enum_value',
        'unused_row',
      ])
    );
    expect(getServiceDateIssues('S').has('20260105')).toBe(true);
    expect(rowIssueSignature('calendar_dates.txt', 'S')).not.toBe('');
    expect(rowIssueSignature('calendar_dates.txt', 'G2')).toBe('');
  });
});
