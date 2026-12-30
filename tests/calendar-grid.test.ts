/**
 * The month grid: weeks start on Sunday (`CONFIG.WEEK_START`), a month is
 * drawn without the days around it, and Tab lands on one day of it, which the
 * arrow keys move from.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#service-calendar
 */

import { describe, expect, it } from 'vitest';
import { epochDay, isoDate } from 'gtfs-zone-web-common/gtfs/service-rule';
import {
  dayAfterKey,
  gridStep,
  monthEnd,
  monthsBetween,
  monthStart,
  renderMonth,
} from '../src/utils/calendar-grid';

const day = epochDay('20261230');

describe('months', () => {
  it('steps over new year and leap days', () => {
    expect(isoDate(monthStart(day))).toBe('2026-12-01');
    expect(isoDate(monthStart(day, 2))).toBe('2027-02-01');
    expect(isoDate(monthStart(day, -12))).toBe('2025-12-01');
    expect(isoDate(monthEnd(epochDay('20280201')))).toBe('2028-02-29');
    expect(monthsBetween(day, epochDay('20270201'))).toHaveLength(3);
  });
});

describe('gridStep', () => {
  it('moves within the week from Sunday to Saturday', () => {
    // 2026-12-30 is a Wednesday.
    expect(gridStep('Home', day)).toBe(-3);
    expect(gridStep('End', day)).toBe(3);
    expect(gridStep('ArrowDown', day)).toBe(7);
    expect(gridStep('a', day)).toBeNull();
  });
});

describe('dayAfterKey', () => {
  it('turns a month with Page Up and Down, to its last day at most', () => {
    expect(isoDate(dayAfterKey('PageDown', day)!)).toBe('2027-01-30');
    expect(isoDate(dayAfterKey('PageUp', epochDay('20260331'))!)).toBe(
      '2026-02-28'
    );
    expect(dayAfterKey('ArrowLeft', day)).toBe(day - 1);
    expect(dayAfterKey('Enter', day)).toBeNull();
  });
});

describe('renderMonth', () => {
  const render = (weekday?: (weekday: number, name: string) => string) =>
    renderMonth(monthStart(day), {
      weekday,
      today: day,
      tabStop: day,
      cell: (d) => ({ tone: 'none', body: '', label: isoDate(d) }),
      under: { day, html: '<p>detail</p>' },
    });
  const labels = (html: string) =>
    [...html.matchAll(/aria-label="(\d{4}-\d\d-\d\d)"/g)].map((m) => m[1]);

  it('draws the days of the month and no others, with their full text', () => {
    const html = render();
    const drawn = labels(html);
    expect(drawn[0]).toBe('2026-12-01');
    expect(drawn.at(-1)).toBe('2026-12-31');
    expect(drawn).toHaveLength(31);
    expect(html.match(/title="2026-12-30"/g)).toHaveLength(1);
  });

  it('gives the weekday names to the caller from Sunday on', () => {
    const html = render((weekday) => `<i>${weekday}</i>`);
    expect([...html.matchAll(/<i>(\d)<\/i>/g)].map((m) => m[1]).join('')).toBe(
      '0123456'
    );
    expect(html).not.toContain('aria-hidden="true"');
  });

  it('says of a day that is a switch whether it is on', () => {
    const html = renderMonth(monthStart(day), {
      today: day,
      tabStop: day,
      cell: (d) => ({
        tone: 'runs',
        body: '',
        label: isoDate(d),
        pressed: d === day,
      }),
    });
    expect(labels(html)).toHaveLength(31);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });

  it('has one tab stop, and puts the detail after its week', () => {
    const html = render();
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toContain(
      `data-day="${day}" data-focus="day-${day}" tabindex="0"`
    );
    expect(html.indexOf('detail')).toBeGreaterThan(html.indexOf('2026-12-31'));
  });
});
