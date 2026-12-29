/**
 * The read-only page of an entity that is in the diff reference only (ADR
 * 0001): every reference field struck, and the rows that went with it (a
 * trip's stop_times, a shape's points, a service's calendar_dates). Read
 * from the diff each time it renders, so an undo that brings the entity
 * back turns it into a link to the live page.
 */

import { gtfsName } from 'gtfs-zone-web-common/gtfs/field';
import { pathwayDirection } from 'gtfs-zone-web-common/gtfs/station/pathway-direction';
import { formatNumber } from 'gtfs-zone-web-common/i18n/fmt';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import type { EditorFeed } from '../feed/editor-feed';
import type { DiffEntity, DiffGroupEntity } from '../feed/feed-diff';
import { COMPANIONS } from '../feed/diff-revert';
import { firstValue, GROUPED } from '../feed/patch-apply';
import { t, tHtml } from '../i18n/messages';
import { diffEntryPage, diffFileName } from '../utils/diff-changes';
import {
  diffBadge,
  diffOldValueHtml,
  restoreButtons,
} from '../utils/diff-field';
import { entityHeader } from '../utils/entity-header';
import { fileLink } from '../utils/file-link';
import { renderPathwayDirection } from '../utils/pathway-switch';
import { isDiffFile, type DiffFileFeature } from '../feed/diff-files';
import { removedFeatureFields } from '../utils/zone-diff';
import type { DiffController } from './diff-controller';
import { onDiffReverted } from './diff-revert-ui';
import { openModal } from './navigation-actions';
import { getPageStateManager, pageStateHref } from './page-state-manager';
import { guardDiffRead, pageDiffOn, removedEntities } from './page-diff';

type Row = Readonly<Record<string, string>>;

interface RemovedEntityDeps {
  feed: Pick<
    EditorFeed,
    | 'diffEntity'
    | 'diffList'
    | 'diffEntities'
    | 'diffFileEntity'
    | 'diffRevert'
    | 'byKeys'
  >;
  diff: Pick<DiffController, 'setEnabled'>;
}

/** Rows drawn per group table; a long shape would otherwise stall the page. */
const GROUP_ROW_LIMIT = 500;

let deps: RemovedEntityDeps | null = null;

/** Wire the page to the feed and diff mode. Call once, at startup. */
export function installRemovedEntityView(newDeps: RemovedEntityDeps): void {
  if (deps) {
    throw new Error('[RemovedEntityView] already installed');
  }
  deps = newDeps;
  onDiffReverted((req) => void openRestoredPage(req.table, req.key));
  document.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (target?.closest('[data-removed-diff-on]')) {
      console.log('[RemovedEntityView] turning diff mode on');
      void newDeps.diff.setEnabled(true);
      return;
    }
    const direction = target?.closest('[data-removed-pathway]');
    if (direction) {
      const key = direction.getAttribute('data-removed-pathway')!;
      console.log(`[RemovedEntityView] opening the other direction, ${key}`);
      void getPageStateManager().navigateTo({
        type: 'removed',
        table: 'pathways',
        key,
      });
      return;
    }
    const link = target?.closest<HTMLAnchorElement>(
      'a[data-removed-live], [data-diff-removed-list] a'
    );
    if (link) {
      // Following the bare href would drop the feed params, `diff=1` with them.
      event.preventDefault();
      const state = getPageStateManager().urlToPageState(
        link.getAttribute('href')!.replace(/^#/, '')
      );
      console.log(`[RemovedEntityView] opening the ${state.type} page`);
      if (state.modal?.type === 'timetable') {
        void openModal(state.modal);
      } else {
        void getPageStateManager().navigateTo(state);
      }
    }
  });
}

/**
 * After a restore from a removed page, open the entity's live page. A page
 * of the entity's own type (a route's) redraws as the live one by itself.
 */
async function openRestoredPage(table: string, key: string): Promise<void> {
  const state = getPageStateManager().getPageState();
  if (
    state.type !== 'removed' ||
    state.key !== key ||
    (state.table !== table && COMPANIONS[state.table] !== table)
  ) {
    return;
  }
  const page = await livePage(table, key);
  if (page) {
    console.log(`[RemovedEntityView] ${table} ${key} restored, opening it`);
    await getPageStateManager().navigateTo(page);
  }
}

function requireDeps(): RemovedEntityDeps {
  if (!deps) {
    throw new Error('[RemovedEntityView] not installed');
  }
  return deps;
}

/** The page of `key` in `table`, as it was in the reference. */
export async function renderRemovedEntity(
  table: string,
  key: string
): Promise<string> {
  const { feed } = requireDeps();
  const file = diffFileName(table);
  let actions = '';
  // The slot makes the page redraw when diff mode or the diff changes.
  const open = (body: string) =>
    `<div class="p-4 space-y-4" data-diff-slot data-removed-page="${escapeHtml(table)}">${header(key, file, actions)}${body}</div>`;
  const diffOff = () =>
    open(`
      <div class="alert alert-info">
        <span>${tHtml('diff.removedPage.diffOff', { file })}</span>
        <button type="button" class="btn btn-sm" data-removed-diff-on>${escapeHtml(t('diff.removedPage.turnOn'))}</button>
      </div>`);

  if (!pageDiffOn()) {
    return diffOff();
  }

  // A read that diff mode closing dropped gives null like an entity that is
  // not in the diff, so diff mode is checked again after the reads.
  if (isDiffFile(table)) {
    const fileEntity = await guardDiffRead(feed.diffFileEntity(table, key));
    if (!pageDiffOn()) {
      return diffOff();
    }
    // A whole file opens in Files, which shows the reference.
    if (fileEntity?.kind !== 'removed' || fileEntity.part !== 'feature') {
      console.log(`[RemovedEntityView] ${table} ${key} is in the live feed`);
      return open(await backInLive(table, key, file));
    }
    return open(removedFeatureBody(fileEntity, file));
  }

  const entity = await guardDiffRead(feed.diffEntity(table, key));
  const companionTable = COMPANIONS[table];
  const companion = companionTable
    ? await guardDiffRead(feed.diffEntity(companionTable, key))
    : null;
  if (!pageDiffOn()) {
    return diffOff();
  }
  const removed = [entity, companion].filter(
    (e): e is DiffEntity | DiffGroupEntity => e?.kind === 'removed'
  );
  if (removed.length === 0) {
    console.log(`[RemovedEntityView] ${table} ${key} is in the live feed`);
    return open(await backInLive(table, key, file));
  }

  // A trip with only its stop_times removed restores through them.
  const restoreTable = entity?.kind === 'removed' ? table : companionTable!;
  const preview = await feed
    .diffRevert({ table: restoreTable, key })
    .catch((error: unknown) => {
      console.error(
        `[RemovedEntityView] restore preview of ${restoreTable} ${key} failed:`,
        error
      );
      return null;
    });
  if (!pageDiffOn()) {
    return diffOff();
  }
  if (preview) {
    actions = restoreButtons(restoreTable, key, preview.children);
  }

  const sections: string[] = [];
  if (table === 'pathways' && entity && 'reference' in entity) {
    sections.push(await removedDirection(feed, entity.reference!));
    if (!pageDiffOn()) {
      return diffOff();
    }
  }
  for (const [tbl, e] of [
    [table, entity],
    [companionTable, companion],
  ] as const) {
    if (!tbl || e?.kind !== 'removed') {
      continue;
    }
    if ('pairs' in e) {
      sections.push(
        groupSection(
          tbl,
          e.pairs.flatMap((p) => (p.reference ? [p.reference] : []))
        )
      );
    } else if (e.reference) {
      sections.push(fieldsSection(tbl, e.reference));
    }
  }
  if (table === 'calendar' && entity?.kind === 'removed') {
    const dates = await removedServiceDates(feed, key);
    if (!pageDiffOn()) {
      return diffOff();
    }
    if (dates.length > 0) {
      sections.push(groupSection('calendar_dates', dates, 'service_id'));
    }
  }
  return open(`
    <div class="alert alert-error alert-soft text-sm">
      <span>${tHtml('diff.removedPage.note', { file })}</span>
    </div>
    ${sections.join('')}`);
}

/**
 * The switch to the other row of a connection when that is removed too, else
 * nothing: one that is still live has its own page and its own mark on the map.
 */
async function removedDirection(
  feed: RemovedEntityDeps['feed'],
  pathway: Row
): Promise<string> {
  const rows = (await removedEntities('pathways')).map(({ row }) => row);
  const direction = pathwayDirection(rows, pathway);
  if (direction.rows.length === 0) {
    return '';
  }
  const ends = [pathway.from_stop_id, pathway.to_stop_id];
  const stops = [
    ...(await removedEntities('stops')).map(({ row }) => row),
    ...((await feed.byKeys('stops', ends)) as (Row | null)[]),
  ];
  const names = new Map(
    stops.flatMap((stop) => (stop ? [[stop.stop_id, stop.stop_name]] : []))
  );
  return `
    <div class="card bg-base-100 shadow-lg">
      <div class="card-body p-4 space-y-2">${renderPathwayDirection(
        direction,
        pathway,
        (stop_id) => names.get(stop_id),
        (pathway_id) => `data-removed-pathway="${escapeHtml(pathway_id)}"`
      )}</div>
    </div>`;
}

function header(key: string, file: string, actions: string): string {
  return entityHeader({
    titleHtml: escapeHtml(key || file),
    detailHtml: fileLink(file),
    diffBadge: diffBadge({ kind: 'removed', formatting: false }),
    diffActions: actions,
  });
}

/** The live page of `key` in `table`, or null when it has none. */
async function livePage(table: string, key: string) {
  const { feed } = requireDeps();
  const tripTable = table === 'trips' || table === 'stop_times';
  const trip = tripTable
    ? ((await feed.byKeys('trips', [key]))[0] ?? null)
    : null;
  return diffEntryPage(table, { kind: 'added', key }, trip);
}

/** The entity is in live again (an undo, a re-import): point at its page. */
async function backInLive(
  table: string,
  key: string,
  file: string
): Promise<string> {
  const page = await livePage(table, key);
  const link = page
    ? `<a href="${escapeHtml(pageStateHref(page))}" class="link link-primary" data-removed-live>${escapeHtml(t('diff.removedPage.openLive'))}</a>`
    : '';
  return `
    <div class="alert text-sm">
      <span>${tHtml('diff.removedPage.backInLive', { file })}</span>
      ${link}
    </div>`;
}

function card(title: string, body: string): string {
  return `
    <div class="card bg-base-100 shadow-lg">
      <div class="card-body p-4 space-y-2">
        <h3 class="font-semibold">${title}</h3>
        ${body}
      </div>
    </div>`;
}

/** A removed `locations.geojson` feature, every value struck. */
function removedFeatureBody(entity: DiffFileFeature, file: string): string {
  const items = entity.reference
    ? removedFeatureFields(entity.reference)
        .map(
          ({ column, text }) =>
            `<div><div class="text-xs opacity-70">${escapeHtml(column)}</div>${diffOldValueHtml(text)}</div>`
        )
        .join('')
    : '';
  return `
    <div class="alert alert-error alert-soft text-sm">
      <span>${tHtml('diff.removedPage.featureNote', { file })}</span>
    </div>
    ${card(fileLink(file), `<div class="grid grid-cols-1 gap-2 sm:grid-cols-2" data-removed-fields="${escapeHtml(file)}">${items}</div>`)}`;
}

/** Every field the reference row gives a value, read-only and struck. */
function fieldsSection(table: string, row: Row): string {
  const fields = Object.keys(row).filter((field) => row[field] !== '');
  const items = fields
    .map(
      (field) =>
        `<div><div class="text-xs opacity-70">${gtfsName(field)}</div>${diffOldValueHtml(row[field])}</div>`
    )
    .join('');
  return card(
    fileLink(diffFileName(table)),
    `<div class="grid grid-cols-1 gap-2 sm:grid-cols-2" data-removed-fields="${escapeHtml(table)}">${items}</div>`
  );
}

/**
 * Reference rows of a group as a struck table, without the column that names
 * the group (the page's own key) and without columns empty in every row.
 */
function groupSection(table: string, rows: Row[], idColumn?: string): string {
  const skip = idColumn ?? GROUPED[table];
  const columns: string[] = [];
  for (const row of rows) {
    for (const col of Object.keys(row)) {
      if (col !== skip && row[col] !== '' && !columns.includes(col)) {
        columns.push(col);
      }
    }
  }
  const shown = rows.slice(0, GROUP_ROW_LIMIT);
  const head = columns.map((col) => `<th>${gtfsName(col)}</th>`).join('');
  const body = shown
    .map(
      (row) =>
        `<tr>${columns.map((col) => `<td class="line-through opacity-60">${escapeHtml(row[col] ?? '')}</td>`).join('')}</tr>`
    )
    .join('');
  const more =
    rows.length > shown.length
      ? `<div class="text-xs opacity-70">${escapeHtml(
          t('diff.removedPage.moreRows', {
            shown: formatNumber(shown.length),
            total: formatNumber(rows.length),
          })
        )}</div>`
      : '';
  return card(
    `${fileLink(diffFileName(table))} <span class="text-sm font-normal opacity-70">${escapeHtml(t('diff.removedPage.rows', { count: rows.length }))}</span>`,
    `<div class="overflow-x-auto"><table class="table table-xs" data-removed-rows="${escapeHtml(table)}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${more}`
  );
}

/** The reference calendar_dates of a removed service. */
async function removedServiceDates(
  feed: RemovedEntityDeps['feed'],
  service_id: string
): Promise<Row[]> {
  const listed = await guardDiffRead(
    feed.diffList('calendar_dates', 0, Number.MAX_SAFE_INTEGER)
  );
  const keys = (listed ?? [])
    .filter(
      (entry) =>
        entry.kind === 'removed' &&
        firstValue('calendar_dates', entry.key, null) === service_id
    )
    .map((entry) => entry.key);
  if (keys.length === 0) {
    return [];
  }
  const entities = await guardDiffRead(
    feed.diffEntities('calendar_dates', keys)
  );
  return (entities ?? []).flatMap((e) =>
    'reference' in e && e.reference ? [e.reference] : []
  );
}
