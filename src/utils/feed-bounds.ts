/**
 * Feed-wide date bounds, read from `feed_info.feed_start_date` /
 * `feed_end_date`. Scans all rows independently for each field and takes the
 * first non-blank value, since `initializeEmpty` seeds a header row with
 * every field `''` and that blank row is not guaranteed to sort last. Both
 * fields are optional per spec, so either can come back undefined.
 */

import type { EditorFeed } from '../feed/editor-feed';

type Row = Readonly<Record<string, string | null | undefined>>;

export interface FeedBounds {
  start?: string;
  end?: string;
}

function firstNonBlank(
  rows: readonly Row[],
  field: string
): string | undefined {
  for (const row of rows) {
    const value = row[field];
    if (value === null || value === undefined) {
      continue;
    }
    const trimmed = String(value).trim();
    if (trimmed !== '') {
      return trimmed;
    }
  }
  return undefined;
}

/** The bounds `feed_info` rows give. */
export function feedInfoBounds(rows: readonly Row[]): FeedBounds {
  return {
    start: firstNonBlank(rows, 'feed_start_date'),
    end: firstNonBlank(rows, 'feed_end_date'),
  };
}

export function feedBounds(feed: EditorFeed): FeedBounds {
  const rows = feed.table('feed_info');
  const { start, end } = feedInfoBounds(rows);
  if (rows.length > 0) {
    if (start === undefined) {
      console.warn(
        `[FeedBounds] feed_info has ${rows.length} row(s) but no usable feed_start_date`
      );
    }
    if (end === undefined) {
      console.warn(
        `[FeedBounds] feed_info has ${rows.length} row(s) but no usable feed_end_date`
      );
    }
  }
  return { start, end };
}
