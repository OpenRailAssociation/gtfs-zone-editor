/**
 * A timetable cell shows its stop_times diff without touching the grid: an
 * added or changed row is outlined and its dot lists every changed field's
 * reference value, a formatting-only change gets only a hollow dot, and a
 * removed row's reference times are struck under the live cell with no
 * `.time-span`, so keyboard navigation counts the same spans in every cell.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { describe, expect, it } from 'vitest';
import { t, tHtml } from '../src/i18n/messages';
import {
  changedFieldsHtml,
  removedStopTimeLine,
  stopTimeCellMarker,
  stopTimeCellOutlineClass,
} from '../src/utils/timetable-cell-diff';
import {
  TimetableCellRenderer,
  type StopTimeCellParams,
} from '../src/modules/timetable-cell-renderer';
import type { StopTimeCellDiff } from '../src/utils/timetable-stop-time-diff';

const changed: StopTimeCellDiff = {
  kind: 'changed',
  old: { trip_id: 't1', stop_sequence: '3', arrival_time: '08:00:00' },
  fields: ['stop_sequence', 'arrival_time'],
  formatting: false,
};

const removed: StopTimeCellDiff = {
  kind: 'removed',
  reference: {
    trip_id: 't1',
    stop_sequence: '4',
    arrival_time: '08:10:00',
    departure_time: '08:12:00',
  },
};

describe('stopTimeCellOutlineClass', () => {
  it('outlines an added row in success and a changed one in warning', () => {
    expect(stopTimeCellOutlineClass({ kind: 'added' })).toContain(
      'outline-success'
    );
    expect(stopTimeCellOutlineClass(changed)).toContain('outline-warning');
  });

  it('leaves a formatting-only change, a removal and no diff unoutlined', () => {
    expect(stopTimeCellOutlineClass({ ...changed, formatting: true })).toBe('');
    expect(stopTimeCellOutlineClass(removed)).toBe('');
    expect(stopTimeCellOutlineClass(undefined)).toBe('');
  });
});

describe('stopTimeCellMarker', () => {
  it('lists the reference value of every changed field, stop_sequence included', () => {
    const marker = stopTimeCellMarker(changed);
    expect(marker).toContain('--color-warning');
    expect(marker).toContain('stop_sequence:');
    expect(marker).toContain('arrival_time:');
    expect(marker).toContain('08:00:00');
  });

  it('draws a formatting-only change apart, with the live value after the old', () => {
    const html = changedFieldsHtml(
      {
        kind: 'changed',
        old: { arrival_time: '8:00:00' },
        fields: ['arrival_time'],
        formatting: true,
      },
      () => '08:00:00'
    );
    expect(html).toContain('8:00:00');
    expect(html).toContain('&rarr; 08:00:00');
    expect(stopTimeCellMarker({ ...changed, formatting: true })).toContain(
      'data-diff-formatting'
    );
  });

  it('puts no marker on a removed row or a cell with no diff', () => {
    expect(stopTimeCellMarker(removed)).toBe('');
    expect(stopTimeCellMarker(undefined)).toBe('');
  });
});

describe('removedStopTimeLine', () => {
  it('strikes both reference times in the error colour', () => {
    const line = removedStopTimeLine(removed.reference);
    expect(line).toContain('text-error');
    expect(line).toContain('line-through');
    expect(line).toContain('08:10:00 / 08:12:00');
  });

  it('carries no grid span and no edit attributes', () => {
    const line = removedStopTimeLine(removed.reference);
    expect(line).not.toContain('time-span');
    expect(line).not.toContain('data-trip-id');
    expect(line).not.toContain('data-field');
    expect(line).not.toContain('tabindex');
  });

  it('says an empty reference was empty', () => {
    expect(
      removedStopTimeLine({ trip_id: 't1', stop_sequence: '1' })
    ).toContain(t('diff.fieldWasEmpty'));
  });
});

describe('renderStopTimeCell', () => {
  const renderer = new TimetableCellRenderer();
  const base: StopTimeCellParams = {
    trip_id: 't1',
    stop_id: 's1',
    stopIndex: 2,
    fields: ['arrival_time', 'departure_time'],
    isPendingRow: false,
    isPendingFlex: false,
    frequencyOrigin: null,
    isFirstStop: false,
    isLastStop: false,
    orderWarnings: new Map(),
    mode: 'explicit',
  };
  const spans = (html: string) => html.match(/class="time-span /g)?.length;

  for (const mode of ['explicit', 'compact'] as const) {
    it(`keeps a removed row's cell editable with the same spans (${mode})`, () => {
      const plain = renderer.renderStopTimeCell({ ...base, mode });
      const diffed = renderer.renderStopTimeCell({
        ...base,
        mode,
        diff: removed,
      });
      expect(spans(diffed)).toBe(spans(plain));
      expect(spans(diffed)).toBe(2);
      expect(diffed).toContain('data-diff-stop-time="removed"');
      expect(diffed).not.toContain('data-disabled="true"');
    });
  }

  it('renders no diff markup without a diff', () => {
    const html = renderer.renderStopTimeCell(base);
    expect(html).not.toContain('data-diff');
    expect(html).not.toContain('outline-success');
    expect(html).not.toContain('outline-warning');
  });
});

describe('cell tooltips', () => {
  const renderer = new TimetableCellRenderer();
  const params: StopTimeCellParams = {
    trip_id: 't1',
    stop_id: 's1',
    stopIndex: 2,
    fields: ['arrival_time', 'departure_time'],
    isPendingRow: false,
    isPendingFlex: false,
    frequencyOrigin: null,
    isFirstStop: false,
    isLastStop: false,
    orderWarnings: new Map([['2:arrival_time', '08:30:00']]),
    mode: 'compact',
  };
  const element = (className: string, field?: string) =>
    ({
      classList: { contains: (name: string) => name === className },
      getAttribute: () => field ?? null,
    }) as unknown as Element;

  it('are built on demand, with what is wrong with the value', () => {
    expect(renderer.renderStopTimeCell(params)).not.toContain(
      'data-tooltip-content'
    );
    const tip = renderer.cellTooltip(
      params,
      element('time-span', 'arrival_time')
    );
    expect(tip).toContain('arrival_time');
    expect(tip).toContain('08:30:00');
    expect(renderer.cellTooltip(params, element('stop-time-more'))).toBe(
      tHtml('tt.moreFields')
    );
  });

  it('leaves an element that carries its own alone', () => {
    expect(renderer.cellTooltip(params, element('status'))).toBeNull();
  });
});
