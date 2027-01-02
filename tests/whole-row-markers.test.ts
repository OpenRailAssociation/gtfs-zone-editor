/**
 * Whole-row issues are marked on the row's key field, not beside the page
 * title: a duplicate_service lands on calendar.txt's service_id.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#check-issues
 *
 * No issue outlives its feed: once cleared, nothing is marked or listed until
 * a pass over the open feed publishes, and that is not "no issues found".
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#feed-scoped-caches
 */

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { streamGtfsZip } from 'gtfs-zone-web-common/gtfs/store/csv-stream';
import { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import {
  FeedValidator,
  type ValidationResults,
} from '../src/feed/feed-validate';
import type { EditorFeed } from '../src/feed/editor-feed';
import {
  clearFeedIssues,
  feedIssuesFromLoadedFeed,
  feedIssuesNeedRefresh,
  getFeedIssueGroups,
  getFieldIssues,
  getTimetableIssuesVersion,
  refreshFeedIssuesIfStale,
  rowTitleIssueMarker,
  setFeedIssueRevalidator,
} from '../src/modules/feed-issues';

const WEEKDAYS = '1,1,1,1,1,0,0,20260101,20261231';

const FEED: Record<string, string> = {
  'agency.txt':
    'agency_id,agency_name,agency_url,agency_timezone\nA1,Agency,https://example.com,Europe/Paris',
  'routes.txt': 'route_id,agency_id,route_short_name,route_type\nR1,A1,1,3',
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nS1,One,1,1\nS2,Two,1,1.1',
  'calendar.txt': [
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
    `SV1,${WEEKDAYS}`,
    `SV2,${WEEKDAYS}`,
  ].join('\n'),
  'trips.txt': 'route_id,service_id,trip_id\nR1,SV1,T1\nR1,SV2,T2',
  'stop_times.txt': [
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
    'T1,08:00:00,08:00:00,S1,1',
    'T1,08:05:00,08:05:00,S2,2',
    'T2,09:00:00,09:00:00,S1,1',
    'T2,09:05:00,09:05:00,S2,2',
  ].join('\n'),
};

async function sweep(
  files: Record<string, string>
): Promise<ValidationResults> {
  const bytes = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, strToU8(text)])
    )
  );
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(bytes);
      ctrl.close();
    },
  });
  const store = new FeedStore();
  await streamGtfsZip(stream, store.sinkFor);
  store.finish();
  const validator = new FeedValidator();
  for (;;) {
    const step = validator.step(store, 0, {}, 5);
    if (step.done) {
      return step.results;
    }
  }
}

describe('Whole-row issue markers', () => {
  it('marks a duplicate_service on service_id', async () => {
    const results = await sweep(FEED);
    setFeedIssueRevalidator({
      validate: () => Promise.resolve(results),
      source: {} as EditorFeed,
      getStalenessKey: () => 'k1',
      getFeedGeneration: () => null,
    });
    await refreshFeedIssuesIfStale();

    const onKey = getFieldIssues('calendar.txt', 'SV1', 'service_id');
    expect(onKey.map((issue) => issue.code)).toContain('duplicate_service');
    expect(
      getFieldIssues('calendar.txt', 'SV1', 'monday').map((i) => i.code)
    ).not.toContain('duplicate_service');
    expect(() => rowTitleIssueMarker('calendar.txt', 'SV1')).toThrow();
  });
});

describe('Issues of a replaced feed', () => {
  it('are gone before the next pass, which still publishes', async () => {
    const broken = await sweep({
      ...FEED,
      'trips.txt': `${FEED['trips.txt']}\nGONE,SV1,T3`,
    });
    let generation = 1;
    setFeedIssueRevalidator({
      validate: () => Promise.resolve(broken),
      source: {} as EditorFeed,
      getStalenessKey: () => `g${generation}`,
      getFeedGeneration: () => generation,
    });
    await refreshFeedIssuesIfStale();
    expect(getFieldIssues('trips.txt', 'T3', 'route_id')).not.toEqual([]);
    expect(feedIssuesFromLoadedFeed()).toBe(true);
    const timetable = getTimetableIssuesVersion();

    generation = 2;
    clearFeedIssues();

    expect(getFieldIssues('trips.txt', 'T3', 'route_id')).toEqual([]);
    expect(getFieldIssues('calendar.txt', 'SV1', 'service_id')).toEqual([]);
    expect(getFeedIssueGroups()).toEqual([]);
    expect(getTimetableIssuesVersion()).toBeGreaterThan(timetable);
    expect(feedIssuesFromLoadedFeed()).toBe(false);
    expect(feedIssuesNeedRefresh()).toBe(true);

    await refreshFeedIssuesIfStale();
    expect(feedIssuesFromLoadedFeed()).toBe(true);
    expect(getFieldIssues('trips.txt', 'T3', 'route_id')).not.toEqual([]);
  });
});
