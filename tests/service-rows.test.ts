/**
 * A route's timetables are listed by first date, last date, trips and id, a
 * service that trips use but no calendar defines included, each with one diff
 * dot at most.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { describe, expect, it } from 'vitest';
import { serviceRows } from '../src/modules/service-rows';
import { ServiceDatesBuilder } from '../src/utils/service-calendar';

const builder = new ServiceDatesBuilder();
const WEEKDAYS = ['1', '1', '1', '1', '1', '0', '0'];
builder.addCalendar('LATE', '20260202', '20260227', WEEKDAYS);
builder.addCalendar('LONG', '20260105', '20260227', WEEKDAYS);
builder.addCalendar('FEW', '20260105', '20260130', WEEKDAYS);
builder.addCalendar('MANY', '20260105', '20260130', WEEKDAYS);
builder.addCalendar('NEVER', '20260101', '20260130', Array(7).fill('0'));
builder.addException('ADDED', '20260101', '1');

const rows = (marks?: Map<string, string>): string[] =>
  serviceRows(
    {
      calendar: { services: builder.services, trips: new Map() },
      diffs: new Map([['LATE', { kind: 'changed', formatting: false }]]),
    },
    'R1',
    new Map([
      ['UNDEFINED', 1],
      ['NEVER', 2],
      ['LATE', 1],
      ['FEW', 1],
      ['LONG', 9],
      ['MANY', 5],
      ['ADDED', 1],
    ]),
    marks
  );
const row = (id: string, marks?: Map<string, string>) =>
  rows(marks).find((html) => html.includes(`data-service-id="${id}"`))!;

describe('serviceRows', () => {
  it('orders by dates, then trips, those without dates last', () => {
    expect(
      rows().map((html) => /data-service-id="(\w+)"/.exec(html)?.[1])
    ).toEqual(['ADDED', 'MANY', 'FEW', 'LONG', 'LATE', 'NEVER', 'UNDEFINED']);
  });

  it('says when a service runs, or that nothing defines it', () => {
    expect(row('MANY')).toContain('Monday to Friday');
    expect(row('MANY')).toContain('Jan 5');
    expect(row('MANY')).toContain('5 trips');
    expect(row('UNDEFINED')).toContain('not defined in');
  });

  it("shows a given mark in place of the service's own", () => {
    expect(row('LATE')).toContain('data-diff-dot="changed"');
    expect(row('FEW')).not.toContain('data-diff-dot');
    const marked = row('LATE', new Map([['LATE', '<i data-mark></i>']]));
    expect(marked).toContain('data-mark');
    expect(marked).not.toContain('data-diff-dot');
  });
});
