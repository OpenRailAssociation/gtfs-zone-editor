/**
 * A missing recommended or suggested field links to the cleanup that fills
 * it: every `FIELD_CLEANUPS` entry is a field Check reports as missing, its
 * cleanup group writes that same file and field with a quick fix, and the
 * missing-field note links that group while it has rows to fix.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#check-issues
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
  FIELD_CLEANUPS,
  feedIssueGroupLabel,
  getFeedIssueGroup,
  getIssueActions,
  refreshFeedIssuesIfStale,
  setFeedIssueRevalidator,
} from '../src/modules/feed-issues';
import { ISSUE_CODES } from '../src/utils/issue-codes';
import {
  fieldProblems,
  fileRules,
  suggestedFieldProblems,
} from '../src/utils/field-rules';

function feed(routeColor: string): Record<string, string> {
  return {
    'agency.txt':
      'agency_id,agency_name,agency_url,agency_timezone\nA1,Agency,https://example.com,Europe/Paris',
    'routes.txt': `route_id,agency_id,route_short_name,route_type,route_color\nR1,A1,1,3,${routeColor}`,
    'stops.txt':
      'stop_id,stop_name,stop_lat,stop_lon\nS1,One,1,1\nS2,Two,1,1.1',
    'calendar.txt': [
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
      'SV1,1,1,1,1,1,0,0,20260101,20261231',
    ].join('\n'),
    'trips.txt': 'route_id,service_id,trip_id\nR1,SV1,T1',
    'stop_times.txt': [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
      'T1,08:00:00,08:00:00,S1,1',
      'T1,08:05:00,08:05:00,S2,2',
    ].join('\n'),
  };
}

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

let pass = 0;

/** Publish `results` the way a Check pass does, with no mirrored rows. */
async function publish(results: ValidationResults): Promise<void> {
  pass += 1;
  const key = `k${pass}`;
  setFeedIssueRevalidator({
    validate: () => Promise.resolve(results),
    source: {
      isMirrored: () => false,
      byKey: () => null,
    } as unknown as EditorFeed,
    getStalenessKey: () => key,
    getFeedGeneration: () => null,
  });
  await refreshFeedIssuesIfStale();
}

describe('FIELD_CLEANUPS', () => {
  it.each(Object.entries(FIELD_CLEANUPS))(
    '%s is a missing field its cleanup %s writes',
    (fileField, cleanupKey) => {
      const [file, field] = fileField.split(':');
      const reported = [
        ...suggestedFieldProblems(file, {}),
        ...fieldProblems(fileRules(file)!, { [field]: '' }),
      ]
        .filter(
          (p) =>
            p.code === 'missing_suggested_field' ||
            p.code === 'missing_recommended_field'
        )
        .map((p) => p.field);
      expect(reported).toContain(field);

      const [cleanupFile, code, cleanupField] = cleanupKey.split(':');
      expect([cleanupFile, cleanupField]).toEqual([file, field]);
      expect(code in ISSUE_CODES).toBe(true);
    }
  );
});

describe('missing route_text_color note', () => {
  const missingKey = 'routes.txt:missing_suggested_field:route_text_color';
  const cleanupKey = FIELD_CLEANUPS['routes.txt:route_text_color'];

  it('links the text color cleanup when a route needs one', async () => {
    await publish(await sweep(feed('000000')));

    const cleanup = getFeedIssueGroup(cleanupKey);
    expect(cleanup).toBeDefined();
    expect(getIssueActions(cleanup!).length).toBeGreaterThan(0);
    const note = feedIssueGroupLabel(getFeedIssueGroup(missingKey)!).note;
    expect(note).toContain(`data-check-issue="${cleanupKey}"`);
    expect(note).toContain(feedIssueGroupLabel(cleanup!).label);
  });

  it('has no link when no route needs one', async () => {
    await publish(await sweep(feed('FFFF00')));

    expect(getFeedIssueGroup(cleanupKey)).toBeUndefined();
    const note = feedIssueGroupLabel(getFeedIssueGroup(missingKey)!).note;
    expect(note).toBeDefined();
    expect(note).not.toContain('data-check-issue');
  });
});
