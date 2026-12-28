/**
 * The pieces every element shows its diff with (ADR 0001): a dot in the
 * state's colour, the old value struck under the new one, and a badge for a
 * page title. Pure HTML; what goes in them comes from `modules/page-diff`.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { tooltipContentAttr } from 'gtfs-zone-web-common/ui/field-label';
import { renderNavIcon } from 'gtfs-zone-web-common/ui/nav-icons';
import type { RevertRef, RevertRow } from '../feed/diff-revert';
import type { DiffEntry, DiffKind } from '../feed/feed-diff';
import { t } from '../i18n/messages';
import { diffFileName } from './diff-changes';
import { pageDiffOn } from '../modules/page-diff';

/** A row's state, or a column with values on one side only. */
export type DiffDotState = DiffKind | 'columnAdded' | 'columnRemoved';

// Whole class names, so Tailwind finds them in the source.
const DOT_CLASS: Record<DiffDotState, { solid: string; hollow: string }> = {
  added: { solid: 'status-success', hollow: 'border-success' },
  columnAdded: { solid: 'status-success', hollow: 'border-success' },
  changed: { solid: 'status-warning', hollow: 'border-warning' },
  removed: { solid: 'status-error', hollow: 'border-error' },
  columnRemoved: { solid: 'status-error', hollow: 'border-error' },
};

function dotTitle(state: DiffDotState, formatting: boolean): string {
  if (formatting) {
    return t('diff.fieldFormatting');
  }
  switch (state) {
    case 'added':
      return t('diff.fieldAdded');
    case 'columnAdded':
      return t('diff.fieldColumnAdded');
    case 'changed':
      return t('diff.fieldChanged');
    case 'removed':
      return t('diff.fieldRemoved');
    case 'columnRemoved':
      return t('diff.fieldColumnRemoved');
  }
}

/**
 * A dot in the state's colour, with its meaning as tooltip. A formatting-only
 * change is hollow, so it reads apart from a real one at a glance. `detail`
 * is HTML added to the tooltip under the meaning.
 */
export function diffDot(
  state: DiffDotState,
  formatting: boolean,
  detail = ''
): string {
  const title = dotTitle(state, formatting);
  const shape = formatting
    ? `inline-block size-2 shrink-0 rounded-full border ${DOT_CLASS[state].hollow}`
    : `status ${DOT_CLASS[state].solid} shrink-0`;
  return `<span class="${shape} field-tooltip-trigger" role="img" data-diff-dot="${state}" aria-label="${escapeHtml(title)}" ${tooltipContentAttr(escapeHtml(title) + detail)}></span>`;
}

/** The field of one diff entry a revert button takes back. */
export interface RevertTarget {
  /** Store name (`stops`, not `stops.txt`). */
  table: string;
  /** The diff entry's key. */
  key: string;
  /** Several when they were changed as one. */
  field: string | readonly string[];
  /** Replaces the button's own title (a renamed id's "Rename back to"). */
  title?: string;
}

/**
 * The reference value, struck, for under a field's value. `prefix` is plain
 * text before it (a rename's "renamed from"); `now` is the live value after
 * it, for formatting-only changes, whose display formats would look alike.
 * `revert` ends the line with a button taking the field back to it.
 */
export function diffOldValueHtml(
  text: string,
  options: { prefix?: string; now?: string; revert?: RevertTarget } = {}
): string {
  const prefix = options.prefix ? `${escapeHtml(options.prefix)} ` : '';
  const now =
    options.now === undefined ? '' : ` &rarr; ${valueHtml(options.now)}`;
  const revert = options.revert
    ? diffRevertButton(
        options.revert.table,
        options.revert.key,
        options.revert.field,
        options.revert.title
      )
    : '';
  return `<div class="px-1 text-xs break-all" data-diff-old title="${escapeHtml(t('diff.fieldOldValue'))}">${prefix}<span class="line-through opacity-60">${valueHtml(text)}</span>${now}${revert}</div>`;
}

/** Fields that only make sense together, so revert as one. */
const REVERT_TOGETHER: Record<string, string[][]> = {
  stops: [['stop_lat', 'stop_lon']],
};

/** The fields a revert button on `field` of `table` takes back. */
export function revertFields(table: string, field: string): string[] {
  return (
    REVERT_TOGETHER[table]?.find((group) => group.includes(field)) ?? [field]
  );
}

/**
 * A button taking `field`, one or several, of the diff entry `key` back to
 * the reference, through the delegated handler in `modules/diff-revert-ui`. `title`
 * replaces the field's own. Empty while diff mode is off.
 */
export function diffRevertButton(
  table: string,
  key: string,
  field: string | readonly string[],
  title?: string
): string {
  if (!pageDiffOn()) {
    return '';
  }
  const fields =
    typeof field === 'string' ? revertFields(table, field) : [...field];
  title ??=
    fields.length > 1 && fields.includes('stop_lat')
      ? t('diff.revertLocation')
      : t('diff.revertField', { field: fields.join(', ') });
  return `<button type="button" class="btn btn-ghost btn-xs btn-square ml-1 size-5 min-h-0 align-middle" data-diff-revert data-table="${escapeHtml(table)}" data-key="${escapeHtml(key)}" data-fields="${escapeHtml(fields.join(','))}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${renderNavIcon('undo', { sizeClass: 'size-3' })}</button>`;
}

/** What a row's revert button does, which only changes its title. */
export type DiffRowAction =
  'revert' | 'restore' | 'remove' | 'revertShape' | 'removeShape';

function rowActionTitle(action: DiffRowAction): string {
  switch (action) {
    case 'revert':
      return t('diff.revertRow');
    case 'restore':
      return t('diff.restoreRow');
    case 'remove':
      return t('diff.removeAddedRow');
    case 'revertShape':
      return t('diff.revertShape');
    case 'removeShape':
      return t('diff.removeAddedShape');
  }
}

/**
 * A button taking the whole diff entry `key` back to the reference: a
 * changed row reverted, a removed one restored, an added one deleted. `rows`
 * narrows a stop_times trip to those row pairs; `title` replaces
 * the action's own; `text` replaces the undo icon; `compact` fits a
 * timetable cell. Empty while diff mode is off.
 */
export function diffRowRevertButton(
  table: string,
  key: string,
  action: DiffRowAction,
  options: {
    rows?: RevertRow[];
    title?: string;
    text?: string;
    compact?: boolean;
  } = {}
): string {
  if (!pageDiffOn()) {
    return '';
  }
  const title = options.title ?? rowActionTitle(action);
  const rows = options.rows
    ? ` data-rows="${escapeHtml(JSON.stringify(options.rows))}"`
    : '';
  const shape = options.text
    ? 'btn btn-ghost btn-xs h-5 min-h-0 px-1'
    : `btn btn-ghost btn-xs btn-square ${options.compact ? 'size-4' : 'size-5'} min-h-0 align-middle`;
  const body = options.text
    ? escapeHtml(options.text)
    : renderNavIcon('undo', { sizeClass: 'size-3' });
  return `<button type="button" class="${shape}" data-diff-revert data-diff-whole data-diff-action="${action}" data-table="${escapeHtml(table)}" data-key="${escapeHtml(key)}"${rows} title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${body}</button>`;
}

/** Entries a revert restores besides the one asked for, by table in first-seen order. */
export function groupRevertRefs(
  refs: RevertRef[]
): { table: string; keys: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const { table, key } of refs) {
    const keys = groups.get(table) ?? [];
    if (!keys.includes(key)) {
      keys.push(key);
    }
    groups.set(table, keys);
  }
  return [...groups].map(([table, keys]) => ({ table, keys }));
}

function valueHtml(text: string): string {
  return text === ''
    ? `<span class="italic">${escapeHtml(t('diff.fieldWasEmpty'))}</span>`
    : escapeHtml(text);
}

/**
 * A renamed id's old value with a button renaming it back (`field` of diff
 * entry `key`), for under the id.
 */
export function diffRenamedFromHtml(
  old: string,
  table: string,
  key: string,
  field: string
): string {
  return diffOldValueHtml(old, {
    prefix: t('diff.fieldRenamedFrom'),
    revert: { table, key, field, title: t('diff.renameBack', { id: old }) },
  });
}

/** What a page title's badge offers to undo the entity's difference. */
interface BadgeActions {
  /** The diff entry a changed entity's "Revert all" takes back. */
  revert?: { table: string; key: string };
  /**
   * Where a renamed entity with no "Revert all" (a service) takes its id
   * back: `fields` of entry `key`, or the whole entry.
   */
  renameBack?: { table: string; key: string; fields?: string[] };
  /** The page's own delete flow, which an added entity's "Remove" runs. */
  remove?: { table: string; id: string };
}

/**
 * The buttons a page title's badge offers while diff mode is on: "Revert
 * all" on a changed entity, renaming a renamed id back too, "Rename back"
 * on a renamed one without it, and "Remove" on an added one.
 */
function diffBadgeActions(
  entity: Pick<DiffEntry, 'kind' | 'renamedFrom'>,
  actions: BadgeActions
): string {
  if (!pageDiffOn()) {
    return '';
  }
  const button = 'btn btn-ghost btn-xs';
  if (
    entity.kind === 'changed' &&
    entity.renamedFrom !== undefined &&
    !actions.revert &&
    actions.renameBack
  ) {
    const { table, key, fields } = actions.renameBack;
    const target = fields
      ? `data-fields="${escapeHtml(fields.join(','))}"`
      : 'data-diff-whole';
    const title = t('diff.renameBack', { id: entity.renamedFrom });
    return `<button type="button" class="${button}" data-diff-revert ${target} data-table="${escapeHtml(table)}" data-key="${escapeHtml(key)}" title="${escapeHtml(title)}">${renderNavIcon('undo', { sizeClass: 'size-3' })}${escapeHtml(t('diff.renameBackShort'))}</button>`;
  }
  if (entity.kind === 'changed' && actions.revert) {
    const { table, key } = actions.revert;
    const title = t('diff.revertAllTitle');
    return `<button type="button" class="${button}" data-diff-revert data-diff-whole data-table="${escapeHtml(table)}" data-key="${escapeHtml(key)}" title="${escapeHtml(title)}">${renderNavIcon('undo', { sizeClass: 'size-3' })}${escapeHtml(t('diff.revertAll'))}</button>`;
  }
  if (entity.kind === 'added' && actions.remove) {
    const { table, id } = actions.remove;
    const title = t('diff.removeTitle');
    return `<button type="button" class="${button} text-error" data-diff-remove data-table="${escapeHtml(table)}" data-id="${escapeHtml(id)}" title="${escapeHtml(title)}">${escapeHtml(t('diff.remove'))}</button>`;
  }
  return '';
}

/**
 * The badge beside a page title saying how the entity differs, followed by
 * the `actions` buttons (`diffBadgeActions`) that apply to it.
 */
export function diffBadge(
  entity: Pick<DiffEntry, 'kind' | 'formatting' | 'renamedFrom'>,
  actions: BadgeActions = {}
): string {
  let text: string;
  let color: string;
  if (entity.kind === 'added') {
    text = t('diff.badgeAdded');
    color = 'badge-success';
  } else if (entity.kind === 'removed') {
    text = t('diff.badgeRemoved');
    color = 'badge-error';
  } else if (entity.renamedFrom !== undefined) {
    text = t('diff.badgeRenamed', { id: entity.renamedFrom });
    color = 'badge-warning';
  } else if (entity.formatting) {
    text = t('diff.badgeFormatting');
    color = 'badge-warning badge-outline';
  } else {
    text = t('diff.badgeChanged');
    color = 'badge-warning';
  }
  return `<span class="badge badge-sm ${color}" data-diff-badge="${entity.kind}">${escapeHtml(text)}</span>${diffBadgeActions(entity, actions)}`;
}

/**
 * "Restore", and with `children` (the removed rows pointing at the entity)
 * a second button restoring them as well, for the delegated handler of
 * `modules/diff-revert-ui`.
 */
export function restoreButtons(
  table: string,
  key: string,
  children: RevertRef[]
): string {
  const target = `data-diff-revert data-diff-whole data-table="${escapeHtml(table)}" data-key="${escapeHtml(key)}"`;
  const restore = `<button type="button" class="btn btn-xs btn-primary" ${target} title="${escapeHtml(t('diff.restoreTitle'))}">${escapeHtml(t('diff.restore'))}</button>`;
  if (children.length === 0) {
    return restore;
  }
  const files = groupRevertRefs(children)
    .map(({ table: tbl, keys }) => `${diffFileName(tbl)}: ${keys.length}`)
    .join(', ');
  return `${restore}<button type="button" class="btn btn-xs btn-outline" ${target} data-diff-children title="${escapeHtml(files)}">${escapeHtml(t('diff.restoreWithChildren', { count: children.length }))}</button>`;
}
