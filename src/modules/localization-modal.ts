/**
 * The Localization modal: the language, the display units, and the country
 * and state whose holidays the calendars show. Language and units belong to
 * this browser and reload the page; its URL state brings the same feed and
 * this modal back. The holidays belong to the open feed and change in place.
 */

import {
  getLocale,
  LOCALES,
  setLocale,
  type Locale,
} from 'gtfs-zone-web-common/i18n/index';
import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import { getUnits, setUnits, type Units } from '../utils/units';
import { HolidayRegionPicker } from './holiday-region-picker';

const LANGUAGE_ID = 'localization-language';
const UNITS_ID = 'localization-units';

/** Each language in its own words, so it is found in any other. */
const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  fr: 'Français',
  de: 'Deutsch',
};

function selectField(
  id: string,
  label: string,
  options: { value: string; name: string }[],
  selected: string
): string {
  return `<fieldset class="fieldset">
    <label class="label" for="${id}">${escapeHtml(label)}</label>
    <select id="${id}" class="select select-bordered w-full">
      ${options
        .map(
          ({ value, name }) =>
            `<option value="${value}"${value === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`
        )
        .join('')}
    </select>
  </fieldset>`;
}

/** Ask before a reload that loses the edits of a session without storage. */
async function confirmReload(feed: EditorFeed): Promise<boolean> {
  if (!feed.isOpen || feed.persistence !== 'session' || feed.version === 0) {
    return true;
  }
  let confirmed = false;
  await showModal({
    title: escapeHtml(t('localization.reloadTitle')),
    body: `<p class="text-sm">${escapeHtml(t('localization.reloadBody', { count: feed.version }))}</p>`,
    actions: [
      { label: t('common.cancel'), onClick: () => {} },
      {
        label: t('localization.reload'),
        className: 'btn-error',
        onClick: () => {
          confirmed = true;
        },
      },
    ],
    enterAction: null,
    escapeAction: 0,
  });
  return confirmed;
}

/** Store a setting that is read at boot, then reload; false when cancelled. */
async function storeAndReload(
  feed: EditorFeed,
  store: () => void
): Promise<boolean> {
  if (feed.isOpen) {
    await feed.settled();
  }
  if (!(await confirmReload(feed))) {
    return false;
  }
  store();
  window.location.reload();
  return true;
}

function bindReloading(
  feed: EditorFeed,
  id: string,
  store: (value: string) => void
): void {
  const select = document.getElementById(id);
  if (!(select instanceof HTMLSelectElement)) {
    throw new Error(`[LocalizationModal] no select ${id}`);
  }
  const before = select.value;
  select.addEventListener('change', () => {
    storeAndReload(feed, () => store(select.value))
      .then((reloading) => {
        if (!reloading) {
          select.value = before;
        }
      })
      .catch((error: unknown) => {
        console.error('[LocalizationModal] setting not changed:', error);
        select.value = before;
        notify.error(
          t('localization.notChanged', {
            message: error instanceof Error ? error.message : String(error),
          })
        );
      });
  });
}

function mountHolidays(feed: EditorFeed): void {
  const root = document.querySelector<HTMLElement>(
    '[data-localization-holidays]'
  );
  if (!root) {
    throw new Error('[LocalizationModal] no holidays to fill');
  }
  if (!feed.isOpen) {
    root.innerHTML = `<p class="text-sm">${escapeHtml(t('localization.noFeed'))}</p>`;
    return;
  }
  const picker = new HolidayRegionPicker(feed, () => draw());
  const draw = (): void => {
    if (!root.isConnected) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const focus = root.contains(active) ? active?.dataset.focus : undefined;
    root.innerHTML = picker.render();
    if (focus !== undefined) {
      (
        root.querySelector<HTMLElement>(
          `[data-focus="${CSS.escape(focus)}"]`
        ) ?? root.querySelector<HTMLElement>('[data-holiday-country]')
      )?.focus({ preventScroll: true });
    }
  };
  draw();
  picker.bind(root);
  void picker.load();
}

export async function showLocalizationModal(feed: EditorFeed): Promise<void> {
  await showModal({
    title: escapeHtml(t('nav.localization')),
    body: `
      <div class="space-y-3">
        ${selectField(
          LANGUAGE_ID,
          t('localization.language'),
          LOCALES.map((value) => ({ value, name: LOCALE_NAMES[value] })),
          getLocale()
        )}
        ${selectField(
          UNITS_ID,
          t('localization.units'),
          [
            { value: 'metric', name: t('localization.metric') },
            { value: 'imperial', name: t('localization.imperial') },
          ],
          getUnits()
        )}
        <fieldset class="fieldset">
          <legend class="fieldset-legend">${escapeHtml(t('localization.holidays'))}</legend>
          <div data-localization-holidays></div>
        </fieldset>
      </div>`,
    actions: [{ label: t('common.close'), onClick: () => {} }],
    escapeAction: 0,
    boxClassName: 'max-w-xl',
    onMount: () => {
      bindReloading(feed, LANGUAGE_ID, (value) => setLocale(value as Locale));
      bindReloading(feed, UNITS_ID, (value) => setUnits(value as Units));
      mountHolidays(feed);
    },
  });
}
