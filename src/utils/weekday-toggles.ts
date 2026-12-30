import { t } from '../i18n/messages';

/**
 * The weekly pattern of the new service modal: one button per `calendar.txt`
 * weekday field, all off. Markup and classes only; the modal wires the clicks.
 */

// Days of the week in US format (Sunday first)
const DAYS_OF_WEEK = [
  { key: 'sunday', label: t('weekday.sun') },
  { key: 'monday', label: t('weekday.mon') },
  { key: 'tuesday', label: t('weekday.tue') },
  { key: 'wednesday', label: t('weekday.wed') },
  { key: 'thursday', label: t('weekday.thu') },
  { key: 'friday', label: t('weekday.fri') },
  { key: 'saturday', label: t('weekday.sat') },
] as const;

export function renderWeekdayToggles(): string {
  const toggles = DAYS_OF_WEEK.map(
    ({ key, label }) =>
      `<button type="button" class="btn btn-outline btn-xs day-toggle" data-day="${key}" aria-pressed="false">${label}</button>`
  ).join('');
  return `<div class="day-toggles flex gap-1 text-xs">${toggles}</div>`;
}

/** Show a day's button as on or off. */
export function setWeekdayToggle(button: HTMLElement, on: boolean): void {
  button.classList.remove('btn-primary', 'btn-outline');
  button.classList.add(on ? 'btn-primary' : 'btn-outline');
  button.setAttribute('aria-pressed', String(on));
}
