/**
 * The open station as the map, in layers or as a graph. Owns `view=` in the
 * hash and web-common's `StationPane`, which gets the feed's own rows and the
 * open page as its focus. Every other page shows the map, so leaving the station
 * drops the choice.
 *
 * The open object is the page's, whichever view shows it: a click in a drawing
 * goes through the map's own click handling, and the map shows the open object
 * again when it is uncovered.
 */

import { OsmCells } from 'gtfs-zone-web-common/gtfs/station/osm-cells';
import type { StationFocus } from 'gtfs-zone-web-common/gtfs/station/spotlight';
import { StationPane } from 'gtfs-zone-web-common/gtfs/station/station-pane';
import type { StationRows } from 'gtfs-zone-web-common/gtfs/station/station-rows';
import {
  viewInParams,
  withViewParam,
  type StationObject,
  type ViewKind,
} from 'gtfs-zone-web-common/gtfs/station/station-views';
import { ringColors } from 'gtfs-zone-web-common/gtfs/stop-markers';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { CONFIG } from '../config';
import type { EditorFeed } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import { hasLiveEditor } from '../utils/inline-edit';
import {
  focusOfPage,
  stationIdOfPage,
  stationRows,
} from '../utils/station-rows';
import type { ClickTarget } from './map-click-chooser';
import { MapMode, type MapController } from './map-controller';
import { OsmShapes } from './osm-shapes';
import { OsmShapesSwitch } from './osm-shapes-switch';
import { StationDiffs } from './station-diff';
import type { DiffController } from './diff-controller';
import type { PageStateManager } from './page-state-manager';

/** Tables whose rows are drawn. */
const DRAWN_TABLES = ['stops', 'pathways', 'levels'];

export class StationView {
  private kind: ViewKind;
  private pane: StationPane | null = null;
  private station_id: string | null = null;
  /** Names the station to the drawing, through a rename of its id too. */
  private stationKey = 0;
  private rows: StationRows | null = null;
  private rowsStale = true;
  /** The station that `kind` was picked for; undefined until boot is over. */
  private pickedFor: string | null | undefined;
  /** What `showMap` covered for a moment. */
  private left: { kind: ViewKind; station_id: string } | null = null;
  private hoverListener: (targets: readonly StationObject[]) => void = () => {};
  private pickListener: (kind: ViewKind) => void = () => {};
  private readonly diffs: StationDiffs;
  private readonly osm = new OsmShapes(new OsmCells(CONFIG.STATIONS_DATA), {
    onChange: () => this.render(),
    onFailed: () => notify.warning(t('osm.failed')),
  });
  private osmSwitch: OsmShapesSwitch | null = null;

  constructor(
    private feed: EditorFeed,
    private pageStateManager: PageStateManager,
    private map: Pick<
      MapController,
      | 'setMapMode'
      | 'showOpenObject'
      | 'openTargets'
      | 'handleEmptyClick'
      | 'stationMarker'
      | 'setOsmShapes'
    >
  ) {
    // Read before anything rewrites the hash, as diff mode's params are.
    this.kind = viewInParams(hashParams());
    this.diffs = new StationDiffs(feed, () => this.redraw());
    this.setViewParam();
  }

  initialize(): void {
    const map = document.getElementById('map');
    if (!map) {
      throw new Error('[StationView] #map is not in the page');
    }
    this.pane = new StationPane(map, {
      mapOnly: ['auto-zoom-mount', 'map-tools'],
      onPick: (kind) => {
        this.show(kind);
        this.pickListener(kind);
      },
      // What is removed comes from `StationDiffs`.
      onOpen: (targets) => void this.map.openTargets(targets as ClickTarget[]),
      onEmpty: () => void this.map.handleEmptyClick(),
      onHover: (targets) => this.hoverListener(targets),
      isDismissal: hasLiveEditor,
    });
    this.osmSwitch = new OsmShapesSwitch(this.pane.bar, () => {
      this.osm.setOn(!this.osm.isOn);
      this.render();
    });

    this.pageStateManager.addNavigationHandler(() => {
      // The row that was pointed at goes with its page.
      this.setHovered(null);
      this.pane?.cancelEmptyClick();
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
  onHover(listener: (targets: readonly StationObject[]) => void): void {
    this.hoverListener = listener;
  }

  /** Mark in the drawing what is pointed at elsewhere; null ends it. */
  setHovered(object: StationFocus | null): void {
    this.pane?.setHovered(object);
  }

  attachDiff(diff: DiffController): void {
    this.diffs.attach(diff);
  }

  /**
   * What is drawn beside the rows is another: the lines at the station, its
   * diff, or the colours of the theme.
   */
  redraw(): void {
    if (this.kind !== 'map') {
      this.render();
    }
  }

  /** Height of the map that the phone's bottom sheet covers. */
  setBottomPadding(pixels: number): void {
    this.pane?.setBottomPadding(pixels);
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
    if (!this.feed.isOpen) {
      return null;
    }
    const page = this.pageStateManager.getPageState();
    // What is removed is still in the station that shows it.
    return this.diffs.isIn(this.station_id, page)
      ? this.station_id
      : stationIdOfPage(this.feed, page);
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
    if (station_id && (!isMap || this.osm.isOn) && this.rowsStale) {
      this.rows = stationRows(this.feed, station_id);
      this.rowsStale = false;
    }

    const focus: StationFocus = station_id
      ? focusOfPage(page, station_id)
      : { type: 'station' };
    const shapes = this.osm.at(this.stationKey, station_id ? this.rows : null);
    this.map.setOsmShapes(
      shapes,
      focus.type === 'node' ? this.osm.levelOf(focus.id) : null
    );
    this.osmSwitch?.show({
      isShown: station_id !== null,
      isOn: this.osm.isOn,
      isNone: shapes?.shapes.length === 0,
      isGraph: kind === 'graph',
    });

    const marker =
      station_id && !isMap ? this.map.stationMarker(station_id) : null;
    const isUncovered = this.pane?.show({
      station_id,
      kind,
      rows: this.rows,
      key: String(this.stationKey),
      ring: ringColors(marker ?? {}),
      badges: marker?.badges,
      overlay:
        station_id && this.rows && kind === 'layers'
          ? this.diffs.overlay(station_id, this.rows, page)
          : null,
      focus,
      shapes,
    });
    if (isUncovered && station_id) {
      this.map.showOpenObject(page);
    }
  }
}

const hashParams = () => new URLSearchParams(window.location.hash.slice(1));
