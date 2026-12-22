/**
 * Runs the revert buttons of diff mode (`diffRevertButton`): asks the worker
 * for the ops taking the fields back to the reference and applies them as one
 * undo step. A revert that also restores removed rows it points at says so
 * first; any other needs no confirm, since undo takes it back.
 */

import { gtfsName } from 'gtfs-zone-web-common/gtfs/field';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import type { DiffRevert, RevertRequest, RevertRow } from '../feed/diff-revert';
import type { EditorFeed } from '../feed/editor-feed';
import { t, tHtml } from '../i18n/messages';
import { groupRevertRefs } from '../utils/diff-field';

export interface DiffRevertDeps {
  feed: Pick<EditorFeed, 'diffRevert' | 'apply'>;
}

let installed = false;

type RevertedListener = (req: RevertRequest, button: HTMLElement) => void;

const revertedListeners: RevertedListener[] = [];

/**
 * Call `listener` after each revert this module applied, with the button
 * that asked for it, so a view that does not redraw on an edit (such as the
 * Files grid) can tell its own reverts apart.
 */
export function onDiffReverted(listener: RevertedListener): void {
  revertedListeners.push(listener);
}

/** Wire the revert buttons to the feed. Call once, at startup. */
export function installDiffRevert(deps: DiffRevertDeps): void {
  if (installed) {
    throw new Error('[DiffRevert] already installed');
  }
  installed = true;
  // Capture, so a cell or field the button sits in does not open its editor.
  document.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element | null)?.closest<HTMLElement>(
        '[data-diff-revert]'
      );
      if (!button) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (button.hasAttribute('disabled')) {
        return;
      }
      const { table, key, fields, rows } = button.dataset;
      // data-diff-whole: the whole entry (or its `rows`), with no fields named.
      const whole = button.hasAttribute('data-diff-whole');
      if (!table || key === undefined || (!fields && !whole)) {
        throw new Error('[DiffRevert] revert button without its target');
      }
      const req: RevertRequest = { table, key };
      if (fields) {
        req.fields = fields.split(',');
      }
      if (rows) {
        req.rows = JSON.parse(rows) as RevertRow[];
      }
      if (button.hasAttribute('data-diff-children')) {
        req.children = true;
      }
      button.setAttribute('disabled', '');
      void revert(deps, req, button).finally(() =>
        button.removeAttribute('disabled')
      );
    },
    true
  );
}

async function revert(
  deps: DiffRevertDeps,
  req: RevertRequest,
  button: HTMLElement
): Promise<void> {
  const what = `${req.table} ${req.key} ${req.fields?.join(',') ?? '(all)'}${req.rows ? ` rows ${JSON.stringify(req.rows)}` : ''}${req.children ? ' with children' : ''}`;
  let result: DiffRevert | null;
  try {
    result = await deps.feed.diffRevert(req);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[DiffRevert] ${what} failed:`, error);
    notify.error(message.replace(/^\[DiffRevert\] /, ''));
    return;
  }
  if (!result) {
    console.warn(`[DiffRevert] ${what} is no longer in the diff`);
    return;
  }
  if (result.rename) {
    console.warn(
      `[DiffRevert] ${what}: renaming ${result.rename.from} back to ${result.rename.to} is not supported here yet; reverting the rest`
    );
  }
  if (result.ops.length === 0) {
    console.log(`[DiffRevert] ${what}: nothing to write`);
    return;
  }
  if (result.parents.length > 0 && !(await confirmParents(result))) {
    console.log(`[DiffRevert] ${what} cancelled`);
    return;
  }
  console.log(`[DiffRevert] ${result.label}: ${result.ops.length} op(s)`);
  if (await deps.feed.apply(result.ops, result.label)) {
    revertedListeners.forEach((listener) => listener(req, button));
  }
}

/** Asks before a revert restores the removed rows it points at. */
async function confirmParents(result: DiffRevert): Promise<boolean> {
  const list = groupRevertRefs(result.parents)
    .map(
      ({ table, keys }) =>
        `<li>${gtfsName(`${table}.txt`)}: ${keys.map(escapeHtml).join(', ')}</li>`
    )
    .join('');
  let confirmed = false;
  await showModal({
    title: escapeHtml(result.label),
    body: `<p>${escapeHtml(t('diff.revertParentsText'))}</p><ul class="list-disc pl-6 mt-2 break-all">${list}</ul>`,
    actions: [
      { label: t('common.cancel'), className: 'btn-ghost', onClick: () => {} },
      {
        label: tHtml('diff.revertParentsApply', {
          count: result.parents.length,
        }),
        className: 'btn-primary',
        onClick: () => {
          confirmed = true;
        },
      },
    ],
    escapeAction: 0,
    enterAction: 1,
    boxClassName: 'max-w-md',
  });
  return confirmed;
}
