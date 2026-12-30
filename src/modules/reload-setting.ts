/**
 * Settings that are read at boot, so changing one reloads the page: the
 * language and the units. The reload waits until every edit is saved, asks
 * first when the session has no storage to save them in, and opens the same
 * feed again without the load modal.
 */

import { setLocale, type Locale } from 'gtfs-zone-web-common/i18n/index';
import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';

/** Set in this tab for the one boot that follows a changed setting. */
const REOPEN_KEY = 'reopen-feed';

/** Whether this boot follows a changed setting with a feed open; once only. */
export function takeReopenFeed(): boolean {
  const reopen = sessionStorage.getItem(REOPEN_KEY) !== null;
  sessionStorage.removeItem(REOPEN_KEY);
  return reopen;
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

/** Store a setting, then reload; false when cancelled or failed. */
export async function storeAndReload(
  feed: EditorFeed,
  store: () => void
): Promise<boolean> {
  try {
    if (feed.isOpen) {
      await feed.settled();
    }
    if (!(await confirmReload(feed))) {
      return false;
    }
    store();
    if (feed.isOpen && feed.persistence === 'opfs') {
      sessionStorage.setItem(REOPEN_KEY, '1');
    }
  } catch (error) {
    console.error('[ReloadSetting] setting not changed:', error);
    notify.error(
      t('localization.notChanged', {
        message: error instanceof Error ? error.message : String(error),
      })
    );
    return false;
  }
  window.location.reload();
  return true;
}

/**
 * Put the navbar's language menu behind `storeAndReload`. The menu's own click
 * handlers sit on its options and reload at once, so the click is taken in the
 * capture phase, before it gets to them.
 */
export function guardLanguageMenu(navbar: HTMLElement, feed: EditorFeed): void {
  navbar.addEventListener(
    'click',
    (event) => {
      const option = (event.target as Element).closest<HTMLElement>(
        '[data-locale-option]'
      );
      if (!option) {
        return;
      }
      event.stopPropagation();
      // The menu is open while it holds the focus.
      option.blur();
      void storeAndReload(feed, () =>
        setLocale(option.dataset.localeOption as Locale)
      );
    },
    true
  );
}
