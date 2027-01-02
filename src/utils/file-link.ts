/**
 * GTFS file names as links: the name opens the file in the Files modal over
 * the current page, and an icon after it opens the file's section of the GTFS
 * reference. A file the Files modal does not list keeps the icon alone.
 *
 * Whether a file is listed takes a worker read, so the names are kept here
 * and refreshed on every edit, feed swap and diff change; links already on
 * the page are redrawn when their file comes or goes.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { fileSpecUrl, gtfsName } from 'gtfs-zone-web-common/gtfs/field';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import type { ModalState } from '../types/page-state';
import { openModal } from '../modules/navigation-actions';
import { onPageDiffChanged } from '../modules/page-diff';
import { getPageStateManager } from '../modules/page-state-manager';

let listed: ReadonlySet<string> = new Set();

function externalLinkIcon(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="size-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" /></svg>`;
}

/** The icon opening a file's section of the reference; empty without one. */
export function fileReferenceIcon(file: string): string {
  const url = fileSpecUrl(file);
  if (!url) {
    return '';
  }
  const title = escapeHtml(t('files.reference', { file }));
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="ml-1 inline-flex align-middle opacity-60 hover:opacity-100 focus-visible:opacity-100" title="${title}" aria-label="${title}">${externalLinkIcon()}</a>`;
}

/**
 * The Files modal on `file`; `changed` shows only its differing rows, for a
 * link from the list of changes.
 */
function filesModal(file: string, changed: boolean): ModalState {
  return { type: 'files', table: file, ...(changed && { changed: true }) };
}

/** The hash that opens `file` in Files over the current page. */
export function fileHref(file: string, changed = false): string {
  const manager = getPageStateManager();
  return `#${manager.buildHash({
    ...manager.getPageState(),
    modal: filesModal(file, changed),
  })}`;
}

function linkBody(file: string, changed: boolean): string {
  const name = listed.has(file)
    ? `<a href="${escapeHtml(fileHref(file, changed))}" class="gtfs-name link link-hover" data-open-file="${escapeHtml(file)}"${changed ? ' data-changed-rows' : ''} title="${escapeHtml(t('files.open', { file }))}">${escapeHtml(file)}</a>`
    : gtfsName(file);
  return name + fileReferenceIcon(file);
}

/**
 * A file name opening the file in Files, on its changed rows only with
 * `changed`, then its reference icon.
 */
export function fileLink(file: string, changed = false): string {
  return `<span data-file-link="${escapeHtml(file)}" data-listed="${listed.has(file)}"${changed ? ' data-changed-rows' : ''}>${linkBody(file, changed)}</span>`;
}

/**
 * Turn the file names in rendered message HTML (`tHtml`, `gtfsName`) into
 * file links; column names and unknown files stay as they are.
 */
export function linkFileNames(html: string): string {
  return html.replace(
    /<code class="gtfs-name">([^<]+)<\/code>/g,
    (code, name: string) =>
      listed.has(name) || fileSpecUrl(name) ? fileLink(name) : code
  );
}

function redraw(): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-file-link]')) {
    const file = el.dataset.fileLink!;
    if (el.dataset.listed !== String(listed.has(file))) {
      el.dataset.listed = String(listed.has(file));
      el.innerHTML = linkBody(file, 'changedRows' in el.dataset);
    }
  }
}

/** Follow the feed's files and the clicks on their links. Call once. */
export function installFileLinks(deps: {
  feed: Pick<EditorFeed, 'onEdit' | 'onFeedReplaced'>;
  listedFiles: () => Promise<ReadonlySet<string>>;
}): void {
  let seq = 0;
  const refresh = () => {
    const current = ++seq;
    deps
      .listedFiles()
      .then((files) => {
        if (current === seq) {
          listed = files;
          redraw();
        }
      })
      .catch((error: unknown) =>
        console.error('[FileLink] listing the files failed:', error)
      );
  };
  deps.feed.onEdit(refresh);
  deps.feed.onFeedReplaced(refresh);
  onPageDiffChanged(refresh);

  document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest<HTMLElement>(
      '[data-open-file]'
    );
    const newTab =
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
    if (!link || newTab) {
      return;
    }
    event.preventDefault();
    const file = link.dataset.openFile!;
    console.log(`[FileLink] opening ${file} in Files`);
    void openModal(filesModal(file, 'changedRows' in link.dataset));
  });
}
