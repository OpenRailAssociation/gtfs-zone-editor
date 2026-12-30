/**
 * The Service Calendar modal: `ServiceCalendarView` in web-common's plain
 * modal rather than its calendar modal, whose grid has no day selection.
 */

import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import { renderModalLoading } from '../utils/modal-loading';
import { FULL_SCREEN_MODAL_BOX } from '../utils/modal-box';
import { onPageDiffChanged } from './page-diff';
import { ServiceCalendarView } from './service-calendar-view';

export interface CalendarModalDeps {
  feed: EditorFeed;
  onServiceClick: (service_id: string) => void;
  onRemovedServiceClick: (service_id: string) => void;
}

export async function showCalendarModal(
  deps: CalendarModalDeps
): Promise<void> {
  const t0 = performance.now();
  let unsubscribe = (): void => {};
  try {
    await showModal({
      title: escapeHtml(t('cal.title')),
      body: `<div data-calendar-root class="flex min-h-0 flex-1 flex-col">${renderModalLoading()}</div>`,
      actions: [{ label: t('common.close'), onClick: () => {} }],
      enterAction: 0,
      escapeAction: 0,
      boxClassName: FULL_SCREEN_MODAL_BOX,
      bodyScroll: false,
      onMount: (close) => {
        const root = document.querySelector<HTMLElement>(
          '[data-calendar-root]'
        );
        if (!root) {
          throw new Error('[CalendarModal] no modal to fill');
        }
        const leave = (go: (id: string) => void) => (id: string) => {
          close();
          go(id);
        };
        const view = new ServiceCalendarView(
          {
            feed: deps.feed,
            onServiceClick: leave(deps.onServiceClick),
            onRemovedServiceClick: leave(deps.onRemovedServiceClick),
          },
          'window'
        );

        const load = async (): Promise<boolean> => {
          try {
            await view.load();
            return root.isConnected;
          } catch (error) {
            console.error('[CalendarModal] load failed:', error);
            notify.error(
              error instanceof Error ? error.message : String(error)
            );
            return false;
          }
        };
        void load().then((loaded) => {
          if (loaded) {
            root.innerHTML = view.html();
            view.mount(root);
            console.log(
              `[CalendarModal] opened in ${Math.round(performance.now() - t0)}ms`
            );
          }
        });
        unsubscribe = onPageDiffChanged(() => {
          console.log('[CalendarModal] diff changed, reading again');
          void load().then((loaded) => loaded && view.redraw());
        });
      },
    });
  } finally {
    unsubscribe();
  }
}
