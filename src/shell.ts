/**
 * Mounts the shared app shell. Imported first by `index.ts`, so the markup
 * exists before any other module is evaluated and looks up an element id.
 */

import { mountAppShell } from 'gtfs-zone-web-common/ui/app-shell';
import { diagramName } from 'gtfs-zone-web-common/gtfs/station/station-labels';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { GLYPH } from 'gtfs-zone-web-common/marks/glyphs';
import { t } from './i18n/messages';
import { introHtml } from './intro';
import { VIEW_KINDS } from './utils/station-view';

const WALK = GLYPH.walk;

// Pointer, add-stop and add-pathway tools, beside the auto-zoom toggle.
const MAP_TOOLS = `
  <div id="map-tools" class="card card-bordered bg-base-100 shadow-lg p-1 flex-shrink-0 pointer-events-auto">
    <div class="join">
      <button id="pointer-btn" class="btn btn-sm btn-square join-item btn-primary" title="${t('shell.pointer')}">
        <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 2l12 10-6 1-3 6L6 2z" />
        </svg>
      </button>
      <button id="add-stop-btn" class="btn btn-sm btn-square join-item" title="${t('shell.addStop')}">
        <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
        </svg>
      </button>
      <div class="inline-block join-item" id="add-pathway-tooltip" title="${t('shell.addPathwayExpand')}">
        <button id="add-pathway-btn" class="btn btn-sm btn-square" disabled>
          <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="${WALK.fill}" />
            <path fill="none" stroke="currentColor" stroke-width="${WALK.width}" stroke-linecap="round" stroke-linejoin="round" d="${WALK.stroke}" />
          </svg>
        </button>
      </div>
    </div>
  </div>`;

document.title = t('app.title');

mountAppShell({
  brandPrefix: 'edit',
  brandSuffix: '.gtfs.zone',
  version: `v${__APP_VERSION__}`,
  mapControlsExtra: MAP_TOOLS,
  panelPlaceholder: t('shell.noData'),
  dock: [
    { id: 'dock-browse', label: t('shell.browse'), active: true },
    { id: 'dock-files', label: t('shell.files') },
    { id: 'dock-timetable', label: t('shell.timetables') },
    { id: 'dock-changes', label: t('shell.history') },
  ],
});

// The other views of an open station, over the map and below its controls.
document.getElementById('map')!.insertAdjacentHTML(
  'afterend',
  `<div id="station-diagram" class="absolute inset-0 z-10 hidden flex-col bg-base-200"></div>
  <div id="station-view-switch" role="group" aria-label="${escapeHtml(t('stationView.label'))}" class="join absolute left-2 top-[4.25rem] z-30 hidden shadow-lg">${VIEW_KINDS.map(
    (kind) =>
      `<button type="button" class="btn btn-sm join-item" data-view-kind="${kind}">${escapeHtml(kind === 'map' ? t('stationView.map') : diagramName(kind))}</button>`
  ).join('')}</div>`
);

// The static intro is the panel's content until the home page renders, and the
// only content when the map or the app fails to start.
const intro = document.getElementById('app-intro');
if (intro) {
  intro.innerHTML = introHtml();
  document.getElementById('panel-content')?.replaceChildren(intro);
}
