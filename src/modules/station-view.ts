/**
 * The open station as the map, in layers or as a graph. Owns the switch over
 * the map, `view=` in the hash and web-common's `DiagramView`, which gets the
 * feed's own rows and the open page as its focus. Every other page shows the
 * map, so leaving the station drops the choice.
 *
 * The open object is the page's, whichever view shows it: a click in a drawing
 * goes through the map's own click handling, and the map shows the open object
 * again when it is uncovered.
 */

import { DiagramView } from 'gtfs-zone-web-common/gtfs/station/diagram-view';
import type { StationFocus } from 'gtfs-zone-web-common/gtfs/station/spotlight';
import type { StationRows } from 'gtfs-zone-web-common/gtfs/station/station-rows';
import type { EditorFeed } from '../feed/editor-feed';
import { hasLiveEditor } from '../utils/inline-edit';
import { stationIdOfPage, stationRows } from '../utils/station-rows';
import {
  focusOfPage,
  targetsOfFocus,
  VIEW_KINDS,
  viewInParams,
  withViewParam,
  type ViewKind,
} from '../utils/station-view';
import type { ClickTarget } from './map-click-chooser';
import { MapMode, type MapController } from './map-controller';
import type { PageStateManager } from './page-state-manager';

/** Tables whose rows are drawn. */
const DRAWN_TABLES = ['stops', 'pathways', 'levels'];

/** Pixels that the search box and the switch cover at the top. */
const TOP = 116;

/** How long a click on empty space waits for a second one, which zooms. */
const DOUBLE_CLICK_MS = 300;

export class StationView {
  private kind: ViewKind;
  private diagram: DiagramView | null = null;
  private station_id: string | null = null;
  /** Names the station to the drawing, through a rename of its id too. */
  private stationKey = 0;
  private rows: StationRows | null = null;
  private rowsStale = true;
  /** The station that `kind` was picked for; undefined until boot is over. */
  private pickedFor: string | null | undefined;
  /** What `showMap` covered for a moment. */
  private left: { kind: ViewKind; station_id: string } | null = null;
  private hoverListener: (targets: readonly ClickTarget[]) => void = () => {};
  private pickListener: (kind: ViewKind) => void = () => {};
  /** The last input was a press, and whether it closed an inline editor. */
  private press: { closedEditor: boolean; isSecond: boolean } | null = null;
  private emptyClick = 0;

  constructor(
    private feed: EditorFeed,
    private pageStateManager: PageStateManager,
    private map: Pick<
      MapController,
      | 'setMapMode'
      | 'showOpenObject'
      | 'openTargets'
      | 'handleEmptyClick'
      | 'stationRing'
    >
  ) {
    // Read before anything rewrites the hash, as diff mode's params are.
    this.kind = viewInParams(hashParams());
    this.setViewParam();
  }

  initialize(): void {
    const root = byId('station-diagram');
    this.diagram = new DiagramView(root, {
      top: TOP,
      // As on the map, which has none.
      hasTips: false,
      onSelect: (focus, pathway_ids) => this.select(focus, pathway_ids),
      onHover: (focus, pathway_ids) =>
        this.hoverListener(this.targets(focus, pathway_ids)),
    });
    // On press, as on the map: by the click the browser has closed the editor.
    root.addEventListener(
      'pointerdown',
      () => {
        this.press = {
          closedEditor: hasLiveEditor(),
          isSecond: this.emptyClick !== 0,
        };
        this.cancelEmptyClick();
      },
      { capture: true }
    );
    root.addEventListener('keydown', () => (this.press = null), {
      capture: true,
    });
    byId('station-view-switch').addEventListener('click', (event) => {
      const chosen = (event.target as Element).closest<HTMLElement>(
        '[data-view-kind]'
      )?.dataset.viewKind;
      const kind = VIEW_KINDS.find((each) => each === chosen);
      if (kind) {
        this.show(kind);
        this.pickListener(kind);
      }
    });

    this.pageStateManager.addNavigationHandler(() => {
      // The row that was pointed at goes with its page.
      this.setHovered(null);
      this.cancelEmptyClick();
      this.sync();
      // A typed `view=` that the page has no use for.
      if (viewInParams(hashParams()) !== this.kind) {
        this.pageStateManager.rewrite((state) => state);
      }
    });
    // Not `hashchange`, which the page state manager answers first: the page it
    // opens has to find the view that the same hash names.
    window.addEventListener('popstate', () => {
      const params = hashParams();
      const page = this.pageStateManager.pendingStateFromURL();
      this.left = null;
      this.pickedFor = this.feed.isOpen
        ? stationIdOfPage(this.feed, page)
        : null;
      this.setKind(this.pickedFor ? viewInParams(params) : 'map');
      this.setViewParam();
      this.render();
    });

    this.feed.onEdit((e) => {
      if (e.tables.some((table) => DRAWN_TABLES.includes(table))) {
        this.rowsStale = true;
        this.sync();
      }
    });
    // Not `sync`: at boot the feed opens before the page is restored.
    this.feed.onFeedReplaced(() => {
      this.rowsStale = true;
      this.render();
    });
    this.render();
  }

  /** The boot URL's page is open: its `view=` was meant for it. */
  onPageRestored(): void {
    this.pickedFor = this.openStationId();
    this.sync();
  }

  /**
   * Bring the view in line with the open page. A page outside the station
   * drops `view=` from the hash.
   */
  private sync(): void {
    const station_id = this.openStationId();
    if (this.kind !== 'map' && (!station_id || station_id !== this.pickedFor)) {
      this.setKind('map');
      this.setViewParam();
      this.pageStateManager.rewrite((state) => state);
    }
    this.render();
  }

  /** The reader's own choice: a step in the browser's history. */
  show(kind: ViewKind): void {
    this.left = null;
    this.change(kind, true);
  }

  /**
   * The map for what can only be done there, without a step in the history;
   * `restoreView` goes back.
   */
  showMap(): void {
    const { kind } = this;
    const station_id = this.openStationId();
    this.change('map', false);
    if (kind !== 'map' && station_id) {
      this.left = { kind, station_id };
    }
  }

  /**
   * Back to the view that `showMap` was called in. Does nothing when there was
   * none, or when the reader chose another view or left the station since.
   */
  restoreView(): void {
    const { left } = this;
    this.left = null;
    if (left && left.station_id === this.openStationId()) {
      this.change(left.kind, false);
    }
  }

  /** Called when the reader uses the switch. */
  onPick(listener: (kind: ViewKind) => void): void {
    this.pickListener = listener;
  }

  /** Called with what the pointer is on in a drawing. */
  onHover(listener: (targets: readonly ClickTarget[]) => void): void {
    this.hoverListener = listener;
  }

  /** Mark in the drawing what is pointed at elsewhere; null ends it. */
  setHovered(object: StationFocus | null): void {
    this.diagram?.setHovered(object);
  }

  /** The lines at the station can have other colours, or be known only now. */
  refreshRing(): void {
    if (this.kind !== 'map') {
      this.render();
    }
  }

  /** Height of the map that the phone's bottom sheet covers. */
  setBottomPadding(pixels: number): void {
    this.diagram?.setBottomPadding(pixels);
  }

  /** A renamed station is still the one that is drawn. */
  followRename(keyField: string, from: string, to: string): void {
    if (keyField !== 'stop_id') {
      return;
    }
    if (from === this.station_id) {
      this.station_id = to;
    }
    if (from === this.pickedFor) {
      this.pickedFor = to;
    }
    if (from === this.left?.station_id) {
      this.left = { ...this.left, station_id: to };
    }
  }

  private change(kind: ViewKind, push: boolean): void {
    if (kind === this.kind) {
      return;
    }
    console.log(`[StationView] ${kind}`);
    this.pickedFor = this.openStationId();
    this.setKind(kind);
    this.setViewParam(push);
    if (!push) {
      this.pageStateManager.rewrite((state) => state);
    }
    this.render();
  }

  private setKind(kind: ViewKind): void {
    if (this.kind === 'map' && kind !== 'map') {
      // What is being done on the map would go on out of sight.
      this.map.setMapMode(MapMode.NAVIGATE);
    }
    this.kind = kind;
  }

  private setViewParam(push = false): void {
    this.pageStateManager.setFeedParams(
      withViewParam(this.pageStateManager.getFeedParams(), this.kind),
      push
    );
  }

  private openStationId(): string | null {
    return this.feed.isOpen
      ? stationIdOfPage(this.feed, this.pageStateManager.getPageState())
      : null;
  }

  private targets(
    focus: StationFocus | null,
    pathway_ids: readonly string[]
  ): ClickTarget[] {
    return focus && this.station_id
      ? targetsOfFocus(focus, pathway_ids, this.station_id)
      : [];
  }

  private select(focus: StationFocus | null, pathway_ids: string[]): void {
    const { press } = this;
    this.press = null;
    if (press?.closedEditor) {
      console.log('[StationView] click swallowed, committing live editor');
      return;
    }
    const targets = this.targets(focus, pathway_ids);
    if (targets.length > 0) {
      void this.map.openTargets(targets);
    } else if (press && !press.isSecond) {
      this.emptyClick = window.setTimeout(() => {
        this.emptyClick = 0;
        void this.map.handleEmptyClick();
      }, DOUBLE_CLICK_MS);
    }
  }

  private cancelEmptyClick(): void {
    window.clearTimeout(this.emptyClick);
    this.emptyClick = 0;
  }

  private render(): void {
    const page = this.pageStateManager.getPageState();
    const station_id = this.openStationId();
    const kind =
      station_id && station_id === this.pickedFor ? this.kind : 'map';
    const isMap = kind === 'map';
    if (station_id !== this.station_id) {
      this.station_id = station_id;
      this.stationKey++;
      this.rows = null;
      this.rowsStale = true;
    }
    if (station_id && !isMap && this.rowsStale) {
      this.rows = stationRows(this.feed, station_id);
      this.rowsStale = false;
    }

    // Keeps its size while it is covered, so that it can follow the focus.
    const map = byId('map');
    const wasCovered = map.classList.contains('invisible');
    map.classList.toggle('invisible', !isMap);
    byId('auto-zoom-mount').classList.toggle('hidden', !isMap);
    byId('map-tools').classList.toggle('hidden', !isMap);
    const viewSwitch = byId('station-view-switch');
    viewSwitch.classList.toggle('hidden', !station_id);
    for (const button of viewSwitch.querySelectorAll<HTMLElement>(
      '[data-view-kind]'
    )) {
      const isActive = button.dataset.viewKind === kind;
      button.classList.toggle('btn-primary', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }
    this.diagram?.show({
      kind: isMap ? null : kind,
      rows: this.rows,
      key: String(this.stationKey),
      ring: station_id && !isMap ? this.map.stationRing(station_id) : [],
      focus: station_id ? focusOfPage(page, station_id) : { type: 'station' },
    });
    if (isMap && wasCovered && station_id) {
      this.map.showOpenObject(page);
    }
  }
}

const hashParams = () => new URLSearchParams(window.location.hash.slice(1));

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`[StationView] #${id} is not in the page`);
  }
  return element;
}
