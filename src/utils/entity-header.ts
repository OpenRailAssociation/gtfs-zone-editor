/**
 * The header of an entity's page: the title, its badges, then one row of
 * action buttons in a single style. Every part wraps, so it holds at the
 * narrowest panel width and with long ids.
 *
 * Buttons go in a fixed order: the timetable, the page's own tools, what diff
 * mode offers to take back, and delete last.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { renderTrashIcon } from 'gtfs-zone-web-common/ui/modal-utils';
import { t } from '../i18n/messages';

interface HeaderButton {
  label: string;
  /** The icon as HTML, at `h-4 w-4`. */
  icon: string;
  /** Class the page's click handler looks for. */
  hook?: string;
  /** `data-*` attributes; an empty value writes the bare attribute. */
  data?: Record<string, string>;
  title?: string;
  disabled?: boolean;
  danger?: boolean;
}

/** One header action: icon and text, every one in the same style. */
export function headerButton(button: HeaderButton): string {
  const { label, icon, hook, data = {}, title, disabled, danger } = button;
  const attrs = Object.entries(data)
    .map(([name, value]) =>
      value === '' ? ` data-${name}` : ` data-${name}="${escapeHtml(value)}"`
    )
    .join('');
  const tip = title ? ` title="${escapeHtml(title)}"` : '';
  // A disabled button gets no pointer events, so its title goes on a wrapper.
  const html = `<button type="button" class="btn btn-sm btn-outline h-auto min-h-8 max-w-full py-1 text-left [&_svg]:shrink-0${danger ? ' btn-error' : ''}${hook ? ` ${hook}` : ''}"${attrs}${disabled ? ' disabled' : tip}>${icon}<span class="min-w-0">${escapeHtml(label)}</span></button>`;
  return disabled
    ? `<span class="inline-block max-w-full"${tip}>${html}</span>`
    : html;
}

/** The delete action, found by `hook` and told what to delete by `data`. */
export function deleteButton(
  hook: string,
  data: Record<string, string> = {}
): string {
  return headerButton({
    label: t('common.delete'),
    icon: renderTrashIcon(),
    hook,
    data,
    danger: true,
  });
}

interface EntityHeader {
  titleHtml: string;
  /** An issue marker shown right after the title. */
  markerHtml?: string;
  /** A muted line under the title, e.g. the id or the file. */
  detailHtml?: string;
  /** What kind of entity this is, for a title that does not say. */
  kind?: string;
  /** The `diffBadge` of an entity that differs. */
  diffBadge?: string;
  /** The timetable button and the page's own tools. */
  tools?: string[];
  /** Diff mode's revert or restore buttons. */
  diffActions?: string;
  /** The `deleteButton`. */
  remove?: string;
}

export function entityHeader(header: EntityHeader): string {
  const kind = header.kind
    ? `<span class="badge badge-sm badge-outline">${escapeHtml(header.kind)}</span>`
    : '';
  const badges = kind + (header.diffBadge ?? '');
  const actions = [
    ...(header.tools ?? []),
    header.diffActions ?? '',
    header.remove ?? '',
  ].join('');
  return `
    <div class="space-y-2" data-entity-header>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 class="min-w-0 text-lg leading-tight font-semibold [overflow-wrap:anywhere]">${header.titleHtml}${header.markerHtml ? ` ${header.markerHtml}` : ''}</h2>
        ${badges ? `<div class="flex min-w-0 flex-wrap items-center gap-1">${badges}</div>` : ''}
      </div>
      ${header.detailHtml ? `<div class="text-sm opacity-70 [overflow-wrap:anywhere]">${header.detailHtml}</div>` : ''}
      ${actions ? `<div class="flex flex-wrap items-center gap-2">${actions}</div>` : ''}
    </div>`;
}
