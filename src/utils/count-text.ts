import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';

/**
 * A count with its noun ("12 trips", "3 of 5 translated") beside what it
 * counts, as the muted text the route strip's "2 end here" is. `text` is plain.
 */
export function renderCount(text: string, title = ''): string {
  return `<span class="text-xs opacity-60 whitespace-nowrap shrink-0 tabular-nums"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`;
}
