/**
 * Default GTFS Values Generator
 * Provides sensible defaults for creating new GTFS entities
 */

import type { EditorFeed } from '../feed/editor-feed';
import { parseGtfsDate, toGtfsDate, todayGtfsDate } from './gtfs-date';
import { feedBounds } from './feed-bounds';
import type { ServiceWindow } from './service-window';

type Values = Record<string, string>;

/** The GTFS date `years` after `date`. */
function addYears(date: string, years: number): string {
  const moved = parseGtfsDate(date)!;
  moved.setUTCFullYear(moved.getUTCFullYear() + years);
  return toGtfsDate(moved);
}

/**
 * Create a new agency with an empty name and URL. The timezone is the given
 * one (an existing agency's), else the browser's.
 */
export function createDefaultAgency(
  agency_id: string,
  timezone: string
): Values {
  return {
    agency_id,
    agency_name: '',
    agency_url: '',
    agency_timezone:
      timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** A new service's date range. */
export interface ServiceRange {
  start: string;
  end: string;
}

/**
 * The date range a new service starts with: the feed_info bounds, each date
 * falling back to that edge of `window`, then to today and a year from today.
 * A fallback that would put the start after the end is passed over; with none
 * left the range is the year at the known date.
 */
export function defaultServiceRange(
  feed: EditorFeed,
  window: ServiceWindow = {}
): ServiceRange {
  const bounds = feedBounds(feed);
  const isDate = (date: string | undefined): date is string =>
    date !== undefined && parseGtfsDate(date) !== null;
  const feedStart = isDate(bounds.start) ? bounds.start : undefined;
  const feedEnd = isDate(bounds.end) ? bounds.end : undefined;
  const today = todayGtfsDate();

  const start =
    feedStart ??
    [window.start, today]
      .filter(isDate)
      .find((date) => feedEnd === undefined || date <= feedEnd) ??
    addYears(feedEnd!, -1);
  const end =
    [feedEnd, window.end, addYears(today, 1)]
      .filter(isDate)
      .find((date) => date >= start) ?? addYears(start, 1);
  return { start, end };
}

/**
 * Create a new service (calendar entry) running on no weekdays
 */
export function createDefaultService(
  service_id: string,
  range: ServiceRange
): Values {
  return {
    service_id,
    monday: '0',
    tuesday: '0',
    wednesday: '0',
    thursday: '0',
    friday: '0',
    saturday: '0',
    sunday: '0',
    start_date: range.start,
    end_date: range.end,
  };
}

/**
 * Create a new route with default values
 */
export function createDefaultRoute(
  route_id: string,
  agency_id?: string
): Values {
  const route: Values = {
    route_id,
    route_short_name: '',
    route_long_name: '',
    route_type: '3', // Bus
  };

  if (agency_id) {
    route.agency_id = agency_id;
  }

  return route;
}
