/**
 * The feed's holidays and the picker of whose they are: the country and state
 * the user chose, else the country of the agency's time zone. The package
 * behind them loads after the calendar is drawn; until then, or when it
 * fails, `on` and `between` give no holidays and the picker says why.
 * docs/adr/0003-service-day-types-and-holidays.md
 */

import { getLocale } from 'gtfs-zone-web-common/i18n/index';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import {
  epochDay,
  type EpochDay,
} from 'gtfs-zone-web-common/gtfs/service-rule';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import { listWords } from '../utils/calendar-words';
import { yearOf } from '../utils/calendar-grid';
import {
  loadHolidays,
  type CountryMatch,
  type Holiday,
  type HolidayCalendar,
  type HolidayRegion,
} from '../utils/holidays';

export type HolidayFeed = Pick<
  EditorFeed,
  'table' | 'holidayRegion' | 'setHolidayRegion' | 'onHolidayRegionChanged'
>;

/** A holiday kept by more states than this gives their number. */
const NAMED_STATES = 2;

/** Pickers can be on screen twice, so their field ids are numbered. */
let pickers = 0;

export class HolidayRegionPicker {
  private readonly id = `holiday-${++pickers}`;
  private calendar: HolidayCalendar | null = null;
  private failed = false;
  /** Holidays by date, per region and year. */
  private years = new Map<string, Map<EpochDay, Holiday[]>>();
  private match: { timezone: string; match: CountryMatch } | null = null;

  /** `onChange` runs when the holidays may differ, to redraw the calendar. */
  constructor(
    private readonly feed: HolidayFeed,
    private readonly onChange: () => void
  ) {
    // The feed outlives a modal's picker and nothing tells the picker that it
    // closed, so the subscription must not keep it, or its view, in memory.
    const self = new WeakRef(this);
    const unsubscribe = feed.onHolidayRegionChanged(() => {
      const picker = self.deref();
      if (picker) {
        picker.onChange();
      } else {
        unsubscribe();
      }
    });
  }

  async load(): Promise<void> {
    if (this.calendar) {
      return;
    }
    if (this.failed) {
      this.failed = false;
      this.onChange();
    }
    try {
      this.calendar = await loadHolidays();
    } catch {
      // `loadHolidays` logged it; the picker shows it.
      this.failed = true;
    }
    this.onChange();
  }

  /**
   * Holidays on one day, public ones only. The name of one that not the whole
   * country keeps says who does.
   */
  on(day: EpochDay): readonly Holiday[] {
    const region = this.region();
    if (!this.calendar || !region) {
      return [];
    }
    const year = yearOf(day);
    const key = `${region.country} ${region.state ?? ''} ${year}`;
    let days = this.years.get(key);
    if (!days) {
      days = new Map();
      this.years.set(key, days);
      try {
        for (const holiday of this.calendar.between(
          region,
          epochDay(`${year}0101`),
          epochDay(`${year}1231`),
          { locale: getLocale() }
        )) {
          days.set(holiday.date, [
            ...(days.get(holiday.date) ?? []),
            { ...holiday, name: this.nameWithStates(holiday, region.country) },
          ]);
        }
      } catch (error) {
        console.error(`[HolidayRegionPicker] no holidays for ${key}:`, error);
      }
    }
    return days.get(day) ?? [];
  }

  private nameWithStates({ name, states }: Holiday, country: string): string {
    if (states === null || !this.calendar) {
      return name;
    }
    const named = this.calendar
      .states(country, getLocale())
      .filter(({ code }) => states.includes(code));
    return t('cal.holiday.inStates', {
      name,
      states:
        named.length <= NAMED_STATES
          ? listWords(named.map((state) => state.name))
          : t('cal.holiday.stateCount', { count: named.length }),
    });
  }

  /** The dates with holidays from `first` to `last`, both included. */
  between(first: EpochDay, last: EpochDay): EpochDay[] {
    const out: EpochDay[] = [];
    for (let day = first; day <= last; day++) {
      if (this.on(day).length > 0) {
        out.push(day);
      }
    }
    return out;
  }

  /** Whether holidays can be listed, or why not. */
  get status(): 'loading' | 'failed' | 'noRegion' | 'ready' {
    if (!this.calendar) {
      return this.failed ? 'failed' : 'loading';
    }
    return this.region() ? 'ready' : 'noRegion';
  }

  private timezone(): string {
    return this.feed.table('agency')[0]?.agency_timezone ?? '';
  }

  private zoneMatch(): CountryMatch {
    const timezone = this.timezone();
    if (this.match?.timezone !== timezone) {
      this.match = {
        timezone,
        match:
          timezone === '' || !this.calendar
            ? { status: 'unknown' }
            : this.calendar.countryOf(timezone),
      };
    }
    return this.match.match;
  }

  private region(): HolidayRegion | null {
    if (!this.calendar) {
      return null;
    }
    const chosen = this.feed.holidayRegion;
    if (chosen) {
      return chosen;
    }
    const match = this.zoneMatch();
    return match.status === 'found'
      ? { country: match.country, state: null }
      : null;
  }

  /** The country's name, and the state's after it. */
  private regionName(calendar: HolidayCalendar, region: HolidayRegion): string {
    const name = (options: { code: string; name: string }[], code: string) =>
      options.find((o) => o.code === code)?.name ?? code;
    const country = name(calendar.countries(getLocale()), region.country);
    return region.state === null
      ? country
      : `${name(calendar.states(region.country, getLocale()), region.state)}, ${country}`;
  }

  /** Where the region comes from, or why there is none. */
  private explanation(calendar: HolidayCalendar): string {
    const timezone = this.timezone();
    const region = this.region();
    if (region && this.feed.holidayRegion) {
      return t('cal.holiday.chosen', {
        region: this.regionName(calendar, region),
      });
    }
    if (region) {
      return t('cal.holiday.fromZone', {
        region: this.regionName(calendar, region),
        zone: timezone,
      });
    }
    const match = this.zoneMatch();
    if (match.status === 'shared') {
      const countries = calendar.countries(getLocale());
      return t('cal.holiday.sharedZone', {
        zone: timezone,
        countries: listWords(
          match.countries.map(
            (code) => countries.find((c) => c.code === code)?.name ?? code
          )
        ),
      });
    }
    return timezone === ''
      ? t('cal.holiday.noZone')
      : t('cal.holiday.unknownZone', { zone: timezone });
  }

  /** The country and state selects, with where the choice comes from. */
  render(): string {
    const { calendar } = this;
    if (!calendar) {
      return this.failed
        ? `<p class="flex flex-wrap items-center gap-2 text-sm" role="status">${escapeHtml(t('cal.holiday.failed'))}
            <button type="button" class="btn btn-xs" data-holiday-retry data-focus="holiday-retry">${escapeHtml(t('cal.holiday.retry'))}</button></p>`
        : `<p class="flex items-center gap-2 text-sm opacity-70" role="status"><span class="loading loading-spinner loading-xs"></span>${escapeHtml(t('cal.holiday.loading'))}</p>`;
    }
    const region = this.region();
    const locale = getLocale();
    const match = this.zoneMatch();
    const options = (
      list: { code: string; name: string }[],
      selected: string | null
    ) =>
      list
        .map(
          ({ code, name }) =>
            `<option value="${escapeHtml(code)}"${code === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`
        )
        .join('');
    const countries = calendar.countries(locale);
    const shared =
      match.status === 'shared'
        ? countries.filter(({ code }) => match.countries.includes(code))
        : [];
    const states = region ? calendar.states(region.country, locale) : [];
    const noStates = !region
      ? t('cal.holiday.countryFirst')
      : states.length === 0
        ? t('cal.holiday.noStates')
        : '';
    const followZone = this.feed.holidayRegion
      ? `<button type="button" class="btn btn-sm btn-outline" data-holiday-follow data-focus="holiday-follow">${escapeHtml(t('cal.holiday.followZone'))}</button>`
      : '';
    return `
      <div class="space-y-2" data-holiday-picker>
        <p class="text-sm${region ? ' opacity-70' : ''}">${escapeHtml(this.explanation(calendar))}${region?.state === null && states.length > 0 ? ` ${escapeHtml(t('cal.holiday.allStates'))}` : ''}</p>
        <div class="flex flex-wrap items-end gap-2">
          <fieldset class="fieldset min-w-0 flex-1 basis-44"><label class="label" for="${this.id}-country">${escapeHtml(t('cal.holiday.country'))}</label>
            <select id="${this.id}-country" class="select select-bordered w-full" data-holiday-country data-focus="holiday-country">
              ${region ? '' : `<option value="" selected disabled>${escapeHtml(t('cal.holiday.chooseCountry'))}</option>`}
              ${shared.length > 0 ? `${options(shared, region?.country ?? null)}<option disabled>${'\u2500'.repeat(8)}</option>` : ''}
              ${options(
                countries.filter((c) => !shared.includes(c)),
                region?.country ?? null
              )}
            </select>
          </fieldset>
          <fieldset class="fieldset min-w-0 flex-1 basis-44"${noStates ? ` title="${escapeHtml(noStates)}"` : ''}><label class="label" for="${this.id}-state">${escapeHtml(t('cal.holiday.state'))}</label>
            <select id="${this.id}-state" class="select select-bordered w-full" data-holiday-state data-focus="holiday-state"${noStates ? ' disabled' : ''}>
              <option value="">${escapeHtml(t('cal.holiday.wholeCountry'))}</option>
              ${options(states, region?.state ?? null)}
            </select>
          </fieldset>
        </div>
        ${followZone}
      </div>`;
  }

  /** Handle the picker's own events under `root`. */
  bind(root: HTMLElement): void {
    root.addEventListener('change', (event) => {
      const select = event.target as HTMLSelectElement;
      if (select.matches('[data-holiday-country]')) {
        void this.choose({ country: select.value, state: null });
      } else if (select.matches('[data-holiday-state]')) {
        const country = this.region()?.country;
        if (country) {
          void this.choose({ country, state: select.value || null });
        }
      }
    });
    root.addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target.closest('[data-holiday-follow]')) {
        void this.choose(null);
      } else if (target.closest('[data-holiday-retry]')) {
        void this.load();
      }
    });
  }

  private async choose(region: HolidayRegion | null): Promise<void> {
    try {
      await this.feed.setHolidayRegion(region);
    } catch (error) {
      console.error('[HolidayRegionPicker] region not saved:', error);
      notify.error(t('cal.holiday.notSaved'));
      // Puts the selects back on the region that is still set.
      this.onChange();
    }
  }
}
