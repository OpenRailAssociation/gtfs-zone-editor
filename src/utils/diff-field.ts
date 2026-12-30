/**
 * The pieces every element shows its diff with (ADR 0001): a dot in the
 * state's colour with its sign, the old value struck under the new one, and a
 * badge for a page title. Pure HTML; what goes in them comes from `modules/page-diff`.
 */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { tooltipContentAttr } from 'gtfs-zone-web-common/ui/field-label';
import { SIGN } from 'gtfs-zone-web-common/marks/glyphs';
import { GRID, INK, PAPER } from 'gtfs-zone-web-common/marks/tokens';
import { renderNavIcon } from 'gtfs-zone-web-common/ui/nav-icons';
import type { RevertRef, RevertRow } from '../feed/diff-revert';
import type { DiffEntry, DiffKind } from '../feed/feed-diff';
import { t } from '../i18n/messages';
import { diffFileName } from './diff-changes';
import { DIFF_STATE_TOKENS } from './diff-state-tokens';
import { headerButton } from './entity-header';
import { pageDiffOn } from '../modules/page-diff';

/** A row's state, or a column with values on one side only. */
export type DiffDotState = DiffKind | 'columnAdded' | 'columnRemoved';

const DOT_KIND: Record<DiffDotState, DiffKind> = {
  added: 'added',
  columnAdded: 'added',
  changed: 'changed',
  removed: 'removed',
  columnRemoved: 'removed',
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
 * A dot in the state's colour with its sign, as on the map, and its meaning as
 * tooltip. A formatting-only change is paper inside, so it reads apart from a
 * real one at a glance. `detail` is HTML added to the tooltip under the meaning.
 */
export function diffDot(
  state: DiffDotState,
  formatting: boolean,
  detail = ''
): string {
  const title = dotTitle(state, formatting);
  const kind = DOT_KIND[state];
  const inside = formatting ? PAPER : `var(${DIFF_STATE_TOKENS[kind].token})`;
  const middle = GRID / 2;
  return `<span class="inline-flex size-3 shrink-0 align-middle field-tooltip-trigger" role="img" data-diff-dot="${state}"${formatting ? ' data-diff-formatting' : ''} aria-label="${escapeHtml(title)}" ${tooltipContentAttr(escapeHtml(title) + detail)}><svg class="size-full" viewBox="0 0 ${GRID} ${GRID}" aria-hidden="true"><circle cx="${middle}" cy="${middle}" r="${middle}" fill="${INK}"/><circle cx="${middle}" cy="${middle}" r="${middle - 2}" style="fill:${inside}"/><path d="${SIGN[kind]}" transform="translate(${middle} ${middle}) scale(1.4) translate(${-middle} ${-middle})" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/></svg></span>`;
}

/** The same as a CSS `background`, for the swatch of web-common's lists. */
export function diffSwatch(kind: DiffKind, formatting: boolean): string {
  const sign = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="5 5 14 14"><path d="${SIGN[kind]}" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  const inside = formatting ? PAPER : `var(${DIFF_STATE_TOKENS[kind].token})`;
  return `url("data:image/svg+xml,${encodeURIComponent(sign)}") center / contain no-repeat, ${inside}`;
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
 * The reference value, text or markup, struck, for under a field's value. `prefix` is plain
 * text before it (a rename's "renamed from"); `now` is the live value after
 * it, for formatting-only changes, whose display formats would look alike.
 * `revert` ends the line with a button taking the field back to it.
 */
export function diffOldValueHtml(
  value: string | { html: string },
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
  return `<div class="px-1 text-xs break-all" data-diff-old title="${escapeHtml(t('diff.fieldOldValue'))}">${prefix}<span class="line-through opacity-60">${valueHtml(value)}</span>${now}${revert}</div>`;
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

function valueHtml(value: string | { html: string }): string {
  const html = typeof value === 'string' ? escapeHtml(value) : value.html;
  return (
    html || `<span class="italic">${escapeHtml(t('diff.fieldWasEmpty'))}</span>`
  );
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

/** What an entity's page header offers to undo its difference. */
interface HeaderRevert {
  /** The diff entry a changed entity's "Revert all" takes back. */
  revert?: { table: string; key: string };
  /**
   * Where a renamed entity with no "Revert all" (a service) takes its id
   * back: `fields` of entry `key`, or the whole entry.
   */
  renameBack?: { table: string; key: string; fields?: string[] };
}

/**
 * The page header's diff button while diff mode is on: "Revert all" on a
 * changed entity, renaming a renamed id back too, or "Rename back" on a
 * renamed one without it. An added entity has none: the page's own delete
 * takes it back.
 */
export function diffHeaderActions(
  entity: Pick<DiffEntry, 'kind' | 'renamedFrom'>,
  actions: HeaderRevert
): string {
  if (!pageDiffOn() || entity.kind !== 'changed') {
    return '';
  }
  const icon = renderNavIcon('undo', { sizeClass: 'h-4 w-4' });
  if (actions.revert) {
    const { table, key } = actions.revert;
    return headerButton({
      label: t('diff.revertAll'),
      icon,
      data: { 'diff-revert': '', 'diff-whole': '', table, key },
      title: t('diff.revertAllTitle'),
    });
  }
  if (entity.renamedFrom !== undefined && actions.renameBack) {
    const { table, key, fields } = actions.renameBack;
    return headerButton({
      label: t('diff.renameBackShort'),
      icon,
      data: {
        'diff-revert': '',
        ...(fields ? { fields: fields.join(',') } : { 'diff-whole': '' }),
        table,
        key,
      },
      title: t('diff.renameBack', { id: entity.renamedFrom }),
    });
  }
  return '';
}

/** The badge beside a page title saying how the entity differs. */
export function diffBadge(
  entity: Pick<DiffEntry, 'kind' | 'formatting' | 'renamedFrom'>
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
  return `<span class="badge badge-sm ${color} h-auto min-h-5 max-w-full whitespace-normal [overflow-wrap:anywhere]" data-diff-badge="${entity.kind}">${escapeHtml(text)}</span>`;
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
  const icon = renderNavIcon('undo', { sizeClass: 'h-4 w-4' });
  const data = { 'diff-revert': '', 'diff-whole': '', table, key };
  const restore = headerButton({
    label: t('diff.restore'),
    icon,
    data,
    title: t('diff.restoreTitle'),
  });
  if (children.length === 0) {
    return restore;
  }
  const files = groupRevertRefs(children)
    .map(({ table: tbl, keys }) => `${diffFileName(tbl)}: ${keys.length}`)
    .join(', ');
  return (
    restore +
    headerButton({
      label: t('diff.restoreWithChildren', { count: children.length }),
      icon,
      data: { ...data, 'diff-children': '' },
      title: files,
    })
  );
}
