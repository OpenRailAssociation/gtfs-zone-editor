import {
  Map as MapLibreMap,
  MapMouseEvent,
  Point,
  MapGeoJSONFeature,
} from 'maplibre-gl';
import { MapMode } from './map-controller';
import type { EditorFeed } from '../feed/editor-feed';
import { insertOp } from '../feed/patch-build';
import { showModal } from 'gtfs-zone-web-common/ui/modal-utils';
import { hasLiveEditor } from '../utils/inline-edit';
import { promptNewEntity } from './entity-form-modal';
import { firstFreeId } from '../utils/inline-entity-creator';
import {
  locationIdClash,
  readNewLocationIdOwners,
} from '../utils/location-id-owners';
import { mapAccent, mapGround } from 'gtfs-zone-web-common/map/basemap-control';
import { stopImageId } from 'gtfs-zone-web-common/map/stop-marker-style';
import { GRID, STATE_RING } from 'gtfs-zone-web-common/marks/tokens';
import { GTFS_TABLES } from '../types/gtfs';
import { fieldLabel, gtfsField } from 'gtfs-zone-web-common/gtfs/field';
import { t, tHtml } from '../i18n/messages';
import type { DiffFeatureProps } from '../feed/diff-geometry';
import {
  DIFF_CLICK_LAYERS,
  DIFF_LINES_CLICK_LAYER,
  DIFF_ZONES_LAYER,
  readDiffProps,
} from '../utils/diff-map-style';
import {
  chooseFeedTarget,
  clickTargetsAt,
  stationTargetsAt,
  type ClickTarget,
} from './map-click-chooser';
import { TRANSFER_CLICK_LAYERS, TRANSFER_STUB_RADIUS } from './layer-manager';
import {
  PATHWAY_SPOTS_LAYER,
  STATION_STACKS_LAYER,
} from 'gtfs-zone-web-common/map/station-internals';

/** The marker shown while the New stop modal is open. */
const PENDING_STOP_SOURCE = 'pending-stop';
const PENDING_STOP_RING_LAYER = 'pending-stop-ring';
const PENDING_STOP_LAYER = 'pending-stop';
const PENDING_STOP_PX = 20;

/** A transfer line or ring, as the direction that it is opened by. */
export interface TransferEdge {
  from_stop_id: string;
  to_stop_id: string;
}

export interface InteractionCallbacks {
  onRouteClick?: (route_id: string) => void;
  onStopClick?: (stop_id: string) => void;
  onPathwayClick?: (pathway_id: string) => void;
  onTransferClick?: (edge: TransferEdge) => void;
  onZoneClick?: (location_id: string) => void;
  onPathwayCreated?: (pathway_id: string) => void;
  onModeChange?: (mode: MapMode) => void;
  onStopCreated?: (stop_id: string) => void;
  onEmptyClick?: () => void;
  /** What a click in the open station would mean, as the pointer moves. */
  onHover?: (targets: readonly ClickTarget[]) => void;
  /** The transfer a click would open, as the pointer moves; null for none. */
  onTransferHover?: (edge: TransferEdge | null) => void;
  /** A diff mode feature; drawn above everything, so it wins every click. */
  onDiffFeatureClick?: (props: DiffFeatureProps) => void;
}

export class InteractionHandler {
  private map: MapLibreMap;
  private feed: EditorFeed;
  private callbacks: InteractionCallbacks = {};
  private currentMode: MapMode = MapMode.NAVIGATE;

  private pointer: Point | null = null;
  private hoverFrame = 0;
  /** What `onHover` was last told. */
  private hoveredKey = '';
  /** What `onTransferHover` was last told. */
  private hoveredTransferKey = '';

  // Whether an inline editor was open when the current press started
  private hadLiveEditorOnPress = false;

  // Callback to retrieve the currently expanded station id from MapController
  private getExpandedStationId: (() => string | null) | null = null;

  // First stop selected during ADD_PATHWAY mode
  private addPathwayFirstStopId: string | null = null;

  // Id of the persistent "click two stops" / "From: ..." notification shown while in ADD_PATHWAY mode
  private addPathwayNotificationId: number | null = null;

  constructor(map: MapLibreMap, feed: EditorFeed) {
    this.map = map;
    this.feed = feed;
    this.setupEventListeners();
  }

  /**
   * Set interaction callbacks
   */
  public setCallbacks(callbacks: Partial<InteractionCallbacks>): void {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  public setGetExpandedStationId(fn: () => string | null): void {
    this.getExpandedStationId = fn;
  }

  /**
   * Set current map mode
   */
  public setMapMode(mode: MapMode): void {
    if (this.currentMode === mode) {
      return;
    }

    const previousMode = this.currentMode;
    this.currentMode = mode;

    // Update cursor based on mode
    this.updateCursor(mode);

    // Handle mode-specific setup
    this.handleModeChange(previousMode, mode);

    // Notify callback
    if (this.callbacks.onModeChange) {
      this.callbacks.onModeChange(mode);
    }
  }

  /**
   * Get current map mode
   */
  public getCurrentMode(): MapMode {
    return this.currentMode;
  }

  /**
   * Setup base event listeners
   */
  private setupEventListeners(): void {
    // Primary click handler
    this.map.on('click', this.handleMapClick.bind(this));

    this.map.on('mousemove', (e) => this.followPointer(e.point));
    this.map.on('mouseout', () => this.followPointer(null));

    // The live-editor snapshot is taken on press, not in the click handler:
    // the browser blurs and commits the editor as the default action of this
    // same mousedown, so by click time it is gone.
    for (const press of ['mousedown', 'touchstart'] as const) {
      this.map.on(press, () => {
        this.hadLiveEditorOnPress = hasLiveEditor();
      });
    }

    // Pointer cursor over whatever a click selects. Only the clickarea is
    // used for stops: its radius collapses to 0 for stops hidden by the
    // low-zoom fade, so invisible stops don't react to hover or clicks. Some
    // of these layers are added later, when a feed that has them loads.
    for (const layer of [
      'stops-clickarea',
      'routes-clickarea',
      'routes-label',
      'zones-fill',
      PATHWAY_SPOTS_LAYER,
      STATION_STACKS_LAYER,
      ...TRANSFER_CLICK_LAYERS,
      ...DIFF_CLICK_LAYERS,
    ]) {
      this.map.on('mouseenter', layer, () => {
        if (this.currentMode === MapMode.NAVIGATE) {
          this.map.getCanvas().style.cursor = 'pointer';
        }
      });
      this.map.on('mouseleave', layer, () => {
        this.updateCursor(this.currentMode);
      });
    }
  }

  /**
   * Once per frame, and only while a station is open or transfers are drawn: it
   * asks many layers.
   */
  private followPointer(point: Point | null): void {
    const isIdle = this.hoverFrame === 0;
    this.pointer = point;
    if (!isIdle) {
      return;
    }
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = 0;
      const at =
        this.currentMode === MapMode.NAVIGATE && !this.map.isMoving()
          ? this.pointer
          : null;
      this.hoverTransfer(at && this.transferAt(at));
      const targets =
        at && this.getExpandedStationId?.() ? this.navigationTargetsAt(at) : [];
      const key = targets.map((x) => `${x.table}|${x.key}`).join();
      if (key !== this.hoveredKey) {
        this.hoveredKey = key;
        this.callbacks.onHover?.(targets);
      }
    });
  }

  private hoverTransfer(edge: TransferEdge | null): void {
    if (edge) {
      // Coming off a stop's click area, which just took the cursor away.
      this.map.getCanvas().style.cursor = 'pointer';
    }
    const key = edge ? `${edge.from_stop_id}|${edge.to_stop_id}` : '';
    if (key !== this.hoveredTransferKey) {
      this.hoveredTransferKey = key;
      this.callbacks.onTransferHover?.(edge);
    }
  }

  /**
   * The nearest transfer that a click at `point` means. A stop goes first only
   * where its marker is hit, as with pathways.
   */
  private transferAt(point: Point): TransferEdge | null {
    const hits = this.queryFeaturesOnLayers(point, TRANSFER_CLICK_LAYERS);
    if (
      hits.length === 0 ||
      this.queryFeaturesOnLayers(point, [DIFF_LINES_CLICK_LAYER]).length > 0
    ) {
      return null;
    }
    const { targets, isNear } = stationTargetsAt(this.map, point);
    if (targets.length > 0 && !isNear) {
      return null;
    }
    const [{ properties }] = hits
      .map(({ geometry, properties }) => ({
        properties,
        away: this.pxTo(geometry, point),
      }))
      .sort((a, b) => a.away - b.away);
    return {
      from_stop_id: String(properties.from_stop_id),
      to_stop_id: String(properties.to_stop_id),
    };
  }

  /**
   * The stops, or else the pathways, that a navigation click at `point` means.
   * The click area around a stop reaches over the route labels beside it, so a
   * stop goes before a label only where its marker is hit.
   */
  private navigationTargetsAt(point: Point): ClickTarget[] {
    const { targets, isNear } = stationTargetsAt(this.map, point);
    const isOnLabel =
      isNear && this.queryFeaturesOnLayers(point, ['routes-label']).length > 0;
    return isOnLabel ? [] : targets;
  }

  /** From a point to a transfer's straight line, or to its ring. */
  private pxTo(geometry: GeoJSON.Geometry, point: Point): number {
    const px = (at: GeoJSON.Position) =>
      this.map.project(at as [number, number]);
    if (geometry.type === 'Point') {
      return Math.abs(
        px(geometry.coordinates).dist(point) - TRANSFER_STUB_RADIUS
      );
    }
    if (geometry.type !== 'LineString') {
      return Infinity;
    }
    const start = px(geometry.coordinates[0]);
    const along = px(geometry.coordinates.at(-1)!).sub(start);
    const from = point.sub(start);
    const share =
      (from.x * along.x + from.y * along.y) /
      (along.x ** 2 + along.y ** 2 || 1);
    return from.dist(along.mult(Math.max(0, Math.min(1, share))));
  }

  /**
   * Handle map click events based on current mode
   */
  private handleMapClick(e: MapMouseEvent): void {
    // A click that closes an inline editor commits it and stops there: the
    // blur already fired on mousedown, so navigating now would move the panel
    // away from the row the user just edited. Explicit placement modes still
    // place on that click.
    const dismissedEditor = this.hadLiveEditorOnPress;
    this.hadLiveEditorOnPress = false;
    if (dismissedEditor && this.currentMode === MapMode.NAVIGATE) {
      console.log(
        '[InteractionHandler] map click swallowed, committing live editor'
      );
      return;
    }

    switch (this.currentMode) {
      case MapMode.ADD_STOP:
        void this.handleAddStopClick(e);
        break;
      case MapMode.ADD_PATHWAY:
        void this.handleAddPathwayClick(e);
        break;
      case MapMode.MOVE_STOP:
        break;
      case MapMode.NAVIGATE:
      default:
        this.handleNavigationClick(e);
        break;
    }
  }

  /**
   * Query rendered features, restricting to layers that currently exist.
   * MapLibre throws if any requested layer is missing, so callers that
   * reference dynamically-added layers (e.g. pathways) must filter first.
   */
  private queryFeaturesOnLayers(
    point: Point,
    layers: string[]
  ): MapGeoJSONFeature[] {
    const existing = layers.filter((id) => !!this.map.getLayer(id));
    if (existing.length === 0) {
      return [];
    }
    return this.map.queryRenderedFeatures(point, { layers: existing });
  }

  /**
   * Handle navigation mode clicks (stops, pathways, and routes)
   */
  private handleNavigationClick(e: MapMouseEvent): void {
    const transfer = this.transferAt(e.point);
    if (transfer) {
      this.callbacks.onTransferClick?.(transfer);
      return;
    }
    // Stops come first and then pathways, but a changed line drawn over both
    // is on top of them.
    const targets = this.navigationTargetsAt(e.point);
    if (targets.length > 0) {
      void this.openTargets(targets);
      return;
    }
    if (this.openDiffFeatureAt(e.point, DIFF_LINES_CLICK_LAYER)) {
      return;
    }

    // Route labels are drawn above the route lines, so a label wins over
    // whichever line passes under it
    const labelFeatures = this.queryFeaturesOnLayers(e.point, ['routes-label']);
    const routeFeatures =
      labelFeatures.length > 0
        ? labelFeatures
        : this.queryFeaturesOnLayers(e.point, [
            'routes-clickarea',
            'routes-background',
          ]);

    if (routeFeatures.length > 0) {
      // Handle route click
      const routeFeature = routeFeatures[0];
      const route_id = routeFeature.properties?.route_id;

      if (route_id && this.callbacks.onRouteClick) {
        console.log('clicked on route', route_id);
        this.callbacks.onRouteClick(route_id);
      }
      return;
    }

    // Zones last: they are neighbourhood-sized polygons, so anything drawn on
    // top of one wins the click.
    if (this.openDiffFeatureAt(e.point, DIFF_ZONES_LAYER)) {
      return;
    }
    const zoneFeatures = this.queryFeaturesOnLayers(e.point, ['zones-fill']);

    if (zoneFeatures.length > 0) {
      const location_id = zoneFeatures[0].properties?.location_id;
      if (location_id && this.callbacks.onZoneClick) {
        console.log('clicked on zone', location_id);
        this.callbacks.onZoneClick(location_id);
      }
      return;
    }

    // No features found at click point
    this.callbacks.onEmptyClick?.();
  }

  private openDiffFeatureAt(point: Point, layer: string): boolean {
    const [hit] = this.queryFeaturesOnLayers(point, [layer]);
    const props = readDiffProps(hit?.properties);
    if (!props || !this.callbacks.onDiffFeatureClick) {
      return false;
    }
    this.callbacks.onDiffFeatureClick(props);
    return true;
  }

  /** Do what a click on one of `targets` does; the user picks from several. */
  public async openTargets(targets: ClickTarget[]): Promise<void> {
    const target = await chooseFeedTarget(this.feed, targets);
    if (!target) {
      return;
    }
    if (target.removed) {
      this.callbacks.onDiffFeatureClick?.(target.removed);
    } else if (target.table === 'stops') {
      this.callbacks.onStopClick?.(target.key);
    } else {
      this.callbacks.onPathwayClick?.(target.key);
    }
  }

  /**
   * Handle add stop mode clicks
   */
  private async handleAddStopClick(e: MapMouseEvent): Promise<void> {
    if (!this.feed.isOpen) {
      console.error('[InteractionHandler] cannot add a stop: no feed open');
      return;
    }

    const { lng, lat } = e.lngLat;
    const expandedStationId = this.getExpandedStationId?.() ?? null;

    // Leave add-stop mode first so a second click cannot place a second stop
    // while this one is still being written.
    this.setMapMode(MapMode.NAVIGATE);

    const owners = readNewLocationIdOwners(this.feed);
    this.showPendingStopMarker(lng, lat);
    let stop_id: string | null = null;
    try {
      await promptNewEntity({
        title: t('map.newStop'),
        id: {
          table: 'stops',
          suggested: firstFreeId('stop', owners.keys()),
          taken: async (id) => locationIdClash(owners, id),
        },
        fields: [],
        validate: () => null,
        onCreate: async (v) => {
          const newStop = {
            stop_id: v.stop_id,
            stop_name: '',
            stop_lat: String(parseFloat(lat.toFixed(6))),
            stop_lon: String(parseFloat(lng.toFixed(6))),
            parent_station: expandedStationId ?? '',
            location_type: '0',
          };
          console.log('[InteractionHandler] creating stop:', newStop);
          await this.addStopToData(newStop);
          stop_id = v.stop_id;
        },
      });
    } finally {
      this.removePendingStopMarker();
    }

    if (stop_id === null) {
      console.log('[InteractionHandler] new stop cancelled');
      return;
    }
    this.callbacks.onStopClick?.(stop_id);
    console.log(
      `[InteractionHandler] created stop ${stop_id} at ${lat.toFixed(6)}, ${lng.toFixed(6)}`
    );
  }

  /**
   * Draw a marker where the stop being created will go, until the New stop
   * modal closes.
   */
  private showPendingStopMarker(lng: number, lat: number): void {
    this.removePendingStopMarker();
    const accent = mapAccent(this.map);
    this.map.addSource(PENDING_STOP_SOURCE, {
      type: 'geojson',
      data: {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: {},
      },
    });
    this.map.addLayer({
      id: PENDING_STOP_RING_LAYER,
      type: 'circle',
      source: PENDING_STOP_SOURCE,
      paint: {
        'circle-radius': PENDING_STOP_PX / 2 + STATE_RING.gap,
        'circle-color': accent,
        'circle-opacity': STATE_RING.fill,
        'circle-stroke-color': accent,
        'circle-stroke-width': STATE_RING.selected,
      },
    });
    this.map.addLayer({
      id: PENDING_STOP_LAYER,
      type: 'symbol',
      source: PENDING_STOP_SOURCE,
      layout: {
        'icon-image': stopImageId(mapGround(this.map), 'stop', 'large'),
        'icon-size': PENDING_STOP_PX / GRID,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
  }

  private removePendingStopMarker(): void {
    for (const id of [PENDING_STOP_LAYER, PENDING_STOP_RING_LAYER]) {
      if (this.map.getLayer(id)) {
        this.map.removeLayer(id);
      }
    }
    if (this.map.getSource(PENDING_STOP_SOURCE)) {
      this.map.removeSource(PENDING_STOP_SOURCE);
    }
  }

  /**
   * Handle add pathway mode clicks (two-click: from_stop -> to_stop -> modal)
   */
  private async handleAddPathwayClick(e: MapMouseEvent): Promise<void> {
    const endpoints = clickTargetsAt(this.map, e.point).filter(
      ({ table, key, removed }) =>
        table === 'stops' &&
        !removed &&
        this.feed.byKey('stops', key)?.location_type !== '1'
    );
    const stop_id =
      endpoints.length > 0
        ? (await chooseFeedTarget(this.feed, endpoints))?.key
        : (this.queryFeaturesOnLayers(e.point, ['stops-clickarea'])[0]
            ?.properties?.stop_id as string | undefined);
    if (!stop_id || this.currentMode !== MapMode.ADD_PATHWAY) {
      return;
    }

    const clickedStop = this.feed.byKey('stops', stop_id);
    const locationType = parseInt(clickedStop?.location_type ?? '0', 10) || 0;

    if (locationType === 1) {
      showModal({
        title: t('map.invalidStop'),
        body: `<p>${tHtml('map.stationNotEndpoint')}</p>`,
        enterAction: 0,
        escapeAction: 0,
        actions: [{ label: t('map.ok'), onClick: () => {} }],
      });
      return;
    }

    if (this.addPathwayFirstStopId === null) {
      this.addPathwayFirstStopId = stop_id;
      await this.showAddPathwayNotification(
        t('map.pathwayFrom', { id: stop_id })
      );
      return;
    }

    const fromStopId = this.addPathwayFirstStopId;
    const toStopId = stop_id;
    this.addPathwayFirstStopId = null;

    if (fromStopId === toStopId) {
      showModal({
        title: t('map.invalidPathway'),
        body: `<p>${t('map.sameEndpoints')}</p>`,
        enterAction: 0,
        escapeAction: 0,
        actions: [{ label: t('map.ok'), onClick: () => {} }],
      });
      return;
    }

    const pathways = this.feed.table('pathways');
    const intro = `
      <div>
        <div class="label">${fieldLabel(gtfsField(GTFS_TABLES.PATHWAYS, 'from_stop_id'), { label: t('map.fromStop') })}</div>
        <div class="font-mono text-sm bg-base-200 px-3 py-2 rounded">${fromStopId}</div>
      </div>
      <div>
        <div class="label">${fieldLabel(gtfsField(GTFS_TABLES.PATHWAYS, 'to_stop_id'), { label: t('map.toStop') })}</div>
        <div class="font-mono text-sm bg-base-200 px-3 py-2 rounded">${toStopId}</div>
      </div>
    `;

    void promptNewEntity({
      title: t('map.newPathway'),
      createLabel: t('map.createPathway'),
      intro,
      id: {
        table: 'pathways',
        suggested: firstFreeId(
          'pathway',
          pathways.map((p) => p.pathway_id)
        ),
      },
      fields: [
        {
          field: 'pathway_mode',
          tableName: GTFS_TABLES.PATHWAYS,
          label: t('map.pathwayMode'),
          value: '1',
        },
        {
          field: 'is_bidirectional',
          tableName: GTFS_TABLES.PATHWAYS,
          label: t('map.bidirectional'),
          value: '1',
        },
      ],
      validate: (v) => {
        if (v.pathway_mode === '7' && v.is_bidirectional === '1') {
          return t('map.exitGateOneWay');
        }
        return null;
      },
      onCreate: async (v) => {
        const pathwayId = v.pathway_id;
        await this.feed.apply([
          insertOp('pathways', {
            pathway_id: pathwayId,
            from_stop_id: fromStopId,
            to_stop_id: toStopId,
            pathway_mode: String(parseInt(v.pathway_mode, 10)),
            is_bidirectional: String(parseInt(v.is_bidirectional, 10)),
          }),
        ]);
        this.setMapMode(MapMode.NAVIGATE);
        this.callbacks.onPathwayCreated?.(pathwayId);
        console.log(`Created pathway ${pathwayId}`);
      },
    }).then((values) => {
      // Cancelling leaves add-pathway mode, as the old Cancel action did.
      if (!values) {
        this.setMapMode(MapMode.NAVIGATE);
      }
    });
  }

  /**
   * Update cursor based on current mode
   */
  private updateCursor(mode: MapMode): void {
    const canvas = this.map.getCanvas();

    switch (mode) {
      case MapMode.ADD_STOP:
      case MapMode.ADD_PATHWAY:
        canvas.style.cursor = 'crosshair';
        break;
      case MapMode.NAVIGATE:
      default:
        canvas.style.cursor = '';
        break;
    }
  }

  /**
   * Handle mode change logic
   */
  private handleModeChange(previousMode: MapMode, newMode: MapMode): void {
    console.log(`Map mode changed: ${previousMode} -> ${newMode}`);
    if (
      previousMode !== MapMode.ADD_PATHWAY &&
      newMode === MapMode.ADD_PATHWAY
    ) {
      void this.showAddPathwayNotification(t('map.clickTwoStops'));
    } else if (
      previousMode === MapMode.ADD_PATHWAY &&
      newMode !== MapMode.ADD_PATHWAY
    ) {
      this.addPathwayFirstStopId = null;
      void this.clearAddPathwayNotification();
    }
  }

  /**
   * Show the persistent ADD_PATHWAY hint notification, replacing any prior one.
   */
  private async showAddPathwayNotification(message: string): Promise<void> {
    const { notify } =
      await import('gtfs-zone-web-common/ui/notification-system');
    if (this.addPathwayNotificationId !== null) {
      notify.removeNotification(this.addPathwayNotificationId);
    }
    this.addPathwayNotificationId = notify.info(message, { autoHide: false });
  }

  /**
   * Clear the persistent ADD_PATHWAY hint notification, if any.
   */
  private async clearAddPathwayNotification(): Promise<void> {
    if (this.addPathwayNotificationId === null) {
      return;
    }
    const { notify } =
      await import('gtfs-zone-web-common/ui/notification-system');
    notify.removeNotification(this.addPathwayNotificationId);
    this.addPathwayNotificationId = null;
  }

  /** Insert a new stop as one patch. */
  private async addStopToData(stop: Record<string, string>): Promise<void> {
    try {
      await this.feed.apply([insertOp('stops', stop)]);
      console.log('Stop added successfully:', stop.stop_id);

      // Notify callback to refresh map layers properly
      if (this.callbacks.onStopCreated) {
        this.callbacks.onStopCreated(stop.stop_id);
      }
    } catch (error) {
      console.error('Failed to add stop:', error);
      throw error;
    }
  }

  /**
   * Toggle between add stop mode and navigation mode
   */
  public toggleAddStopMode(): void {
    const newMode =
      this.currentMode === MapMode.ADD_STOP
        ? MapMode.NAVIGATE
        : MapMode.ADD_STOP;
    this.setMapMode(newMode);
  }

  /**
   * Toggle between add pathway mode and navigation mode
   */
  public toggleAddPathwayMode(): void {
    const newMode =
      this.currentMode === MapMode.ADD_PATHWAY
        ? MapMode.NAVIGATE
        : MapMode.ADD_PATHWAY;
    this.setMapMode(newMode);
  }

  /**
   * Force navigation mode
   */
  public setNavigationMode(): void {
    this.setMapMode(MapMode.NAVIGATE);
  }

  /**
   * Clean up event listeners and state
   */
  public destroy(): void {
    // Reset state
    this.currentMode = MapMode.NAVIGATE;
    this.callbacks = {};

    // Remove event listeners
    this.map.off('click', this.handleMapClick);

    console.log('Interaction handler destroyed');
  }
}
