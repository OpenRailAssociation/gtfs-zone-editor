/**
 * The Localization modal: the display units, and the country and state whose
 * holidays the calendars show. Units belong to this browser and reload the
 * page; its URL state brings the same feed and this modal back. The holidays
 * belong to the open feed and change in place.
 */

import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import { getUnits, setUnits, type Units } from '../utils/units';
import { HolidayRegionPicker } from './holiday-region-picker';
import { storeAndReload } from './reload-setting';

const UNITS_ID = 'localization-units';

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

function bindUnits(feed: EditorFeed): void {
  const select = document.getElementById(UNITS_ID);
  if (!(select instanceof HTMLSelectElement)) {
    throw new Error(`[LocalizationModal] no select ${UNITS_ID}`);
  }
  const before = select.value;
  select.addEventListener('change', () => {
    void storeAndReload(feed, () => setUnits(select.value as Units)).then(
      (reloading) => {
        if (!reloading) {
          select.value = before;
        }
      }
    );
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
      bindUnits(feed);
      mountHolidays(feed);
    },
  });
}
