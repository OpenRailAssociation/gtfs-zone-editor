/**
 * New Service Modal
 *
 * Asks for a new service's service_id only, prefilled with the next free
 * `service_<n>`. The `calendar.txt` row gets the feed's dates
 * (`defaultServiceRange`) and no active weekday; the rest is set on the
 * service page.
 *
 * The row is written here, so the caller only has to deal with the
 * new service_id it resolves with.
 */

import { promptNewEntity } from './entity-form-modal';
import { nextServiceId } from '../utils/inline-entity-creator';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import {
  createDefaultService,
  defaultServiceRange,
} from '../utils/default-values';
import { serviceWindow } from '../utils/service-window';
import type { EditorFeed } from '../feed/editor-feed';
import { insertOp } from '../feed/patch-build';
import { t } from '../i18n/messages';

/**
 * Ask for a new service and write it.
 *
 * Resolves with the created `service_id`, or `null` when cancelled.
 */
export async function showNewServiceModal(
  feed: EditorFeed
): Promise<string | null> {
  const values = await promptNewEntity({
    title: t('newSvc.title'),
    id: {
      table: 'calendar',
      suggested: await nextServiceId(feed),
      // nextServiceId skips these, so a typed ID has to as well.
      taken: async (id) =>
        (await feed.findOne('calendar_dates', 'service_id', id))
          ? t('newSvc.idHasExceptions', { id })
          : null,
    },
    fields: [],
    validate: () => null,
    onCreate: async ({ service_id }) => {
      const window = serviceWindow(
        feed.table('calendar'),
        await feed.where('calendar_dates', [{ col: 'exception_type', eq: '1' }])
      );
      const row = createDefaultService(
        service_id,
        defaultServiceRange(feed, window)
      );
      console.log('[NewServiceModal] creating service', service_id, row);
      await feed.apply([insertOp('calendar', row)]);
      notify.success(t('newSvc.created', { id: service_id }));
    },
  });

  return values?.service_id ?? null;
}
