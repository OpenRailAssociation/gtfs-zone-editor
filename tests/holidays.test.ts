/**
 * Holidays: only public ones unless asked, a substitute day names the date it
 * stands for and counts as that holiday's type, and a time zone gives a
 * country only when it belongs to exactly one.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0003-service-day-types-and-holidays.md
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { epochDay, isoDate } from 'gtfs-zone-web-common/gtfs/service-rule';
import {
  loadHolidays,
  type HolidayCalendar,
  type HolidayType,
} from '../src/utils/holidays';

let holidays: HolidayCalendar;
beforeAll(async () => {
  holidays = await loadHolidays();
});

function list(
  region: string,
  first: string,
  last: string,
  locale = 'en',
  types?: HolidayType[]
): string[] {
  const [country, state = null] = region.split('-');
  return holidays
    .between({ country, state }, epochDay(first), epochDay(last), {
      locale,
      types,
    })
    .map(
      (h) =>
        `${isoDate(h.date)} ${h.name}${h.substituteFor === null ? '' : ` for ${isoDate(h.substituteFor)}`}${h.states === null ? '' : ` in ${h.states.length}`}`
    );
}

/** Those the whole country keeps. */
function national(...args: Parameters<typeof list>): string[] {
  return list(...args).filter((words) => !/ in \d+$/.test(words));
}

describe('HolidayCalendar.between', () => {
  it('lists the US federal holidays, with their substitute days', () => {
    expect(national('US', '20260101', '20261231')).toEqual([
      '2026-01-01 New Year’s Day',
      '2026-01-19 Martin Luther King Jr. Day',
      '2026-02-16 Washington’s Birthday',
      '2026-05-25 Memorial Day',
      '2026-06-19 Juneteenth',
      '2026-07-03 Independence Day (substitute day) for 2026-07-04',
      '2026-07-04 Independence Day',
      '2026-09-07 Labor Day',
      '2026-10-12 Columbus Day',
      '2026-11-11 Veterans Day',
      '2026-11-26 Thanksgiving Day',
      '2026-12-25 Christmas Day',
    ]);
  });

  it('keeps a substitute day across new year or of another type', () => {
    // 2028-01-01 is a Saturday, observed in the year before.
    expect(national('US', '20271226', '20271231')).toEqual([
      '2027-12-31 New Year’s Day (substitute day) for 2028-01-01',
    ]);
    // The package has this substitute as a bank holiday, not a public one.
    expect(national('US', '20281101', '20281115')).toEqual([
      '2028-11-10 Veterans Day (substitute day) for 2028-11-11',
      '2028-11-11 Veterans Day',
    ]);
  });

  it('adds the holidays of a state', () => {
    expect(list('US-MA', '20260401', '20260430')).toEqual([
      '2026-04-20 Patriots’ Day',
    ]);
    expect(national('US', '20260401', '20260430')).toEqual([]);
  });

  it('lists a date only some provinces keep once, by its commonest name', () => {
    expect(list('CA', '20260201', '20260228')).toEqual([
      '2026-02-16 Family Day in 8',
    ]);
    expect(list('CA', '20261001', '20261031')).toEqual([
      '2026-10-12 Thanksgiving in 9',
    ]);
  });

  // Mexico has no states in the package; rules of Malaysia end in some year.
  it.each(['CA', 'MX', 'MY', 'US'])(
    'lists for %s the dates that it or one of its states keeps',
    (country) => {
      const dates = (state: string | null) =>
        holidays
          .between(
            { country, state },
            epochDay('20260101'),
            epochDay('20261231'),
            { locale: 'en' }
          )
          .filter(({ states }) => states === null)
          .map(({ date }) => date);
      const each = holidays
        .states(country, 'en')
        .flatMap(({ code }) => dates(code));
      const whole = list(country, '20260101', '20261231').map((words) =>
        epochDay(words.slice(0, 10).replaceAll('-', ''))
      );
      expect([...new Set(whole)]).toEqual(
        [...new Set([...dates(null), ...each])].sort((a, b) => a - b)
      );
    },
    20_000
  );

  it('names Quebec holidays in French', () => {
    expect(list('CA-QC', '20260101', '20261231', 'fr')).toEqual([
      '2026-01-01 Nouvel An',
      '2026-04-03 Vendredi saint',
      '2026-05-18 Journée nationale des patriotes',
      '2026-06-24 Fête nationale du Québec',
      '2026-07-01 Fête du Canada',
      '2026-09-07 Fête du travail',
      '2026-10-12 Action de grâce',
      '2026-12-25 Noël',
    ]);
  });

  it('lists the German holidays of every state', () => {
    expect(national('DE', '20260101', '20261231', 'de')).toEqual([
      '2026-01-01 Neujahr',
      '2026-04-03 Karfreitag',
      '2026-04-06 Ostermontag',
      '2026-05-01 Maifeiertag',
      '2026-05-14 Christi Himmelfahrt',
      '2026-05-25 Pfingstmontag',
      '2026-10-03 Tag der Deutschen Einheit',
      '2026-12-25 1. Weihnachtstag',
      '2026-12-26 2. Weihnachtstag',
    ]);
  });

  it('lists a holiday of several days on each', () => {
    expect(list('CN', '20260217', '20260228')).toHaveLength(3);
  });

  it('gives other types only when asked', () => {
    expect(national('US', '20261224', '20261224')).toEqual([]);
    expect(
      national('US', '20261224', '20261224', 'en', ['public', 'optional'])
    ).toEqual(['2026-12-24 Christmas Eve']);
  });

  it('throws on a region the package does not have', () => {
    expect(() => list('US-ZZ', '20260101', '20261231')).toThrow('US-ZZ');
    expect(() => list('ZZ', '20260101', '20261231')).toThrow('ZZ');
  });
});

describe('HolidayCalendar regions', () => {
  it('names countries in the asked language', () => {
    const german = holidays.countries('de');
    expect(german.find((c) => c.code === 'CA')?.name).toBe('Kanada');
    expect(german.length).toBeGreaterThan(200);
  });

  it('lists states, and none for a country without them', () => {
    expect(holidays.states('CA', 'en')).toContainEqual({
      code: 'QC',
      name: 'Quebec',
    });
    expect(holidays.states('MC', 'en')).toEqual([]);
  });

  it('finds the country of a time zone, by an alias too', () => {
    const found = (country: string) => ({ status: 'found', country });
    expect(holidays.countryOf('America/New_York')).toEqual(found('US'));
    expect(holidays.countryOf('US/Eastern')).toEqual(found('US'));
    expect(holidays.countryOf('America/Montreal')).toEqual(found('CA'));
    expect(holidays.countryOf('Europe/Berlin')).toEqual(found('DE'));
  });

  it('does not guess a country for a shared or unknown time zone', () => {
    expect(holidays.countryOf('Europe/Zurich')).toEqual({
      status: 'shared',
      countries: ['CH', 'LI'],
    });
    for (const zone of ['Etc/GMT', 'Mars/Olympus', '']) {
      expect(holidays.countryOf(zone)).toEqual({ status: 'unknown' });
    }
  });
});
