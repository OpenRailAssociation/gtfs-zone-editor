/**
 * One day of the service calendar, as the grid draws it and as it is read
 * out.
 * docs/architecture.md#service-calendar
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EpochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import { t } from '../i18n/messages';
import { bySize, diffMark, type DayCell } from '../utils/calendar-grid';
import {
  comparisonOn,
  dateWords,
  dayTypeName,
  differenceSentence,
  differenceWords,
  distinctionWords,
  patternWords,
  weekdayOfDayWord,
} from '../utils/calendar-words';
import { diffDot } from '../utils/diff-field';
import { gtfsDateOfDay } from '../utils/gtfs-date';
import type { Holiday } from '../utils/holidays';
import type { DayChange } from '../utils/service-day-changes';
import type { CalendarModel } from './service-calendar-model';

export interface CellState {
  small: boolean;
  holidays: readonly Holiday[];
  /** The day is open. */
  selected: boolean;
  /** Part of what is highlighted; null with no highlight. */
  highlighted: boolean | null;
}

/**
 * What the feed runs on `day`: its type or what differs from the usual one,
 * its holidays, and in diff mode what changed. `small` is a day of the year.
 */
export function calendarCell(
  model: CalendarModel,
  day: EpochDay,
  { small, holidays: listed, selected, highlighted }: CellState
): DayCell {
  const { types, colors, diff, bounds } = model;
  const type = types.byDate.get(day);
  const { range } = types;
  const inFeed = range !== null && range.first <= day && day <= range.last;
  const holidays = [...new Set(listed.map(({ name }) => name))];
  const change = diff?.days.get(day);
  const marks = change ? changeMarks(change, small) : [];
  const periodStarts = types.periods
    .slice(1)
    .some(({ range: period }) => period.first === day);
  const lines: string[] = [];
  const spoken: string[] = holidays.slice();
  const line = (html: string, classes = '') =>
    lines.push(`<span class="${classes}">${html}</span>`);
  const either = (long: string, short: string) =>
    small ? escapeHtml(short) : bySize(escapeHtml(long), escapeHtml(short));

  const date = gtfsDateOfDay(day);
  const edge = [
    bounds.start === date ? t('cal.feedStarts') : '',
    bounds.end === date ? t('cal.feedEnds') : '',
  ].filter(Boolean);
  spoken.push(...edge);

  const count = type
    ? t('count.services', { count: type.services.length })
    : '';
  if (type?.regular && type.name.kind === 'weekdays') {
    const { name } = type;
    const extra = type.extra.includes(day);
    const say = (width: 'long' | 'short') => {
      const words = patternWords(name, width);
      return extra ? t('cal.sameAs', { name: words }) : words;
    };
    line(
      either(say('long'), say('short')),
      'font-semibold block first-letter:uppercase'
    );
    const distinction = distinctionWords(name);
    if (distinction !== '' && !small) {
      line(
        escapeHtml(distinction),
        'hidden opacity-80 @min-[760px]/month:block'
      );
    }
    if (!small) {
      line(escapeHtml(count), 'hidden opacity-80 @min-[440px]/month:block');
    }
    spoken.push(
      extra ? t('cal.sameAs', { name: dayTypeName(name) }) : dayTypeName(name),
      count
    );
  } else if (type) {
    line(
      either(weekdayOfDayWord(day, 'long'), weekdayOfDayWord(day, 'short')),
      'font-semibold block first-letter:uppercase'
    );
    const comparison = comparisonOn(type, day);
    if (comparison?.usual) {
      // Each part stays on one line where there is room for it.
      const words = (width: 'long' | 'short') =>
        differenceWords(comparison, width)
          .map(
            (part) => `<span class="inline-block">${escapeHtml(part)}</span>`
          )
          .join(' ');
      line(small ? words('short') : bySize(words('long'), words('short')));
      spoken.push(
        t('cal.specialDay'),
        t('cal.comparedWith', { name: dayTypeName(comparison.usual.name) }) +
          `: ${differenceSentence(comparison)}`,
        count
      );
    } else {
      line(escapeHtml(count));
      spoken.push(t('cal.specialDay'), count);
    }
  } else if (inFeed) {
    line(escapeHtml(t('cal.noService')), 'opacity-70');
    spoken.push(t('cal.noService'));
  } else {
    spoken.push(t('cal.outsideFeed'));
  }
  if (holidays.length > 0) {
    line(
      escapeHtml(holidays.join(', ')),
      `text-[9px] italic opacity-90 @min-[440px]/month:text-[length:inherit] ${small ? 'line-clamp-2' : ''}`
    );
  }
  if (!small && periodStarts) {
    line(escapeHtml(t('cal.newPeriod')), 'opacity-80');
    spoken.push(t('cal.newPeriod'));
  }
  if (!small && edge.length > 0) {
    line(edge.map(escapeHtml).join(', '), 'font-medium opacity-80');
  }
  lines.push(...marks.map(({ html }) => html));
  spoken.push(...marks.map(({ text }) => text));

  return {
    tone: type
      ? type.regular
        ? 'pattern'
        : 'special'
      : inFeed
        ? 'none'
        : 'outside',
    color: type?.regular ? colors.get(type.id) : undefined,
    body: lines.join(''),
    label: `${dateWords(day)}: ${spoken.join('. ')}`,
    selected,
    highlight: highlighted,
  };
}

function changeMarks(
  { runs, stopped, withoutTrips }: DayChange,
  small: boolean
): { html: string; text: string }[] {
  const marks: { html: string; text: string }[] = [];
  const mark = (state: 'added' | 'removed', text: string, short: string) =>
    marks.push({
      text,
      html: diffMark(
        state,
        small
          ? escapeHtml(short)
          : bySize(escapeHtml(text), escapeHtml(short), 'medium')
      ),
    });
  if (runs.length > 0) {
    const count = runs.length;
    mark(
      'added',
      t('cal.diff.nowRun', { count }),
      t('cal.diff.nowRunShort', { count })
    );
  }
  if (stopped.length > 0) {
    const count = stopped.length;
    mark(
      'removed',
      t('cal.diff.stopped', { count }),
      t('cal.diff.stoppedShort', { count })
    );
  }
  if (withoutTrips.length > 0) {
    const text = t('cal.diff.withoutTrips', { count: withoutTrips.length });
    marks.push({
      text,
      html: `<span class="mt-0.5 flex items-baseline gap-1 px-0.5">${diffDot('changed', false)}<span class="min-w-0">${escapeHtml(text)}</span></span>`,
    });
  }
  return marks;
}
