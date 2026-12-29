/**
 * The month grid: weeks start on Sunday (`CONFIG.WEEK_START`), a month is
 * drawn in whole weeks, and Tab lands on one day of it, which the arrow keys
 * move from.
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
  const render = (size: 'normal' | 'small') =>
    renderMonth(monthStart(day), {
      size,
      today: day,
      tabStop: day,
      cell: (d) => ({ tone: 'none', body: '', label: isoDate(d) }),
      under: { day, html: '<p>detail</p>' },
    });
  const labels = (html: string) =>
    [...html.matchAll(/aria-label="(\d{4}-\d\d-\d\d)"/g)].map((m) => m[1]);

  it('draws whole weeks from Sunday, with neighbouring days', () => {
    const drawn = labels(render('normal'));
    expect(drawn[0]).toBe('2026-11-29');
    expect(drawn.at(-1)).toBe('2027-01-02');
    expect(drawn).toHaveLength(35);
  });

  it('leaves neighbouring days out of a small month', () => {
    expect(labels(render('small'))).toHaveLength(31);
  });

  it('says of a day that is a switch whether it is on', () => {
    const html = renderMonth(monthStart(day), {
      size: 'normal',
      neighbours: false,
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
    const html = render('normal');
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toContain(
      `data-day="${day}" data-focus="day-${day}" tabindex="0"`
    );
    expect(html.indexOf('detail')).toBeGreaterThan(html.indexOf('2027-01-02'));
  });
});
