/**
 * `transfers.txt`, grouped by the station of each row's from stop.
 *
 * A large feed has thousands of transfers, so rows are not rendered up front:
 * groups are drawn a page at a time, each a collapsed `<details>` whose
 * editable table is only built when it is expanded, from that group's rows
 * read through the `from_stop_id` index.
 */

import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import {
  renderEditableTable,
  installEditableTableHandlers,
  uninstallEditableTableHandlers,
  type EditableTableConfig,
  type EditableTableDeps,
} from './editable-table';
import type { EditorFeed } from '../feed/editor-feed';
import { getEntityDisplay } from '../utils/entity-display';
import { fileLink } from '../utils/file-link';
import { specStoreName } from '../utils/spec-field-edit';
import { validateTransferRow } from '../utils/fares-rules';
import { GTFS_FIELD_SPECS, GTFS_TABLES } from '../types/gtfs';
import { t } from '../i18n/messages';
import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import { renderCount } from '../utils/count-text';
import { CONFIG } from '../config';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { renderModalLoading } from '../utils/modal-loading';
import { diffDot } from '../utils/diff-field';
import { onPageDiffChanged, removedEntities } from './page-diff';
import {
  bindListSearch,
  mountLazyList,
  type LazyList,
} from 'gtfs-zone-web-common/ui/lazy-list';
import { FULL_SCREEN_MODAL_BOX } from '../utils/modal-box';
import { generateCompositeKeyFromRecord } from '../utils/gtfs-primary-keys';
import {
  feedStopDetail,
  isConnectionTransfer,
  objectLink,
  transferColumns,
  type TransferConnection,
} from '../utils/transfer-stops';

export type TransfersModalDeps = EditableTableDeps;

/** Which station's group to open on, and which rows to draw attention to. */
export interface TransfersModalTarget {
  focusStopId?: string;
  rowKey?: string;
  /** Scroll to the transfers between these two stops, whichever way they go. */
  connection?: TransferConnection;
}

const STORE = specStoreName(GTFS_TABLES.TRANSFERS);
const STOPS_STORE = specStoreName(GTFS_TABLES.STOPS);
const NEW_INSTANCE_ID = 'transfers-new';
const STOP_WIDTH = 'min-w-68';

/** Key of the group holding rows with no from stop (types 4 and 5). */
const TRIP_GROUP_KEY = '';

const NOTE = t('transfers.note');

interface TransferGroup {
  /** The from stop's parent station, the stop itself, or TRIP_GROUP_KEY. */
  key: string;
  label: string;
  /** The distinct from_stop_ids whose rows make up the group. */
  fromStopIds: string[];
  count: number;
  /** Transfers from the group's stops only in the reference, in diff mode. */
  removed: number;
  countByType: Map<string, number>;
  /** Lowercased station and from stop names, ids and details, to search. */
  searchText: string;
}

interface StopInfo {
  name: string;
  parent: string;
}

function instanceIdFor(key: string): string {
  return key === TRIP_GROUP_KEY ? 'transfers-trips' : `transfers-group-${key}`;
}

/** The group a row with this from stop belongs to. */
function groupKeyFor(fromStopId: string, stops: Map<string, StopInfo>): string {
  if (fromStopId === '') {
    return TRIP_GROUP_KEY;
  }
  return stops.get(fromStopId)?.parent || fromStopId;
}

/** Stop names and parents, from the stops mirror. */
function readStops(feed: EditorFeed): Map<string, StopInfo> {
  const stops = new Map<string, StopInfo>();
  for (const row of feed.table(STOPS_STORE)) {
    stops.set(row.stop_id ?? '', {
      name: row.stop_name ?? '',
      parent: row.parent_station ?? '',
    });
  }
  return stops;
}

/**
 * The groups, from the row count per from_stop_id and transfer_type (counted
 * in the worker). Only strings and counts are kept, never the rows.
 */
async function buildGroups(
  feed: EditorFeed,
  stops: Map<string, StopInfo>
): Promise<TransferGroup[]> {
  const started = performance.now();
  const byKey = new Map<string, TransferGroup>();
  const fromIdsByKey = new Map<string, Set<string>>();
  const counts = await feed.countBy2(STORE, 'from_stop_id', 'transfer_type');

  const groupFor = (fromStopId: string): TransferGroup => {
    const key = groupKeyFor(fromStopId, stops);
    let group = byKey.get(key);
    if (!group) {
      const station = stops.get(key);
      group = {
        key,
        label:
          key === TRIP_GROUP_KEY
            ? t('transfers.tripToTrip')
            : getEntityDisplay('stops', {
                stop_id: key,
                stop_name: station?.name ?? '',
              }).primary,
        fromStopIds: [],
        count: 0,
        removed: 0,
        countByType: new Map(),
        searchText: '',
      };
      byKey.set(key, group);
      fromIdsByKey.set(key, new Set());
    }
    fromIdsByKey.get(key)!.add(fromStopId);
    return group;
  };

  for (const [fromStopId, perType] of Object.entries(counts)) {
    const group = groupFor(fromStopId);
    for (const [rawType, n] of Object.entries(perType)) {
      const type = rawType || '0';
      group.count += n;
      group.countByType.set(type, (group.countByType.get(type) ?? 0) + n);
    }
  }
  // A group whose live rows are all gone still lists its removed ones.
  const removed = await removedEntities('transfers');
  for (const { row } of removed) {
    groupFor(row.from_stop_id ?? '').removed++;
  }

  for (const group of byKey.values()) {
    group.fromStopIds = [...fromIdsByKey.get(group.key)!];
    const terms = [group.key, group.label];
    for (const id of group.fromStopIds) {
      const stop = feed.byKey(STOPS_STORE, id);
      terms.push(id, stops.get(id)?.name ?? '');
      if (stop) {
        terms.push(feedStopDetail(feed, stop));
      }
    }
    group.searchText = terms.join('\n').toLowerCase();
  }

  const groups = [...byKey.values()].sort((a, b) => {
    // Trip to trip rows have no station, so they go last.
    if (a.key === TRIP_GROUP_KEY || b.key === TRIP_GROUP_KEY) {
      return a.key === TRIP_GROUP_KEY ? 1 : -1;
    }
    return a.label.localeCompare(b.label);
  });
  console.log(
    `[Transfers] grouped ${groups.reduce((n, g) => n + g.count, 0)} rows into ${groups.length} groups in ${Math.round(performance.now() - started)} ms`
  );
  return groups;
}

/** "3 Timed transfer" counts, one per transfer_type present. */
function renderTypeCounts(group: TransferGroup): string {
  const enumValues =
    GTFS_FIELD_SPECS[GTFS_TABLES.TRANSFERS].transfer_type.enumValues ?? [];
  return [...group.countByType.entries()]
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([type, count]) => {
      const label =
        enumValues.find((value) => String(value.value) === type)?.label ??
        t('transfers.type', { type });
      return renderCount(
        `${formatNumber(count)} ${label}`,
        `transfer_type ${type}`
      );
    })
    .join('');
}

function renderRemovedCount(group: TransferGroup): string {
  if (group.removed === 0) {
    return '';
  }
  return `<span class="flex items-center gap-1 text-xs text-error" data-diff-removed-count>${diffDot('removed', false)}${escapeHtml(t('diff.removed', { count: group.removed }))}</span>`;
}

function renderGroupSummary(group: TransferGroup): string {
  const id =
    group.key !== TRIP_GROUP_KEY && group.label !== group.key
      ? `<span class="font-mono text-xs opacity-60">${objectLink({ type: 'stop', stop_id: group.key }, group.key)}</span>`
      : '';
  return `
    <summary class="cursor-pointer py-2 flex flex-wrap items-center gap-2">
      <span class="font-medium">${escapeHtml(group.label)}</span>
      ${id}
      ${group.countByType.size > 1 ? renderCount(t('transfers.rows', { count: group.count })) : ''}
      <span class="flex flex-wrap gap-x-3">${renderTypeCounts(group)}</span>
      ${renderRemovedCount(group)}
    </summary>`;
}

export async function showTransfersModal(
  deps: TransfersModalDeps,
  target: TransfersModalTarget = {}
): Promise<void> {
  let stops = readStops(deps.feed);
  // Null until the worker's counts land.
  let groups: TransferGroup[] | null = null;
  let search = '';
  // Group shells, appended a page at a time on scroll.
  let list: LazyList<TransferGroup> | null = null;
  // Index of the target's group, drawn on the first mount.
  let focusIndex = -1;
  // The modal body's scroll before a redraw, restored once its open groups fill.
  let restoreScrollTop: number | null = null;
  const expanded = new Set<string>();
  // Group instances currently holding handlers, by group key.
  const installed = new Map<string, EditableTableConfig>();
  // Rows to highlight each time their group renders, and to scroll to once.
  let highlight: {
    group: string;
    isMatch: (row: Record<string, unknown>, key: string) => boolean;
  } | null = null;
  let isScrollPending = false;
  const highlightRows = (next: NonNullable<typeof highlight>): void => {
    highlight = next;
    isScrollPending = true;
  };

  /** Open the target's group, drawing enough pages to reach it. */
  const focusTarget = (loaded: TransferGroup[]): void => {
    const { connection, rowKey } = target;
    const stopId = connection?.from_stop_id ?? target.focusStopId;
    if (stopId === undefined) {
      return;
    }
    const key = groupKeyFor(stopId, stops);
    const index = loaded.findIndex((group) => group.key === key);
    if (index === -1) {
      console.warn(`[Transfers] no transfers from ${stopId}`);
      return;
    }
    expanded.add(key);
    focusIndex = index;
    if (connection) {
      highlightRows({
        group: key,
        isMatch: (row) => isConnectionTransfer(row, connection),
      });
    } else if (rowKey) {
      highlightRows({ group: key, isMatch: (_row, k) => k === rowKey });
    }
  };

  const groupsEl = (): HTMLElement | null =>
    document.getElementById('transfers-groups');

  const groupEl = (key: string): HTMLDetailsElement | null => {
    const el = groupsEl()?.querySelector(
      `details[data-group="${CSS.escape(key)}"]`
    );
    return el instanceof HTMLDetailsElement ? el : null;
  };

  const uninstallGroup = (key: string): void => {
    if (installed.delete(key)) {
      uninstallEditableTableHandlers(instanceIdFor(key));
    }
  };

  /** Rebuild the groups after a write and redraw the list. */
  const onRowsWritten = (): void => {
    stops = readStops(deps.feed);
    void buildGroups(deps.feed, stops).then((next) => {
      if (!groupsEl()) {
        console.log('[Transfers] closed before groups landed, dropped');
        return;
      }
      groups = next;
      renderGroups();
    });
  };

  const renderGroupBody = async (group: TransferGroup): Promise<void> => {
    const body = groupEl(group.key)?.querySelector('[data-group-body]');
    if (!(body instanceof HTMLElement)) {
      return;
    }
    body.dataset.rendered = '1';

    const rows: Record<string, unknown>[] = await deps.feed.where(STORE, [
      { col: 'from_stop_id', in: group.fromStopIds },
    ]);
    const config: EditableTableConfig = {
      instanceId: instanceIdFor(group.key),
      tableName: GTFS_TABLES.TRANSFERS,
      rows,
      deps,
      hideNewRow: true,
      ...transferColumns(deps.feed, STOP_WIDTH),
      validateRow: validateTransferRow,
      diffRemovedFilter: (r) =>
        groupKeyFor(r.from_stop_id ?? '', stops) === group.key,
      onInsert: onRowsWritten,
      onUpdate: onRowsWritten,
      onDelete: onRowsWritten,
      onRowsChanged: onRowsWritten,
    };
    const html = await renderEditableTable(config);
    // Collapsed, or redrawn, while the rows were being read.
    if (!body.isConnected || !expanded.has(group.key)) {
      return;
    }
    body.innerHTML = html;
    installed.set(group.key, config);
    installEditableTableHandlers(config);

    if (highlight?.group === group.key) {
      const { isMatch } = highlight;
      const marked = rows.flatMap((row) => {
        const key = generateCompositeKeyFromRecord(STORE, row);
        const el = isMatch(row, key)
          ? body.querySelector(`[data-et-row="${CSS.escape(key)}"]`)
          : null;
        return el ? [el] : [];
      });
      marked.forEach((el) => el.classList.add('bg-primary/10'));
      if (isScrollPending) {
        isScrollPending = false;
        if (marked.length === 0) {
          console.warn(`[Transfers] no row to show in group "${group.key}"`);
        }
        marked[0]?.scrollIntoView({ block: 'center' });
      }
    }
  };

  const updateTotal = (): void => {
    const totalEl = document.getElementById('transfers-total');
    if (!totalEl || !groups) {
      return;
    }
    const total = groups.reduce((n, group) => n + group.count, 0);
    totalEl.textContent = search.trim()
      ? t('transfers.groupsShown', {
          shown: list?.matching() ?? 0,
          total: groups.length,
        })
      : t('transfers.total', {
          transfers: t('transfers.count', { count: total }),
          groups: t('transfers.groups', { count: groups.length }),
        });
  };

  const uninstallAll = (): void => {
    for (const key of [...installed.keys()]) {
      uninstallGroup(key);
    }
  };

  /** Fill the open groups of a page just appended. */
  const fillOpenGroups = async (slice: TransferGroup[]): Promise<void> => {
    const scrolling = isScrollPending;
    await Promise.all(
      slice
        .filter((group) => expanded.has(group.key))
        .map((group) => renderGroupBody(group))
    );
    const scroller = groupsEl()?.closest('.scroll-rows');
    if (restoreScrollTop !== null && !scrolling && scroller) {
      scroller.scrollTop = restoreScrollTop;
    }
    restoreScrollTop = null;
  };

  const renderGroups = (): void => {
    const container = groupsEl();
    if (!container || !groups) {
      return;
    }
    uninstallAll();
    if (list) {
      // The groups region scrolls; a redraw after an edit must not move it.
      restoreScrollTop = container.closest('.scroll-rows')?.scrollTop ?? null;
      list.setItems(groups, { keep: true, through: focusIndex });
      updateTotal();
      return;
    }
    list = mountLazyList<TransferGroup>(container, {
      name: 'transfers',
      items: [],
      pageSize: CONFIG.MODAL_LIST_ROWS,
      renderPage: (slice) =>
        slice
          .map(
            (group) => `
          <details data-group="${escapeHtml(group.key)}" class="border-b border-base-content/10"${expanded.has(group.key) ? ' open' : ''}>
            ${renderGroupSummary(group)}
            <div data-group-body class="pb-3"></div>
          </details>`
          )
          .join(''),
      afterAppend: (_nodes, slice) => fillOpenGroups(slice),
      match: (group, needle) => group.searchText.includes(needle),
      empty: t('transfers.empty'),
      noMatch: () => t('transfers.noMatch'),
    });
    list.setNeedle(search);
    list.setItems(groups, { through: focusIndex });
    focusIndex = -1;
    updateTotal();
  };

  const newConfig: EditableTableConfig = {
    instanceId: NEW_INSTANCE_ID,
    tableName: GTFS_TABLES.TRANSFERS,
    rows: [],
    deps,
    ...transferColumns(deps.feed, STOP_WIDTH),
    validateRow: validateTransferRow,
    // The new row's table holds no rows, so it lists no removed ones either.
    diffRemovedFilter: () => false,
    onInsert: (key, record) => {
      stops = readStops(deps.feed);
      const group = groupKeyFor(String(record.from_stop_id ?? ''), stops);
      console.log(`[Transfers] inserted ${key} into group "${group}"`);
      expanded.add(group);
      highlightRows({ group, isMatch: (_row, k) => k === key });
      void renderNew();
      onRowsWritten();
    },
  };

  const renderNew = async (): Promise<void> => {
    const el = document.getElementById('transfers-new');
    if (el) {
      el.innerHTML = await renderEditableTable(newConfig);
    }
  };

  const onMount = (): void => {
    void renderNew();
    const t0 = performance.now();
    buildGroups(deps.feed, stops)
      .then((loaded) => {
        if (!groupsEl()) {
          console.log('[Transfers] closed before groups landed, dropped');
          return;
        }
        groups = loaded;
        focusTarget(loaded);
        renderGroups();
        console.log(
          `[Transfers] groups mounted ${Math.round(performance.now() - t0)} ms after open`
        );
      })
      .catch((error: unknown) => {
        console.error('[Transfers] load failed:', error);
        notify.error(error instanceof Error ? error.message : String(error));
      });

    const container = groupsEl();
    // toggle does not bubble, so it is caught on the way down.
    container?.addEventListener(
      'toggle',
      (e) => {
        const details = e.target;
        if (!(details instanceof HTMLDetailsElement)) {
          return;
        }
        const key = details.dataset.group ?? '';
        const body = details.querySelector('[data-group-body]');
        if (!(body instanceof HTMLElement)) {
          return;
        }
        if (details.open) {
          expanded.add(key);
          const group = groups?.find((g) => g.key === key);
          if (group && body.dataset.rendered !== '1') {
            void renderGroupBody(group);
          }
        } else {
          expanded.delete(key);
          uninstallGroup(key);
          body.innerHTML = '';
          delete body.dataset.rendered;
        }
      },
      true
    );

    const input = document.getElementById('transfers-search');
    if (input instanceof HTMLInputElement) {
      bindListSearch(input, (value) => {
        search = value;
        uninstallAll();
        list?.setNeedle(value);
        updateTotal();
      });
    }
  };

  installEditableTableHandlers(newConfig);
  // Removed rows can add or empty groups, so the groups are rebuilt.
  const offDiff = onPageDiffChanged(() => {
    if (groupsEl()) {
      onRowsWritten();
    }
  });

  await showModal({
    title: t('transfers.title'),
    body: `
      <p class="text-sm opacity-70 mb-3">${escapeHtml(NOTE)} ${fileLink(GTFS_TABLES.TRANSFERS)}</p>
      <div class="mb-4">
        <h4 class="text-sm font-semibold mb-1">${t('transfers.new')}</h4>
        <div id="transfers-new"></div>
      </div>
      <div class="flex items-center gap-3 mb-2">
        <input id="transfers-search" type="search" class="input input-sm w-72"
               placeholder="${t('transfers.search')}" autocomplete="off">
        <span id="transfers-total" class="text-sm opacity-60"></span>
      </div>
      <div class="scroll-rows"><div id="transfers-groups">${renderModalLoading()}</div></div>`,
    boxClassName: FULL_SCREEN_MODAL_BOX,
    escapeAction: 0,
    actions: [{ label: t('common.close'), onClick: () => {} }],
    onMount,
  });

  offDiff();
  uninstallAll();
  uninstallEditableTableHandlers(NEW_INSTANCE_ID);
}
