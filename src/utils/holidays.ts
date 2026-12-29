/**
 * Holidays of a country, or of one of its states or provinces, from the
 * `date-holidays` package. The package holds every country's rules, so
 * `loadHolidays` imports it on first use, outside the initial bundle.
 * docs/adr/0003-service-day-types-and-holidays.md
 */

import type Holidays from 'date-holidays';
import type { HolidaysTypes } from 'date-holidays';
import {
  epochDay,
  type EpochDay,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import { yieldToEventLoop } from './async-yield';

/** Where holidays are taken from: `{ country: 'CA', state: 'QC' }`. */
export interface HolidayRegion {
  /** ISO 3166-1 alpha-2, upper case. */
  country: string;
  /**
   * The package's code of a state or province; null for the whole country, the
   * holidays of its states and provinces included.
   */
  state: string | null;
}

export type HolidayType = HolidaysTypes.HolidayType;

export interface Holiday {
  date: EpochDay;
  /** In the asked language when the package has it. */
  name: string;
  type: HolidayType;
  /** A day off in place of a holiday that falls on a weekend, say. */
  substitute: boolean;
  /** The date a substitute stands for, when the package lists that one too. */
  substituteFor: EpochDay | null;
  /** The states or provinces that keep it; null when the region asked does. */
  states: string[] | null;
}

export interface RegionOption {
  code: string;
  name: string;
}

/** The country a time zone belongs to, or why there is not one. */
export type CountryMatch =
  | { status: 'found'; country: string }
  | { status: 'shared'; countries: string[] }
  | { status: 'unknown' };

export interface HolidayOptions {
  /** ISO 639-1 language of the names. */
  locale: string;
  /** Only public holidays when left out. */
  types?: readonly HolidayType[];
}

type HolidaysClass = typeof Holidays;

/** A region's rules, and the years already worked out from them. */
interface RegionSource {
  source: Holidays;
  years: Map<number, HolidaysTypes.Holiday[]>;
}

/** A country's rules and those of its states, with the states of each. */
interface CombinedSource extends RegionSource {
  states: Map<string, string[]>;
}

const DAY_MS = 86_400_000;
/** Days a substitute may be away from its holiday. */
const SUBSTITUTE_REACH = 7;
/** Countries whose zones are read before the page gets a turn. */
const COUNTRIES_PER_TURN = 20;

/**
 * Date and time of an instant in a zone, as the package wants them. The zone
 * can be an offset (`+09:00`), which not every `Intl` takes.
 */
function partsIn(instant: Date, zone: string) {
  const offset = /^([+-])(\d{2}):(\d{2})$/.exec(zone);
  const minutes = offset ? Number(offset[2]) * 60 + Number(offset[3]) : 0;
  const date = new Date(
    +instant + (offset?.[1] === '-' ? -1 : 1) * minutes * 60_000
  );
  const timeZone = offset ? 'UTC' : zone;
  const parts: Record<string, number> = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(date)) {
    parts[type] = Number(value);
  }
  const { year, month, day, hour, minute, second } = parts;
  return { year, month, day, hour, minute, second };
}

/**
 * The package's own adapters need `Temporal`, which not every browser has, or
 * all of moment-timezone. Only calendar days are read here, so a holiday's
 * start and end stay wall-clock times, pinned to UTC; the zone matters only
 * for the day an equinox falls on.
 */
const TIMEZONE_ADAPTER = {
  toTimezone: (local: string): Date => new Date(`${local.replace(' ', 'T')}Z`),
  fromTimezone: partsIn,
};

/** The runtime's name for a zone or any alias of it; null for no zone. */
function canonicalZone(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
    }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** `zones` by the runtime's names, so an alias (`US/Eastern`) finds its zone. */
function canonicalized(zones: Map<string, string[]>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [zone, countries] of zones) {
    const canonical = canonicalZone(zone);
    if (canonical !== null) {
      const known = out.get(canonical) ?? [];
      out.set(canonical, [...new Set([...known, ...countries])].sort());
    }
  }
  return out;
}

/** The name of a substitute's holiday: the package appends " (substitute)". */
function baseName(holiday: HolidaysTypes.Holiday): string {
  const at = holiday.name.lastIndexOf(' (');
  return holiday.substitute && at > 0
    ? holiday.name.slice(0, at)
    : holiday.name;
}

/** The package declares these as a class without its fields. */
function rulesOf(source: Holidays): HolidaysTypes.HolidayRule[] {
  return source.getRules() as unknown as HolidaysTypes.HolidayRule[];
}

function byName(locale: string): (a: RegionOption, b: RegionOption) => number {
  const { compare } = new Intl.Collator(locale);
  return (a, b) => compare(a.name, b.name);
}

/** The loaded package. Every method is synchronous. */
export class HolidayCalendar {
  private readonly all: Holidays;
  private readonly regions = new Map<string, RegionSource>();
  /** Per country, locale and types; null for a country without states. */
  private readonly combined = new Map<string, CombinedSource | null>();
  /** Countries per zone the package lists. */
  private readonly zones = new Map<string, string[]>();
  /** Countries per canonical name of those zones. */
  private canonicalZones: Map<string, string[]> | null = null;

  private constructor(private readonly Package: HolidaysClass) {
    this.all = new Package({ timezoneAdapter: TIMEZONE_ADAPTER });
  }

  /** Reads the zones of every country, in turns so the page stays usable. */
  static async open(Package: HolidaysClass): Promise<HolidayCalendar> {
    const calendar = new HolidayCalendar(Package);
    await calendar.readZones();
    return calendar;
  }

  /** Every country with holidays, by name. */
  countries(locale: string): RegionOption[] {
    const names = new Intl.DisplayNames(locale, {
      type: 'region',
      fallback: 'none',
    });
    return Object.entries(this.all.getCountries(locale))
      .map(([code, name]) => ({ code, name: names.of(code) ?? name }))
      .sort(byName(locale));
  }

  /** A country's states or provinces, by name; empty when it has none. */
  states(country: string, locale: string): RegionOption[] {
    return Object.entries(this.all.getStates(country, locale) ?? {})
      .map(([code, name]) => ({ code, name }))
      .sort(byName(locale));
  }

  /** The country whose zones, as the package lists them, hold `timezone`. */
  countryOf(timezone: string): CountryMatch {
    let countries = this.zones.get(timezone);
    if (!countries) {
      const canonical = canonicalZone(timezone);
      if (canonical === null) {
        return { status: 'unknown' };
      }
      this.canonicalZones ??= canonicalized(this.zones);
      countries = this.canonicalZones.get(canonical) ?? [];
    }
    if (countries.length === 0) {
      return { status: 'unknown' };
    }
    return countries.length === 1
      ? { status: 'found', country: countries[0] }
      : { status: 'shared', countries };
  }

  /**
   * Holidays from `first` to `last`, both included, by date. One lasting
   * several days is listed on each. A substitute counts as the type of the
   * holiday it stands for as well as its own.
   *
   * For a whole country, a date that only some of its states or provinces keep
   * is listed once, under the name most of them give it.
   */
  between(
    region: HolidayRegion,
    first: EpochDay,
    last: EpochDay,
    { locale, types = ['public'] }: HolidayOptions
  ): Holiday[] {
    const own = this.listed(this.region(region, locale), first, last, types);
    const combined =
      region.state === null
        ? this.combinedRegion(region.country, locale, types)
        : null;
    if (!combined) {
      return own.map(({ holiday }) => holiday);
    }
    const dates = new Set(own.map(({ holiday }) => holiday.date));
    const regional = new Map<EpochDay, Holiday & { states: string[] }>();
    for (const { holiday, rule } of this.listed(combined, first, last, types)) {
      const states = combined.states.get(rule);
      if (dates.has(holiday.date) || !states) {
        continue;
      }
      const same = regional.get(holiday.date);
      const known = same?.states ?? [];
      regional.set(holiday.date, {
        ...(same && known.length >= states.length ? same : holiday),
        states: [...new Set([...known, ...states])],
      });
    }
    return [...own.map(({ holiday }) => holiday), ...regional.values()].sort(
      (a, b) => a.date - b.date
    );
  }

  /** The holidays of one source, with the rule behind each. */
  private listed(
    { source, years }: RegionSource,
    first: EpochDay,
    last: EpochDay,
    types: readonly HolidayType[]
  ): { holiday: Holiday; rule: string }[] {
    // A year either side: a substitute or a long holiday can cross new year.
    const listed: HolidaysTypes.Holiday[] = [];
    const lastYear = new Date(last * DAY_MS).getUTCFullYear();
    for (
      let year = new Date(first * DAY_MS).getUTCFullYear() - 1;
      year <= lastYear + 1;
      year++
    ) {
      let holidays = years.get(year);
      if (!holidays) {
        years.set(year, (holidays = source.getHolidays(year)));
      }
      listed.push(...holidays);
    }
    const dayOf = (holiday: HolidaysTypes.Holiday): EpochDay =>
      epochDay(holiday.date.slice(0, 10));
    const originals = new Map<string, HolidaysTypes.Holiday[]>();
    for (const holiday of listed) {
      if (!holiday.substitute) {
        const same = originals.get(holiday.name);
        if (same) {
          same.push(holiday);
        } else {
          originals.set(holiday.name, [holiday]);
        }
      }
    }

    const out: { holiday: Holiday; rule: string }[] = [];
    for (const holiday of listed) {
      const start = dayOf(holiday);
      const original = holiday.substitute
        ? originals
            .get(baseName(holiday))
            ?.find((o) => Math.abs(dayOf(o) - start) <= SUBSTITUTE_REACH)
        : undefined;
      if (
        !types.includes(holiday.type) &&
        !(original && types.includes(original.type))
      ) {
        continue;
      }
      const days = Math.max(
        1,
        Math.round((+holiday.end - +holiday.start) / DAY_MS)
      );
      for (let date = start; date < start + days; date++) {
        if (first <= date && date <= last) {
          out.push({
            rule: holiday.rule,
            holiday: {
              date,
              name: holiday.name,
              type: holiday.type,
              substitute: holiday.substitute === true,
              substituteFor: original ? dayOf(original) : null,
              states: null,
            },
          });
        }
      }
    }
    return out.sort((a, b) => a.holiday.date - b.holiday.date);
  }

  /**
   * The country with the rules of its states added. One source, since working
   * out a year for each of 51 states takes a third of a second.
   */
  private combinedRegion(
    country: string,
    locale: string,
    types: readonly HolidayType[]
  ): CombinedSource | null {
    const key = `${country} ${locale} ${types.join()}`;
    let combined = this.combined.get(key);
    if (combined === undefined) {
      combined = this.combine(country, locale, types);
      this.combined.set(key, combined);
    }
    return combined;
  }

  private combine(
    country: string,
    locale: string,
    types: readonly HolidayType[]
  ): CombinedSource | null {
    const codes = Object.keys(this.all.getStates(country) ?? {});
    if (codes.length === 0) {
      return null;
    }
    const source = this.open({ country, state: null }, locale);
    const national = new Set(
      rulesOf(source)
        .filter(({ type }) => type && types.includes(type))
        .map(({ rule }) => rule)
    );
    const states = new Map<string, string[]>();
    for (const code of codes) {
      const rules = rulesOf(new this.Package({ country, state: code }));
      for (const { rule, ...options } of rules) {
        if (
          !options.type ||
          !types.includes(options.type) ||
          national.has(rule)
        ) {
          continue;
        }
        const known = states.get(rule);
        if (known) {
          known.push(code);
          continue;
        }
        states.set(rule, [code]);
        source.setHoliday(rule, {
          ...options,
          // `getRules` gives dates here, `setHoliday` takes only text.
          ...(options.active && {
            active: options.active.map(({ from, to }) => ({
              from: from && new Date(from).toISOString(),
              to: to && new Date(to).toISOString(),
            })),
          }),
        });
      }
    }
    return { source, years: new Map(), states };
  }

  private region(
    { country, state }: HolidayRegion,
    locale: string
  ): RegionSource {
    const key = `${country} ${state ?? ''} ${locale}`;
    let region = this.regions.get(key);
    if (!region) {
      const states = this.all.getStates(country) ?? {};
      if (
        !(country in this.all.getCountries()) ||
        (state !== null && !(state in states))
      ) {
        throw new Error(
          `[Holidays] no region ${[country, state].filter(Boolean).join('-')}`
        );
      }
      region = {
        source: this.open({ country, state }, locale),
        years: new Map(),
      };
      this.regions.set(key, region);
    }
    return region;
  }

  private open({ country, state }: HolidayRegion, locale: string): Holidays {
    const source = new this.Package(
      { country, ...(state !== null && { state }) },
      { timezoneAdapter: TIMEZONE_ADAPTER }
    );
    // The country's own variant first: "Labor Day" in the US, from `en-us`.
    const variants = source
      .getLanguages()
      .filter((language) => language.split('-')[0] === locale);
    source.setLanguages([...variants, locale]);
    return source;
  }

  private async readZones(): Promise<void> {
    const countries = Object.keys(this.all.getCountries());
    for (const [index, country] of countries.entries()) {
      if (index % COUNTRIES_PER_TURN === 0) {
        await yieldToEventLoop();
      }
      // The package parses only the rules of the types asked for, and it is
      // the parsing that makes 200 countries slow.
      const source = new this.Package(country, { types: ['school'] });
      for (const zone of source.getTimezones()) {
        this.zones.set(zone, [...(this.zones.get(zone) ?? []), country]);
      }
    }
    await yieldToEventLoop();
  }
}

let loading: Promise<HolidayCalendar> | null = null;

/** The holiday calendar, importing the package the first time. */
export function loadHolidays(): Promise<HolidayCalendar> {
  if (!loading) {
    loading = import('date-holidays').then(({ default: Package }) =>
      HolidayCalendar.open(Package)
    );
    loading.catch((err: unknown) => {
      console.error('[Holidays] could not load date-holidays', err);
      loading = null;
    });
  }
  return loading;
}
