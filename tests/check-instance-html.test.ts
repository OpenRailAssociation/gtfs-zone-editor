/**
 * A Check instance whose message carries backticked GTFS names keeps them as
 * `.gtfs-name` code: the detail is one html part built by `tHtml`, with row
 * values escaped, so a value never injects markup.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#check-issues
 */

import { describe, expect, it } from 'vitest';
import {
  feedIssueInstances,
  type IssueGroup,
} from '../src/modules/feed-issues';

function deepGroup(trip: string): IssueGroup {
  return {
    file: 'trips.txt',
    code: 'duplicate_trips',
    field: 'trip_id',
    severity: 'warning',
    count: 1,
    deep: true,
    loose: [],
    entities: [
      {
        file: 'trips.txt',
        id: trip,
        field: 'trip_id',
        value: trip,
        text: {
          key: 'deepRule.duplicateTrips',
          params: { trip, other: 'T2' },
        },
      },
    ],
  };
}

describe('Check instance detail html', () => {
  it('keeps backticked names as .gtfs-name code and escapes values', () => {
    const [{ instance }] = feedIssueInstances(deepGroup('<b>T1</b>'));
    expect(instance.detail).toHaveLength(1);
    const [part] = instance.detail as [{ html: string }];
    expect(part.html).toContain('<code class="gtfs-name">service_id</code>');
    expect(part.html).toContain('&lt;b&gt;T1&lt;/b&gt;');
    expect(part.html).not.toContain('<b>');
  });
});
