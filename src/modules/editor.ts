import { CONFIG } from '../config';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import type { EditorFeed } from '../feed/editor-feed';
import { updateOp } from '../feed/patch-build';
import { stopTimeUpdateOps } from '../feed/stop-time-ops';
import { gtfsSpec } from 'gtfs-zone-web-common/gtfs/spec/gtfs-spec';
import { fileOrigin, renderSpecNotes } from '../utils/spec-origin';
import {
  installEditableTableHandlers,
  renderEditableTable,
  uninstallEditableTableHandlers,
  type EditableTableConfig,
  type EditableTableDeps,
} from './editable-table';
import type { DiffRow, DiffRowCursor } from '../feed/diff-rows';
import {
  changedRowRevert,
  ghostRowHtml,
  rematchChangedRows,
  splitChangedRows,
} from '../utils/changed-rows';
import { getPageStateManager } from './page-state-manager';
import { rawCellError, specStoreName } from '../utils/spec-field-edit';
import Clusterize from 'clusterize.js';
import {
  fieldHeader,
  gtfsField,
  gtfsName,
} from 'gtfs-zone-web-common/gtfs/field';
import { getGTFSPrimaryKey } from 'gtfs-zone-web-common/gtfs/spec/primary-keys';
import { keyToGridDirection } from '../utils/grid-navigation';
import {
  splitPendingCells,
  type PendingCell,
} from '../utils/raw-table-pending';
import { t } from '../i18n/messages';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import {
  diffEntries,
  entityDiff,
  fieldDiff,
  type FieldDiff,
  groupFieldDiff,
  guardDiffRead,
  loadDiff,
  pageDiffOn,
  pageDiffSummary,
  rowFieldDiff,
  tableDiffCounts,
} from './page-diff';
import {
  diffDot,
  diffRevertButton,
  diffRowRevertButton,
  type DiffRowAction,
} from '../utils/diff-field';
import { diffRowKey, matchDiffKeys } from '../utils/diff-table';
import { fileDiffDot, fileDiffKey } from '../utils/files-diff';
import { fileReferenceIcon } from '../utils/file-link';
import { isDiffFile, WHOLE_FILE } from '../feed/diff-files';
import type { RevertRow } from '../feed/diff-revert';
import { onDiffReverted } from './diff-revert-ui';
import type { DiffCounts, DiffEntry, DiffKind } from '../feed/feed-diff';
import {
  GROUP_COLUMNS,
  groupRowDiff,
  groupRowRevert,
} from '../utils/diff-group-rows';
import { GTFS_TABLES } from '../types/gtfs';

interface PendingUpdate extends PendingCell {
  originalInput: HTMLInputElement | null;
}

type CSVRow = Record<string, string | number | boolean>;

/** How one grid row differs, for `markGridDiff`. */
interface GridRowDiff {
  kind: DiffKind;
  formatting: boolean;
  field: (col: string) => FieldDiff | null;
  /** The revert button the row ends with; null for none. */
  /** `renameBack`: a stop_times row whose only change is its trip's renamed id. */
  revert: {
    key: string;
    action: DiffRowAction | 'renameBack';
    rows?: RevertRow[];
  } | null;
}

/** The grid while it shows only the rows that differ. */
interface ChangedView {
  /** Rows loaded so far, the removed ones included. */
  loaded: number;
  /** Where "Load more" goes on; null when every differing row is loaded. */
  next: DiffRowCursor | null;
  /** The diff of each `tableData` row; null once it stopped differing. */
  diffs: (DiffRow | null)[];
  /** A newer diff exists than the one shown, so `next` no longer holds. */
  stale: boolean;
  /** Stale rows were left in place because a cell is being edited. */
  deferred: boolean;
}

/** editable-table instance id for an overlay file open in the Files view. */
const OVERLAY_TABLE_ID = 'files-overlay';

export class Editor {
  private currentFile: string | null = null;
  private tableData: CSVRow[] | null = null;
  private feed: EditorFeed | null = null;
  private clusterize: Clusterize | null = null;
  private headers: string[] = [];
  private pendingUpdates: Map<string, PendingUpdate> = new Map();
  private pendingBeforeRows: Map<number, CSVRow> = new Map();
  private saveTail: Promise<void> = Promise.resolve();
  private overlayTable: EditableTableConfig | null = null;
  /** Store name of the grid whose cells show the diff; null for none. */
  private gridDiffStore: string | null = null;
  /** Entry key of each grid row that differs, by row index. */
  private gridDiffKeys: (string | null)[] = [];
  /**
   * For stop_times and shapes, the entries by trip_id or shape_id. Their
   * rows find an entry through their group id as they render, and only the
   * groups of rendered rows are fetched, since the file can be huge.
   */
  private gridGroupEntries: ReadonlyMap<string, DiffEntry> | null = null;
  /** Groups whose entity was asked for since the grid diff last loaded. */
  private gridGroupsAsked = new Set<string>();
  /** The open file is a table in the cell grid. */
  private showsGrid = false;
  /** Set while the grid shows only the rows that differ. */
  private changedView: ChangedView | null = null;
  /** The rows `changedView` shows, as the worker gave them. */
  private changedRows: DiffRow[] = [];
  /** Bumped on every grid load and close, so an overtaken load is dropped. */
  private gridGeneration = 0;
  /** What the overlay table last rendered with, and how to redraw it. */
  private overlayChanged = false;
  private refreshOverlay: (() => Promise<void>) | null = null;

  initialize(feed: EditorFeed): void {
    this.feed = feed;
    // A revert is a feed edit the grid did not make, and the grid only
    // redraws on undo and redo.
    onDiffReverted((_req, button) => {
      const scrollArea = document.getElementById('scrollArea');
      // The changed rows reload with the diff summary, after any edit.
      if (!this.changedView && scrollArea?.contains(button)) {
        void this.rebuildGridKeepingScroll(scrollArea.scrollTop);
      }
    });
  }

  private async rebuildGridKeepingScroll(scrollTop: number): Promise<void> {
    console.log('[Editor] redrawing the grid after a diff revert');
    await this.buildTableEditor();
    const scrollArea = document.getElementById('scrollArea');
    if (scrollArea) {
      scrollArea.scrollTop = scrollTop;
    }
  }

  async openFile(fileName: string): Promise<void> {
    if (!this.feed) {
      return;
    }

    this.gridDiffStore = null;
    this.gridDiffKeys = [];
    this.gridGroupEntries = null;
    this.closeGrid();

    // Non-table entries: a .txt opens as a read-only grid, anything else
    // (locations.geojson, non-CSV passthrough files) as text.
    if ((await this.feed.fileNames()).includes(fileName)) {
      if (fileName.toLowerCase().endsWith('.txt')) {
        await this.openFileGrid(fileName);
      } else {
        this.openRawFile(fileName, (await this.feed.fileText(fileName)) ?? '');
      }
      await this.renderFileDiff(fileName);
      return;
    }

    // Tables sit in the summary under their store name, so only a non-table
    // file of the reference is under its file name here.
    if (pageDiffSummary()?.[fileName]) {
      await this.openReferenceOnlyFile(fileName);
      return;
    }

    // Clear table data when switching to a new file
    this.tableData = null;
    this.closeOverlayTable();

    // Update current file
    this.currentFile = fileName;
    this.showFileName(fileName);

    this.renderFileNotes(fileName);

    // Show table editor view
    const tableView = document.getElementById('table-editor-view');
    if (tableView) {
      tableView.classList.remove('hidden');
    }
    document.getElementById('raw-editor-view')?.classList.add('hidden');

    if (fileOrigin(fileName)) {
      await this.openOverlayTable(fileName);
    } else {
      this.showsGrid = true;
      await this.buildTableEditor();
    }
    await this.renderFileDiff(fileName);
  }

  private closeGrid(): void {
    this.showsGrid = false;
    this.changedView = null;
    this.changedRows = [];
    this.gridGeneration++;
  }

  /** Whether the open table is to show only the rows that differ. */
  private changedOnly(): boolean {
    const modal = getPageStateManager().getPageState().modal;
    return pageDiffOn() && modal?.type === 'files' && modal.changed === true;
  }

  /** Follow the page state's "Only changed rows" on the open table. */
  async syncChangedOnly(): Promise<void> {
    const wanted = this.changedOnly();
    if (this.overlayTable) {
      if (wanted !== this.overlayChanged) {
        await this.refreshOverlay?.();
      }
    } else if (this.showsGrid && wanted !== (this.changedView !== null)) {
      await this.buildTableEditor();
    }
    this.renderChangedControls();
  }

  /**
   * A non-table file in the reference only: nothing to edit, so only its
   * reference text shows, through the diff panel.
   */
  private async openReferenceOnlyFile(fileName: string): Promise<void> {
    this.tableData = null;
    this.closeOverlayTable();
    if (this.clusterize) {
      this.clusterize.destroy();
      this.clusterize = null;
    }
    this.currentFile = fileName;
    this.showFileName(fileName);
    this.renderFileNotes(fileName);
    document.getElementById('table-editor-view')?.classList.add('hidden');
    document.getElementById('raw-editor-view')?.classList.add('hidden');
    console.log('[Editor] opened a file of the reference only:', fileName);
    await this.renderFileDiff(fileName);
  }

  /**
   * Redraw what the open file shows of the diff, after diff mode or its
   * summary changed. The grid is marked in place, so a cell being edited keeps
   * its focus.
   */
  async refreshDiff(): Promise<void> {
    const fileName = this.currentFile;
    if (!fileName) {
      return;
    }
    if (this.showsGrid && (this.changedOnly() || this.changedView)) {
      await this.buildTableEditor();
    } else if (this.tableData && this.clusterize && !this.overlayTable) {
      await this.loadGridDiff(specStoreName(fileName), this.tableData);
      this.markGridDiff();
    }
    await this.renderFileDiff(fileName);
  }

  /**
   * The panel above the open file saying how it differs from the reference:
   * a dot and the counts, and for a non-table file its reference text.
   * Hidden while diff mode is off.
   */
  private async renderFileDiff(fileName: string): Promise<void> {
    const el = document.getElementById('file-diff');
    const bar = document.getElementById('file-diff-bar');
    const feed = this.feed;
    if (!el || !bar || !feed) {
      return;
    }
    this.renderChangedControls();
    const summary = pageDiffSummary();
    if (!summary) {
      bar.classList.add('hidden');
      el.replaceChildren();
      return;
    }
    const key = fileDiffKey(summary, fileName);
    const counts = key ? summary[key] : null;
    let html = fileDiffStatusHtml(key, counts);
    if (
      key !== null &&
      isDiffFile(key) &&
      key !== GTFS_TABLES.LOCATIONS_GEOJSON
    ) {
      const entity = await guardDiffRead(feed.diffFileEntity(key, WHOLE_FILE));
      // A diff change while it ran redraws this panel through refreshDiff.
      if (this.currentFile !== fileName || pageDiffSummary() !== summary) {
        return;
      }
      if (entity?.part === 'file') {
        if (entity.binary) {
          html += `<p class="mt-1 opacity-70">${escapeHtml(t('files.diffBinary'))}</p>`;
        } else if (entity.reference !== null) {
          html += `<details class="mt-1"${entity.live === null ? ' open' : ''}>
            <summary class="cursor-pointer opacity-70">${escapeHtml(t('files.diffReference'))}</summary>
            <textarea readonly class="textarea textarea-bordered w-full h-48 mt-1 font-mono text-xs leading-relaxed" spellcheck="false" data-diff-reference>${escapeHtml(entity.reference)}</textarea>
          </details>`;
        }
      }
    }
    if (this.currentFile !== fileName) {
      return;
    }
    el.innerHTML = html;
    // A non-table file's reference text takes the whole width.
    el.classList.toggle('w-full', !this.showsTable);
    bar.classList.remove('hidden');
  }

  /** The open file is a table, in the grid or in the overlay table. */
  private get showsTable(): boolean {
    return this.showsGrid || this.overlayTable !== null;
  }

  /** The "Only changed rows" toggle, and "Load more" once it is on. */
  private renderChangedControls(): void {
    const toggle = document.getElementById(
      'file-changed-only'
    ) as HTMLInputElement | null;
    const more = document.getElementById('file-changed-more');
    if (!toggle || !more) {
      return;
    }
    document
      .getElementById('file-changed-only-label')
      ?.classList.toggle('hidden', !pageDiffOn() || !this.showsTable);
    toggle.checked = this.changedOnly();
    more.replaceChildren();
    const view = this.changedView;
    if (!view?.next) {
      return;
    }
    const text = document.createElement('span');
    text.textContent = t('files.changedShown', {
      shown: formatNumber(view.loaded),
    });
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-xs btn-ghost';
    button.textContent = t('diffChanges.loadMore');
    button.addEventListener('click', () => {
      button.disabled = true;
      void this.loadMoreChangedRows();
    });
    more.append(text, button);
  }

  /**
   * Show only the rows that differ, read from the diff. A view already
   * open reloads as many rows as it held and keeps its scroll position. While
   * a cell is being edited the rows stay where they are and only their marks
   * follow; the rest waits until the grid loses focus.
   */
  private async loadChangedRows(extra = 0): Promise<void> {
    const feed = this.feed;
    const fileName = this.currentFile;
    if (!feed || !fileName) {
      return;
    }
    const store = specStoreName(fileName);
    const generation = ++this.gridGeneration;
    const overtaken = () =>
      generation !== this.gridGeneration || this.currentFile !== fileName;
    const view = this.changedView;
    try {
      if (view) {
        view.stale = true;
      } else {
        await this.settlePendingUpdates();
        if (overtaken()) {
          return;
        }
        this.startChangedView();
      }
      const page = await guardDiffRead(
        feed.diffRows(
          store,
          null,
          Math.max(CONFIG.FILES_CHANGED_PAGE_ROWS, (view?.loaded ?? 0) + extra)
        )
      );
      if (!page || overtaken()) {
        return;
      }
      if (view && this.tableData && this.editingGrid()) {
        view.diffs = rematchChangedRows(store, this.tableData, page.rows);
        view.deferred = true;
        this.markGridDiff();
        return;
      }
      await this.settlePendingUpdates();
      if (overtaken()) {
        return;
      }
      this.drawChangedRows(store, page.columns, page.rows, page.next);
    } catch (error) {
      this.changedRowsFailed(fileName, error);
    }
  }

  /** Leave the full grid for an empty changed view, still to load. */
  private startChangedView(): void {
    this.dropGrid();
    this.changedView = {
      loaded: 0,
      next: null,
      diffs: [],
      stale: true,
      deferred: false,
    };
    const container = document.getElementById('table-editor');
    if (container) {
      container.innerHTML = `<div class="p-4 text-center">${t('files.loadingTable')}</div>`;
    }
  }

  private async loadMoreChangedRows(): Promise<void> {
    const feed = this.feed;
    const fileName = this.currentFile;
    const view = this.changedView;
    if (!feed || !fileName || !view) {
      return;
    }
    if (view.stale || !view.next) {
      await this.loadChangedRows(CONFIG.FILES_CHANGED_PAGE_ROWS);
      return;
    }
    const generation = ++this.gridGeneration;
    try {
      const store = specStoreName(fileName);
      const page = await guardDiffRead(
        feed.diffRows(store, view.next, CONFIG.FILES_CHANGED_PAGE_ROWS)
      );
      if (!page || generation !== this.gridGeneration) {
        return;
      }
      await this.settlePendingUpdates();
      if (generation !== this.gridGeneration) {
        return;
      }
      this.drawChangedRows(
        store,
        page.columns,
        [...this.changedRows, ...page.rows],
        page.next
      );
    } catch (error) {
      this.changedRowsFailed(fileName, error);
    }
  }

  private changedRowsFailed(fileName: string, error: unknown): void {
    console.error(`[Editor] ${fileName}: loading changed rows failed`, error);
    const container = document.getElementById('table-editor');
    if (container && this.currentFile === fileName) {
      this.dropGrid();
      container.innerHTML = `<div class="p-4 text-center text-error">${t('files.tableError')}</div>`;
    }
  }

  private drawChangedRows(
    store: string,
    columns: string[],
    rows: DiffRow[],
    next: DiffRowCursor | null
  ): void {
    const container = document.getElementById('table-editor');
    if (!container) {
      return;
    }
    const { live, ghosts } = splitChangedRows(store, rows);
    const sameColumns =
      this.headers.length === columns.length &&
      this.headers.every((h, i) => h === columns[i]);
    const reuse = sameColumns && this.clusterize !== null;
    this.changedRows = rows;
    this.changedView = {
      loaded: rows.length,
      next,
      diffs: live,
      stale: false,
      deferred: false,
    };
    this.headers = columns;
    this.tableData = live.map((row) => ({ ...row.live }));
    this.gridDiffStore = store;
    this.gridDiffKeys = [];
    this.gridGroupEntries = null;
    console.log(
      `[Editor] ${this.currentFile}: ${live.length} changed and ${ghosts.length} read-only rows${next ? ', more to load' : ''}`
    );
    if (rows.length === 0) {
      this.dropGrid();
      container.innerHTML = `<div class="p-4 text-center opacity-70">${escapeHtml(t('files.noChangedRows'))}</div>`;
    } else {
      const html = [
        ...this.gridRows(store, this.tableData),
        ...ghosts.map((row) => ghostRowHtml(store, columns, row)),
      ];
      if (reuse) {
        this.clusterize?.update(html);
      } else {
        const scrollTop = document.getElementById('scrollArea')?.scrollTop ?? 0;
        this.mountGrid(container, html);
        const scrollArea = document.getElementById('scrollArea');
        if (scrollArea) {
          scrollArea.scrollTop = scrollTop;
        }
      }
      this.markGridDiff();
    }
    this.renderChangedControls();
  }

  /** A cell of the grid has the focus. */
  private editingGrid(): boolean {
    const active = document.activeElement;
    return (
      active instanceof HTMLInputElement &&
      active.dataset.row !== undefined &&
      (document.getElementById('scrollArea')?.contains(active) ?? false)
    );
  }

  /** Load the changed rows an open cell editor held back, once it is gone. */
  private catchUpChangedRows(): void {
    if (this.changedView?.deferred && !this.editingGrid()) {
      this.changedView.deferred = false;
      void this.loadChangedRows();
    }
  }

  /**
   * Save every cell edit before the rows under them move: pending edits name
   * their row by index. One that cannot be saved is dropped.
   */
  private async settlePendingUpdates(): Promise<void> {
    if (this.pendingUpdates.size === 0) {
      return;
    }
    await this.flushPendingUpdates(true);
    if (this.pendingUpdates.size > 0) {
      console.warn(
        `[Editor] ${this.pendingUpdates.size} unsaved cell updates dropped`
      );
    }
    this.pendingUpdates.clear();
    this.pendingBeforeRows.clear();
  }

  private dropGrid(): void {
    // Clean, or it writes every row into the DOM on its way out.
    this.clusterize?.destroy(true);
    this.clusterize = null;
  }

  /**
   * The diff entry key of each grid row, loaded into the page diff cache.
   * Tables diffed per trip or shape keep only their entries here; their
   * groups load as rows render (`markGridDiff`).
   */
  private async loadGridDiff(store: string, rows: CSVRow[]): Promise<void> {
    const fileName = this.currentFile;
    this.gridDiffStore = null;
    this.gridDiffKeys = [];
    this.gridGroupEntries = null;
    this.gridGroupsAsked = new Set();
    const entries = await diffEntries(store);
    if (!entries) {
      return;
    }
    if (GROUP_COLUMNS[store]) {
      if (this.currentFile === fileName) {
        this.gridDiffStore = store;
        this.gridGroupEntries = entries;
      }
      return;
    }
    const keys = matchDiffKeys(
      rows.map((row) => diffRowKey(store, row)),
      entries
    );
    await loadDiff(
      store,
      keys.filter((k): k is string => k !== null)
    );
    if (this.currentFile !== fileName) {
      return;
    }
    this.gridDiffStore = store;
    this.gridDiffKeys = keys;
  }

  /**
   * Mark the grid's rendered rows from the cache: a dot on a differing row's
   * first cell, an outline and the reference value as tooltip on a changed
   * cell, and a dot on one-sided column headers. Clusterize re-renders rows
   * as they scroll in, so this runs after every cluster change too.
   */
  private markGridDiff(): void {
    const scrollArea = document.getElementById('scrollArea');
    if (!scrollArea) {
      return;
    }
    scrollArea
      .querySelectorAll('[data-diff-grid]')
      .forEach((el) => el.remove());
    scrollArea
      .querySelectorAll<HTMLElement>('[data-diff-cell]')
      .forEach((td) => {
        td.removeAttribute('data-diff-cell');
        td.removeAttribute('title');
        td.classList.remove(
          'relative',
          'outline',
          'outline-dashed',
          '-outline-offset-2',
          'outline-warning',
          'outline-success'
        );
      });
    const store = this.gridDiffStore;
    if (!store) {
      return;
    }
    const counts = tableDiffCounts(store);
    scrollArea.querySelectorAll<HTMLElement>('thead th').forEach((th, i) => {
      const field = this.headers[i];
      const state = counts?.addedColumns.includes(field)
        ? 'columnAdded'
        : counts?.removedColumns.includes(field)
          ? 'columnRemoved'
          : null;
      if (state) {
        th.insertAdjacentHTML(
          'beforeend',
          `<span data-diff-grid class="ml-1 inline-flex">${diffDot(state, false)}</span>`
        );
      }
    });
    const view = this.changedView;
    const rowDiff = view
      ? (index: number): GridRowDiff | null => {
          const row = view.diffs[index];
          return row
            ? {
                kind: row.kind,
                formatting: row.formatting,
                field: (col) => rowFieldDiff(store, row, col),
                revert: changedRowRevert(store, row),
              }
            : null;
        }
      : this.gridGroupEntries
        ? this.gridGroupRowDiff(store, this.gridGroupEntries, scrollArea)
        : (index: number): GridRowDiff | null => {
            const key = this.gridDiffKeys[index] ?? null;
            const entity = key ? entityDiff(store, key) : null;
            return key && entity
              ? {
                  kind: entity.kind,
                  formatting: entity.formatting,
                  field: (col) => fieldDiff(store, key, col),
                  revert: {
                    key,
                    action: entity.kind === 'added' ? 'remove' : 'revert',
                  },
                }
              : null;
          };
    scrollArea
      .querySelectorAll<HTMLTableRowElement>('tbody tr[data-row]')
      .forEach((tr) => {
        const entity = rowDiff(Number(tr.dataset.row));
        if (!entity) {
          return;
        }
        const first = tr.querySelector<HTMLElement>('td');
        if (first) {
          first.dataset.diffCell = '';
          first.classList.add('relative');
          first.insertAdjacentHTML(
            'afterbegin',
            `<span data-diff-grid class="absolute left-1.5 top-1/2 -translate-y-1/2 inline-flex">${diffDot(entity.kind, entity.formatting)}</span>`
          );
        }
        if (entity.revert) {
          const { key, action, rows } = entity.revert;
          const button =
            action === 'renameBack'
              ? diffRevertButton(
                  'trips',
                  key,
                  'trip_id',
                  t('diff.renameBack', {
                    id: entityDiff(store, key)?.renamedFrom ?? '',
                  })
                )
              : diffRowRevertButton(store, key, action, rows ? { rows } : {});
          tr.insertAdjacentHTML(
            'beforeend',
            `<td data-diff-grid class="px-1">${button}</td>`
          );
        }
        tr.querySelectorAll<HTMLElement>('td[data-col]').forEach((td) => {
          const diff = entity.field(td.dataset.col ?? '');
          if (!diff) {
            return;
          }
          td.dataset.diffCell = '';
          td.classList.add(
            'outline',
            '-outline-offset-2',
            diff.state === 'columnAdded' ? 'outline-success' : 'outline-warning'
          );
          if (diff.formatting) {
            td.classList.add('outline-dashed');
          }
          td.title =
            diff.state === 'columnAdded'
              ? t('diff.fieldColumnAdded')
              : diff.renamed
                ? `${t('diff.fieldRenamedFrom')} ${diff.old ?? ''}`
                : t('files.diffCellOld', {
                    value:
                      diff.old === ''
                        ? t('diff.fieldWasEmpty')
                        : (diff.old ?? ''),
                  });
        });
      });
  }

  /**
   * How each rendered row of stop_times or shapes differs, from its trip's or
   * shape's entity. Groups of rendered rows not fetched yet are fetched, then
   * the grid is marked again.
   */
  private gridGroupRowDiff(
    store: string,
    entries: ReadonlyMap<string, DiffEntry>,
    scrollArea: HTMLElement
  ): (index: number) => GridRowDiff | null {
    const rows = this.tableData ?? [];
    const idCol = GROUP_COLUMNS[store].id;
    const groupOf = (index: number): string | null => {
      const id = rows[index]?.[idCol];
      const entry = id === undefined ? undefined : entries.get(String(id));
      return entry && entry.kind !== 'removed' ? String(id) : null;
    };
    const missing = new Set<string>();
    scrollArea
      .querySelectorAll<HTMLTableRowElement>('tbody tr[data-row]')
      .forEach((tr) => {
        const id = groupOf(Number(tr.dataset.row));
        if (
          id &&
          entries.get(id)?.kind === 'changed' &&
          !this.gridGroupsAsked.has(id)
        ) {
          missing.add(id);
        }
      });
    if (missing.size > 0) {
      missing.forEach((id) => this.gridGroupsAsked.add(id));
      const asked = this.gridGroupsAsked;
      loadDiff(store, [...missing])
        .then(() => {
          if (this.gridGroupsAsked === asked) {
            this.markGridDiff();
          }
        })
        .catch((err: unknown) =>
          console.error('[Editor] grid group diff load failed:', err)
        );
    }
    return (index) => {
      const id = groupOf(index);
      if (!id) {
        return null;
      }
      if (entries.get(id)?.kind === 'added') {
        const revert = groupRowRevert(store, 'added', null);
        return {
          kind: 'added',
          formatting: false,
          field: () => null,
          revert: revert && { key: id, ...revert },
        };
      }
      const entity = entityDiff(store, id);
      if (!entity || !('pairs' in entity)) {
        return null;
      }
      const row = groupRowDiff(store, entity, rows[index]);
      const revert = row && groupRowRevert(store, 'changed', row);
      return (
        row && {
          kind: row.kind,
          formatting: row.formatting,
          field: (col) => groupFieldDiff(store, entity, row, col),
          revert: revert && { key: id, ...revert },
        }
      );
    };
  }

  /**
   * Overlay files open in the spec-driven editable table rather than the
   * cell grid, so rows can be added and deleted: a file added from the Files
   * list starts out empty.
   */
  private async openOverlayTable(fileName: string): Promise<void> {
    const feed = this.feed;
    if (!feed) {
      throw new Error('[Editor] feed not set');
    }
    if (this.clusterize) {
      this.clusterize.destroy();
      this.clusterize = null;
    }
    const deps: EditableTableDeps = { feed };
    const store = specStoreName(fileName);
    const refresh = async (): Promise<void> => {
      const container = document.getElementById('table-editor');
      if (!container || this.overlayTable !== config) {
        return;
      }
      config.rows = await feed.where(store, []);
      this.overlayChanged = this.changedOnly();
      container.innerHTML = `<div class="p-2">${await renderEditableTable(config)}</div>`;
    };
    const config: EditableTableConfig = {
      instanceId: OVERLAY_TABLE_ID,
      scrollRows: true,
      tableName: fileName,
      rows: [],
      deps,
      onInsert: () => void refresh(),
      onDelete: () => void refresh(),
      onRowsChanged: () => void refresh(),
      changedOnly: () => this.changedOnly(),
    };
    this.overlayTable = config;
    this.refreshOverlay = refresh;
    installEditableTableHandlers(config);
    await refresh();
    console.log(
      '[Editor] opened overlay file in the editable table:',
      fileName
    );
  }

  private closeOverlayTable(): void {
    if (this.overlayTable) {
      uninstallEditableTableHandlers(OVERLAY_TABLE_ID);
      this.overlayTable = null;
      this.refreshOverlay = null;
    }
  }

  /** Show the overlay notes on a file (Google's "Unsupported files"), if any. */
  /** The header names the file; its icon opens the GTFS reference. */
  private showFileName(fileName: string): void {
    const el = document.getElementById('current-file-name');
    if (el) {
      el.innerHTML = gtfsName(fileName) + fileReferenceIcon(fileName);
    }
  }

  private renderFileNotes(fileName: string): void {
    const el = document.getElementById('file-spec-notes');
    if (!el) {
      return;
    }
    const notes =
      gtfsSpec.files.find((f) => f.filename === fileName)?.notes ?? [];
    el.innerHTML = renderSpecNotes(notes);
    el.classList.toggle('hidden', notes.length === 0);
  }

  /**
   * Open a non-spec `.txt` entry as a read-only grid. The worker parses only
   * the rows shown; the entry stays untouched, so export writes it verbatim.
   */
  private async openFileGrid(fileName: string): Promise<void> {
    const feed = this.feed;
    if (!feed) {
      return;
    }
    this.tableData = null;
    this.closeOverlayTable();
    if (this.clusterize) {
      this.clusterize.destroy();
      this.clusterize = null;
    }
    this.currentFile = fileName;
    this.showFileName(fileName);
    const notes = document.getElementById('file-spec-notes');
    if (notes) {
      notes.textContent = t('files.readOnlyNote');
      notes.classList.remove('hidden');
    }
    document.getElementById('raw-editor-view')?.classList.add('hidden');
    document.getElementById('table-editor-view')?.classList.remove('hidden');
    const container = document.getElementById('table-editor');
    if (!container) {
      return;
    }
    container.innerHTML = `<div class="p-4 text-center">${t('files.loadingTable')}</div>`;

    const table = await feed.fileTable(fileName, CONFIG.FILES_GRID_MAX_ROWS);
    if (this.currentFile !== fileName) {
      console.log(`[Editor] ${fileName}: closed before it parsed, dropped`);
      return;
    }
    if (!table || table.header.length === 0) {
      container.innerHTML = `<div class="p-4 text-center text-gray-500">${t('files.noData')}</div>`;
      return;
    }
    if (table.total > table.rows.length) {
      notify.info(
        t('files.firstRows', {
          shown: formatNumber(table.rows.length),
          total: formatNumber(table.total),
        })
      );
    }

    container.innerHTML = `
      <div class="clusterize-scroll h-full overflow-auto" id="scrollArea">
        <table class="clusterize-table" id="table">
          <thead>
            <tr>${table.header.map((h) => `<th>${gtfsName(h)}</th>`).join('')}</tr>
          </thead>
          <tbody class="clusterize-content" id="contentArea"></tbody>
        </table>
      </div>`;
    const rows = table.rows.map(
      (row) =>
        `<tr>${table.header
          .map(
            (_, i) =>
              `<td class="px-2 select-text"><span class="font-mono text-sm">${this.escapeHtml(row[i] ?? '')}</span></td>`
          )
          .join('')}</tr>`
    );
    this.clusterize = new Clusterize({
      rows,
      scrollId: 'scrollArea',
      contentId: 'contentArea',
      rows_in_block: CONFIG.CLUSTERIZE_ROWS_IN_BLOCK,
      blocks_in_cluster: CONFIG.CLUSTERIZE_BLOCKS_IN_CLUSTER,
      tag: 'tr',
    });
    console.log(
      `[Editor] opened ${fileName} as a read-only grid: ${rows.length} of ${table.total} rows`
    );
  }

  /**
   * Open a non-spec passthrough file as raw text.
   *
   * There is no schema to build a grid from, so saving replaces the whole
   * entry as one patch.
   */
  private openRawFile(fileName: string, rawContent: string): void {
    this.tableData = null;
    this.closeOverlayTable();
    this.currentFile = fileName;

    this.showFileName(fileName);

    this.renderFileNotes(fileName);

    if (this.clusterize) {
      this.clusterize.destroy();
      this.clusterize = null;
    }

    document.getElementById('table-editor-view')?.classList.add('hidden');
    const rawView = document.getElementById('raw-editor-view');
    rawView?.classList.remove('hidden');

    const textarea = document.getElementById(
      'raw-editor'
    ) as HTMLTextAreaElement | null;
    const saveButton = document.getElementById('raw-editor-save');
    const status = document.getElementById('raw-editor-status');
    if (!textarea || !saveButton) {
      console.warn('[Editor] raw editor elements missing');
      return;
    }

    textarea.value = rawContent;
    if (status) {
      status.textContent = '';
    }

    // Replace the node to drop the previous file's save handler
    const freshSave = saveButton.cloneNode(true) as HTMLElement;
    saveButton.replaceWith(freshSave);
    freshSave.addEventListener('click', async () => {
      if (this.currentFile !== fileName) {
        console.warn(`[Editor] ${fileName} is no longer open, not saved`);
        return;
      }
      await this.feed!.editFile(fileName, textarea.value);
      if (status) {
        status.textContent = t('files.saved', { name: fileName });
      }
    });

    console.log('[Editor] opened passthrough file as raw text:', fileName);
  }

  async closeEditor(): Promise<void> {
    // Queued after running saves, so a failed one's requeued cells are flushed too
    await this.flushPendingUpdates(true);

    // Clean up Clusterize instance
    if (this.clusterize) {
      this.clusterize.destroy();
      this.clusterize = null;
    }

    // Clear pending updates
    this.pendingUpdates.clear();
    this.pendingBeforeRows.clear();
    this.currentFile = null;
    this.closeGrid();
    this.closeOverlayTable();
  }

  /**
   * Close the open file without saving: its rows are of a feed that is no
   * longer open, so a pending cell must not reach the next one.
   */
  clearEditor(): void {
    if (this.pendingUpdates.size > 0) {
      console.warn(
        `[Editor] feed replaced, ${this.pendingUpdates.size} unsaved cell updates dropped`
      );
    }
    this.pendingUpdates.clear();
    this.pendingBeforeRows.clear();
    this.currentFile = null;
    this.closeGrid();
    this.closeOverlayTable();
    this.dropGrid();
    this.tableData = null;
  }

  async buildTableEditor() {
    if (this.overlayTable) {
      await this.refreshOverlay?.();
      return;
    }
    if (!this.currentFile || !this.showsGrid) {
      return;
    }
    if (this.changedOnly()) {
      await this.loadChangedRows();
      return;
    }

    const generation = ++this.gridGeneration;
    if (this.changedView) {
      await this.settlePendingUpdates();
      if (generation !== this.gridGeneration) {
        return;
      }
      this.changedView = null;
      this.changedRows = [];
      this.gridDiffStore = null;
    }

    // Show loading state
    const tableContainer = document.getElementById('table-editor');
    if (tableContainer) {
      tableContainer.innerHTML = `<div class="p-4 text-center">${t('files.loadingTable')}</div>`;
    }

    try {
      if (!this.feed) {
        return;
      }
      // Copies: cell edits write into these rows before the patch is built.
      const table = this.currentFile.replace('.txt', '');
      const data = (
        await this.feed.head(table, CONFIG.FILES_GRID_MAX_ROWS)
      ).map((row) => ({ ...row }));
      const total = (await this.feed.read('counts'))[table] ?? data.length;
      if (generation !== this.gridGeneration) {
        return;
      }
      if (total > data.length) {
        console.log(
          `[Editor] ${this.currentFile}: showing ${data.length} of ${total} rows`
        );
        notify.info(
          t('files.firstRows', {
            shown: formatNumber(data.length),
            total: formatNumber(total),
          })
        );
      }

      if (!data || data.length === 0) {
        if (tableContainer) {
          tableContainer.innerHTML = `<div class="p-4 text-center text-gray-500">${t('files.noData')}</div>`;
        }
        return;
      }

      // Get headers from first row
      this.headers = Object.keys(data[0] as Record<string, unknown>);
      this.tableData = data as CSVRow[];

      if (tableContainer) {
        this.mountGrid(tableContainer, this.gridRows(table, this.tableData));
        await this.loadGridDiff(table, this.tableData);
        if (generation === this.gridGeneration) {
          this.markGridDiff();
        }
      }
    } catch (error) {
      console.error('Error building table editor:', error);
      if (tableContainer) {
        tableContainer.innerHTML = `<div class="p-4 text-center text-red-500">${t('files.tableError')}</div>`;
      }
    }
  }

  /** The grid's rows as HTML. Primary key cells are locked. */
  private gridRows(tableName: string, data: CSVRow[]): string[] {
    const pkConfig = getGTFSPrimaryKey(tableName);
    let pkFields: Set<string>;
    if (pkConfig?.type === 'all_fields') {
      pkFields = new Set(this.headers);
    } else if (pkConfig?.type === 'none' || !pkConfig) {
      pkFields = new Set();
    } else {
      pkFields = new Set(pkConfig.fields);
    }
    const lockIcon =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
    return data.map((row: CSVRow, rowIndex: number) => {
      const cells = this.headers
        .map((header) => {
          const value = row[header] || '';
          const col = this.escapeHtml(header);
          if (pkFields.has(header)) {
            return `<td class="bg-base-200 opacity-70 px-2 select-text" data-col="${col}"><span class="font-mono text-sm flex items-center gap-1">${lockIcon}${this.escapeHtml(String(value))}</span></td>`;
          }
          return `<td data-col="${col}"><input type="text" value="${this.escapeHtml(String(value))}" data-row="${rowIndex}" data-col="${col}" /></td>`;
        })
        .join('');
      return `<tr data-row="${rowIndex}">${cells}</tr>`;
    });
  }

  /** Put a grid of `rows` under the current headers into `container`. */
  private mountGrid(container: HTMLElement, rows: string[]): void {
    this.dropGrid();
    container.innerHTML = `
      <div class="clusterize-scroll h-full overflow-auto" id="scrollArea">
        <table class="clusterize-table [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th_.gtfs-name]:whitespace-nowrap [&_:is(td,th):first-child]:pl-5" id="table">
          <thead>
            <tr>
              ${this.headers
                .map((header) =>
                  fieldHeader(gtfsField(this.currentFile ?? '', header), {
                    showName: true,
                  })
                )
                .join('')}
            </tr>
          </thead>
          <tbody class="clusterize-content" id="contentArea">
          </tbody>
        </table>
      </div>
    `;
    this.clusterize = new Clusterize({
      rows,
      scrollId: 'scrollArea',
      contentId: 'contentArea',
      rows_in_block: CONFIG.CLUSTERIZE_ROWS_IN_BLOCK,
      blocks_in_cluster: CONFIG.CLUSTERIZE_BLOCKS_IN_CLUSTER,
      tag: 'tr', // Table row tag
      callbacks: {
        clusterChanged: () => {
          this.markGridDiff();
          this.catchUpChangedRows();
        },
      },
    });

    // Delegated, since rows are created as they scroll in
    const scrollArea = document.getElementById('scrollArea');
    if (!scrollArea) {
      return;
    }
    scrollArea.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      if (target && target.tagName === 'INPUT' && target.dataset.row) {
        this.updateTableCell(target, true);
      }
    });

    // Track and mark the value while typing; saved on change
    scrollArea.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement;
      if (target && target.tagName === 'INPUT' && target.dataset.row) {
        this.updateTableCell(target, false);
      }
    });

    // The next cell takes the focus only after this event.
    scrollArea.addEventListener('focusout', () =>
      requestAnimationFrame(() => this.catchUpChangedRows())
    );

    // Vertical arrow / Enter navigation between rows. Horizontal movement
    // is left to native Tab, which already skips the input-less PK cells.
    scrollArea.addEventListener('keydown', (e) => {
      const target = e.target as HTMLInputElement;
      if (!target || target.tagName !== 'INPUT' || !target.dataset.row) {
        return;
      }
      const direction = keyToGridDirection(e);
      if (direction !== 'up' && direction !== 'down') {
        return;
      }
      const col = target.dataset.col;
      if (!col) {
        return;
      }
      e.preventDefault();
      const rowIndex = parseInt(target.dataset.row);
      this.focusTableCell(rowIndex + (direction === 'down' ? 1 : -1), col, 0);
    });
  }

  /**
   * Focus the input at (rowIndex, col), scrolling it into the rendered cluster
   * first if Clusterize has not got it in the DOM.
   */
  private focusTableCell(rowIndex: number, col: string, attempt: number): void {
    if (!this.tableData || rowIndex < 0 || rowIndex >= this.tableData.length) {
      return;
    }

    const contentArea = document.getElementById('contentArea');
    const scrollArea = document.getElementById('scrollArea');
    if (!contentArea || !scrollArea) {
      return;
    }

    const input = contentArea.querySelector<HTMLInputElement>(
      `input[data-row="${rowIndex}"][data-col="${CSS.escape(col)}"]`
    );
    if (input) {
      input.focus();
      input.select();
      input.scrollIntoView({ block: 'nearest' });
      return;
    }

    // Outside the rendered cluster: scroll toward the row and let Clusterize
    // render off its own scroll listener, then look again on the next frame.
    if (attempt >= 2) {
      console.warn(
        `[Editor] gave up focusing row ${rowIndex} col ${col} after ${attempt} scroll attempts`
      );
      return;
    }

    const ratio =
      rowIndex / (this.clusterize?.getRowsAmount() ?? this.tableData.length);
    scrollArea.scrollTop = Math.max(
      0,
      ratio * scrollArea.scrollHeight - scrollArea.clientHeight / 2
    );
    requestAnimationFrame(() => {
      this.focusTableCell(rowIndex, col, attempt + 1);
    });
  }

  /**
   * Track a cell edit while typing and save it as one patch on commit. An
   * invalid value is never recorded: while typing the cell is marked, and on
   * commit it reverts to its value at focus and the message is shown.
   */
  updateTableCell(input: HTMLInputElement, commit: boolean): void {
    const rowStr = input.dataset.row;
    const col = input.dataset.col;
    const value = input.value;

    if (!rowStr || !col || !this.tableData || !this.currentFile) {
      return;
    }

    const rowIndex = parseInt(rowStr);
    if (!this.tableData[rowIndex]) {
      return;
    }

    const error = rawCellError(this.currentFile, col, value);
    if (error) {
      input.classList.add('text-error', 'underline', 'decoration-error');
      input.title = error;
      if (commit) {
        this.revertTableCell(input, rowIndex, col);
        console.warn(
          `[Editor] rejected ${this.currentFile} row ${rowIndex} ${col}: ${error}`
        );
        notify.error(error, { duration: 4000 });
      }
      return;
    }
    input.classList.remove('text-error', 'underline', 'decoration-error');
    input.removeAttribute('title');

    // Capture before state for this row before any mutation
    if (!this.pendingBeforeRows.has(rowIndex)) {
      this.pendingBeforeRows.set(rowIndex, { ...this.tableData[rowIndex] });
    }

    // Update local table data immediately for UI responsiveness
    this.tableData[rowIndex][col] = value;

    // Add visual indicator that changes are pending
    input.classList.add('pending-save');

    // Store the pending update
    const updateKey = `${rowIndex}-${col}`;
    this.pendingUpdates.set(updateKey, {
      rowIndex,
      col,
      value,
      committed: commit,
      originalInput: input,
    });

    if (commit) {
      void this.flushPendingUpdates(false);
    }
  }

  /** Drop the unsaved edit of a cell, restore its value at focus and unmark it. */
  private revertTableCell(
    input: HTMLInputElement,
    rowIndex: number,
    col: string
  ): void {
    if (!this.tableData) {
      return;
    }
    const before = this.pendingBeforeRows.get(rowIndex);
    if (before) {
      this.tableData[rowIndex][col] = before[col];
      this.pendingUpdates.delete(`${rowIndex}-${col}`);
      const rowPending = [...this.pendingUpdates.values()].some(
        (u) => u.rowIndex === rowIndex
      );
      if (!rowPending) {
        this.pendingBeforeRows.delete(rowIndex);
      }
    }
    input.value = String(this.tableData[rowIndex][col] || '');
    input.classList.remove(
      'pending-save',
      'text-error',
      'underline',
      'decoration-error'
    );
    input.removeAttribute('title');
  }

  async saveCurrentFileChanges() {
    if (!this.currentFile || !this.feed) {
      return;
    }

    await this.flushPendingUpdates(true);
  }

  /**
   * Queue a save after the previous one settles, so saves run one at a time.
   * `all` also saves cells still being typed in.
   */
  private flushPendingUpdates(all: boolean): Promise<void> {
    const save = this.saveTail.then(() => this.savePendingUpdates(all));
    this.saveTail = save.catch((error: unknown) => {
      console.error('[Editor] table save failed:', error);
    });
    return save;
  }

  /** Apply committed cell edits as one patch; on failure requeue them. */
  private async savePendingUpdates(all: boolean): Promise<void> {
    const feed = this.feed;
    const tableData = this.tableData;
    if (
      this.pendingUpdates.size === 0 ||
      !this.currentFile ||
      !feed ||
      !tableData
    ) {
      return;
    }
    const tableName = this.currentFile.replace('.txt', '');

    // Take committed cells before the await so edits made meanwhile start a new
    // save; cells still being typed in stay pending with their focus snapshot
    const { taken, kept, rows, keptBefore } = splitPendingCells(
      this.pendingUpdates,
      this.pendingBeforeRows,
      all
    );
    if (taken.size === 0) {
      return;
    }
    this.pendingUpdates = kept;
    this.pendingBeforeRows = keptBefore;

    try {
      // One update per edited row, all as one undo step.
      const edits = [...rows.values()];
      const ops =
        tableName === 'stop_times'
          ? stopTimeUpdateOps(
              await feed.where(tableName, [
                {
                  col: 'trip_id',
                  in: edits.map(({ before }) => String(before.trip_id)),
                },
              ]),
              edits
            )
          : edits.map(({ before, after }) =>
              updateOp(tableName, before, after)
            );
      await feed.apply(ops);

      for (const [key, update] of taken) {
        // A cell edited again during the save keeps its pending mark
        if (!update.originalInput || this.pendingUpdates.has(key)) {
          continue;
        }
        const input = update.originalInput;
        input.classList.remove('pending-save');
        input.classList.add('saved');

        // Remove saved indicator after a short delay
        setTimeout(() => input.classList.remove('saved'), 1000);
      }

      console.log(`[Editor] saved ${taken.size} table cell updates`);
    } catch (error) {
      console.error('[Editor] saving table updates failed:', error);

      if (this.tableData !== tableData) {
        console.warn(
          `[Editor] ${tableName} closed during the save, ${taken.size} cell updates not requeued`
        );
        return;
      }

      // Requeue the taken cells; a cell edited again keeps its newer entry
      for (const [key, update] of taken) {
        if (this.pendingUpdates.has(key)) {
          continue;
        }
        this.pendingUpdates.set(key, update);
        update.originalInput?.classList.remove('pending-save');
        update.originalInput?.classList.add('save-error');
      }
      // The failed rows were not stored, so their older snapshot is the stored one
      for (const [rowIndex, { before }] of rows) {
        this.pendingBeforeRows.set(rowIndex, before);
      }
    }
  }

  escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  getCurrentFile() {
    return this.currentFile;
  }
}

/**
 * The diff panel's first line: unchanged, or a dot with the state of a
 * non-table file, or with a table's counts and one-sided columns.
 */
function fileDiffStatusHtml(
  key: string | null,
  counts: DiffCounts | null
): string {
  if (key === null || counts === null) {
    return `<p class="opacity-70">${escapeHtml(t('files.diffUnchanged'))}</p>`;
  }
  const { state, formatting } = fileDiffDot(counts);
  const parts: string[] = [];
  if (isDiffFile(key) && key !== GTFS_TABLES.LOCATIONS_GEOJSON) {
    parts.push(
      escapeHtml(
        t(
          state === 'added'
            ? 'files.diffAdded'
            : state === 'removed'
              ? 'files.diffRemoved'
              : 'files.diffChanged'
        )
      )
    );
  } else {
    const text: Record<'added' | 'changed' | 'removed', string> = {
      added: 'text-success',
      changed: 'text-warning',
      removed: 'text-error',
    };
    for (const kind of ['added', 'changed', 'removed'] as const) {
      if (counts[kind] > 0) {
        parts.push(
          `<span class="${text[kind]}">${escapeHtml(t(`diff.${kind}`, { count: counts[kind] }))}</span>`
        );
      }
    }
    if (counts.formatting > 0) {
      parts.push(
        escapeHtml(t('diff.formatting', { count: counts.formatting }))
      );
    }
    const columns = (label: string, names: string[]) => {
      if (names.length > 0) {
        parts.push(`${escapeHtml(label)}${names.map(gtfsName).join(', ')}`);
      }
    };
    columns(t('diffChanges.addedColumns'), counts.addedColumns);
    columns(t('diffChanges.removedColumns'), counts.removedColumns);
  }
  return `<p class="flex items-center gap-2" data-diff-file="${state}">${diffDot(state, formatting)}<span>${parts.join(', ')}</span></p>`;
}
