/**
 * The Service Calendar modal: `ServiceCalendarView` as Month and Year. It
 * fills web-common's plain modal rather than its calendar modal, whose tabs
 * share one header and whose grid has no day selection.
 */

import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EpochDay } from 'gtfs-zone-web-common/gtfs/service-rule';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import { renderModalLoading } from '../utils/modal-loading';
import { openModal } from './navigation-actions';
import { onPageDiffChanged } from './page-diff';
import { ServiceCalendarView } from './service-calendar-view';

export interface CalendarModalDeps {
  feed: EditorFeed;
  onServiceClick: (service_id: string) => void;
  onRemovedServiceClick: (service_id: string) => void;
}

interface CalendarStart {
  tab: 'month' | 'year';
  month: EpochDay;
}

/** Where the next modal opens; the URL only says that it is open. */
let nextStart: CalendarStart | null = null;

/** Open the modal on a tab and month instead of on today's month. */
export function openCalendar(tab: 'month' | 'year', month: EpochDay): void {
  nextStart = { tab, month };
  void openModal({ type: 'calendar' });
}

// The year takes the whole window: a wider box shows more months at once.
const BOX_CLASS =
  'h-[90dvh] max-h-[90dvh]! w-11/12 max-w-5xl! max-sm:w-[calc(100%-1rem)] max-sm:p-3 data-[tab=year]:h-[calc(100dvh-2rem)] data-[tab=year]:max-h-none! data-[tab=year]:w-[calc(100%-2rem)] data-[tab=year]:max-w-[110rem]! max-sm:data-[tab=year]:w-[calc(100%-1rem)]';

export async function showCalendarModal(
  deps: CalendarModalDeps
): Promise<void> {
  const t0 = performance.now();
  const start = nextStart;
  nextStart = null;
  let unsubscribe = (): void => {};
  try {
    await showModal({
      title: escapeHtml(t('cal.title')),
      body: `<div data-calendar-root class="flex min-h-0 flex-1 flex-col">${renderModalLoading()}</div>`,
      actions: [{ label: t('common.close'), onClick: () => {} }],
      enterAction: 0,
      escapeAction: 0,
      boxClassName: BOX_CLASS,
      bodyScroll: false,
      onMount: (close) => {
        const root = document.querySelector<HTMLElement>(
          '[data-calendar-root]'
        );
        const box = root?.closest<HTMLElement>('.modal-box');
        if (!root || !box) {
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
            onTab: (tab) => {
              box.dataset.tab = tab;
              view.setTab(tab);
            },
          },
          start?.tab ?? 'month',
          start?.month
        );
        box.dataset.tab = start?.tab ?? 'month';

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
