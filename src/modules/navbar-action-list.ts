import { renderRouteWaypointsIcon } from 'gtfs-zone-web-common/ui/modal-utils';
import {
  renderMoonIcon,
  renderNavIcon,
  renderSunIcon,
  type NavIconName,
} from 'gtfs-zone-web-common/ui/nav-icons';
import {
  githubAction,
  type NavbarAction,
} from 'gtfs-zone-web-common/ui/navbar-actions';
import { t } from '../i18n/messages';

/** Stacked-disks outline icon for Storage, styled like `renderNavIcon`. */
function renderStorageIcon(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" /></svg>`;
}

/** A plus over a minus, the usual mark for a diff, styled like `renderNavIcon`. */
function renderDiffIcon(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3.5v11M6.5 9h11M6.5 20h11" /></svg>`;
}

/** Globe outline icon for Localization, styled like `renderNavIcon`. */
function renderGlobeIcon(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3 7.5 7.03 7.5 12s2.015 9 4.5 9ZM3.6 9h16.8M3.6 15h16.8" /></svg>`;
}

/**
 * This app's navbar action row and dock artwork.
 *
 * `navbar-actions.ts` is shared across apps and holds no list of its own; each
 * app supplies one. Element ids are the contract with the click wiring in
 * `src/index.ts`, `src/modules/ui.ts`, `src/modules/diff-controller.ts` and
 * `src/modules/navbar-counts.ts`.
 */
export const NAVBAR_ACTIONS: NavbarAction[] = [
  {
    kind: 'icon',
    id: 'check-btn',
    label: t('nav.check'),
    shortLabel: t('nav.short.check'),
    icon: renderNavIcon('check'),
    badgeId: 'check-count-badge',
    badgeClass: 'badge-soft badge-error',
  },
  {
    kind: 'icon',
    id: 'storage-btn',
    label: t('storage.title'),
    shortLabel: t('nav.short.storage'),
    icon: renderStorageIcon(),
  },
  {
    kind: 'icon',
    id: 'timetable-btn',
    label: t('nav.timetables'),
    shortLabel: t('nav.short.timetables'),
    icon: renderNavIcon('timetable'),
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'shapes-btn',
    label: t('nav.shapes'),
    shortLabel: t('nav.short.shapes'),
    // Same icon as the "open in brouter" affordance, at navbar icon size.
    icon: renderRouteWaypointsIcon('h-5 w-5'),
    badgeId: 'shapes-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'calendar-btn',
    label: t('nav.calendar'),
    shortLabel: t('nav.short.calendar'),
    icon: renderNavIcon('calendar'),
    badgeId: 'calendar-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'fares-btn',
    label: t('nav.fares'),
    shortLabel: t('nav.short.fares'),
    icon: renderNavIcon('fares'),
    badgeId: 'fares-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'on-demand-btn',
    label: t('nav.onDemand'),
    shortLabel: t('nav.short.onDemand'),
    icon: renderNavIcon('onDemand'),
    badgeId: 'on-demand-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'transfers-btn',
    label: t('nav.transfers'),
    shortLabel: t('nav.short.transfers'),
    icon: renderNavIcon('transfers'),
    badgeId: 'transfers-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'translations-btn',
    label: t('nav.translations'),
    shortLabel: t('nav.short.translations'),
    icon: renderNavIcon('translations'),
    badgeId: 'translations-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'attributions-btn',
    label: t('nav.attributions'),
    shortLabel: t('nav.short.attributions'),
    icon: renderNavIcon('attributions'),
    badgeId: 'attributions-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'levels-btn',
    label: t('nav.levels'),
    shortLabel: t('nav.short.levels'),
    icon: renderNavIcon('levels'),
    badgeId: 'levels-count-badge',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'files-btn',
    label: t('nav.files'),
    shortLabel: t('nav.short.files'),
    icon: renderNavIcon('files'),
    desktopOnly: true,
  },
  {
    // `DiffController` sets its state, tooltip and badge.
    kind: 'icon',
    id: 'diff-btn',
    label: t('diff.button'),
    shortLabel: t('nav.short.diff'),
    icon: renderDiffIcon(),
    badgeId: 'diff-badge',
    badgeClass: 'badge-warning',
    tooltipId: 'diff-btn-wrap',
  },
  {
    kind: 'toggle',
    id: 'theme-toggle',
    label: t('nav.theme'),
    shortLabel: t('nav.short.theme'),
    iconOn: renderSunIcon('swap-on h-5 w-5'),
    iconOff: renderMoonIcon('swap-off h-5 w-5'),
    inputClass: 'theme-controller',
    value: 'light',
  },
  {
    kind: 'icon',
    id: 'localization-btn',
    label: t('nav.localization'),
    shortLabel: t('nav.short.localization'),
    icon: renderGlobeIcon(),
  },
  {
    kind: 'icon',
    id: 'help-btn',
    label: t('nav.guide'),
    shortLabel: t('nav.short.guide'),
    icon: renderNavIcon('guide'),
  },
  {
    ...githubAction('gtfs-zone-editor'),
    shortLabel: 'GitHub',
    desktopOnly: true,
  },
  {
    kind: 'icon',
    id: 'undo-btn',
    label: t('nav.nothingToUndo'),
    shortLabel: t('nav.short.undo'),
    icon: renderNavIcon('undo'),
    tooltipId: 'undo-tooltip',
    onclick: 'window.gtfsEditor?.undoEdit()',
    disabled: true,
    group: 'history',
  },
  {
    kind: 'icon',
    id: 'history-btn',
    label: t('nav.history'),
    shortLabel: t('nav.short.history'),
    icon: renderNavIcon('history'),
    badgeId: 'history-count-badge',
    desktopOnly: true,
    group: 'history',
  },
  {
    kind: 'icon',
    id: 'redo-btn',
    label: t('nav.nothingToRedo'),
    shortLabel: t('nav.short.redo'),
    icon: renderNavIcon('redo'),
    tooltipId: 'redo-tooltip',
    onclick: 'window.gtfsEditor?.redoEdit()',
    disabled: true,
    group: 'history',
  },
  {
    kind: 'labeled',
    id: 'load-btn',
    // Opens the one modal covering every feed source.
    label: t('nav.load'),
    icon: renderNavIcon('load', { sizeClass: 'h-4 w-4' }),
    btnClass: 'btn-primary',
  },
  {
    kind: 'labeled',
    id: 'export-btn',
    label: t('nav.export'),
    icon: renderNavIcon('export', { sizeClass: 'h-4 w-4' }),
    btnClass: 'btn-outline',
    disabled: true,
  },
];

/** Icons the mobile dock shares with the navbar, by dock button id. */
export const DOCK_ICONS: [string, NavIconName][] = [
  ['dock-browse', 'browse'],
  ['dock-files', 'files'],
  ['dock-timetable', 'timetable'],
  ['dock-changes', 'history'],
];
