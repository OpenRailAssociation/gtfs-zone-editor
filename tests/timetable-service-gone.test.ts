/**
 * An open timetable closes only once nothing in the feed names its service: a
 * calendar row, an exception or a trip of its route each keep it open.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#timetable-modal
 */

import { describe, expect, it } from 'vitest';
import type { EditorFeed, FeedRow } from '../src/feed/editor-feed';
import { timetableServiceGone } from '../src/utils/timetable-trip';

const shown = { route_id: 'R1', service_id: 'S' };

function gone(tables: Record<string, FeedRow[]>): Promise<boolean> {
  const feed: Pick<EditorFeed, 'byKey' | 'where'> = {
    byKey: (table, key) =>
      tables[table]?.find((row) => row.service_id === key) ?? null,
    where: async (table, conds) =>
      (tables[table] ?? []).filter((row) =>
        conds.every(({ col, eq }) => row[col] === eq)
      ),
  };
  return timetableServiceGone(feed, shown);
}

describe('timetableServiceGone', () => {
  it('keeps a service with a calendar row, an exception or a trip', async () => {
    const row = { service_id: 'S' };
    expect(await gone({ calendar: [row] })).toBe(false);
    expect(await gone({ calendar_dates: [row] })).toBe(false);
    expect(await gone({ trips: [{ ...row, route_id: 'R1' }] })).toBe(false);
  });

  it('is gone when only other services and routes are left', async () => {
    expect(
      await gone({
        calendar: [{ service_id: 'T' }],
        calendar_dates: [{ service_id: 'T' }],
        trips: [
          { service_id: 'T', route_id: 'R1' },
          { service_id: 'S', route_id: 'R2' },
        ],
      })
    ).toBe(true);
  });
});
