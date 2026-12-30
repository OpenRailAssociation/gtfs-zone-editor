import { Map as MapLibreMap, GeoJSONSource } from 'maplibre-gl';
import type { FilterSpecification, ExpressionSpecification } from 'maplibre-gl';
import { Stops, Pathways } from '../types/gtfs-entities';
import type { EditorFeed, FeedRow } from '../feed/editor-feed';
import { CONFIG } from '../config';
import { buildStopCoordResolver } from 'gtfs-zone-web-common/gtfs/stop-coords';
import {
  STOPS_SOURCE_LAYER,
  mapTileUrl,
  setSourceTiles,
} from './map-tile-protocol';
import {
  clearThemeColorCache,
  resolveThemeColor,
} from 'gtfs-zone-web-common/util/theme-color';
import { ensureMapIcons } from 'gtfs-zone-web-common/map/icons';
import {
  PATHWAYS_CLICKAREA_LAYER,
  STATION_GROUND_FILL_LAYER,
  StationInternalsLayers,
  buildStationInternals,
} from 'gtfs-zone-web-common/map/station-internals';
import { OsmShapeLayers } from 'gtfs-zone-web-common/map/osm-shape-layers';
import type { StationShapes } from 'gtfs-zone-web-common/gtfs/station/station-shapes';
import { drawnTransfers } from '../utils/drawn-transfers';
import { TRANSFER_ICON_PX, ensureTransferIcon } from '../utils/transfer-icon';
import { stopSpotlight } from '../utils/stop-spotlight';
import { listZones, zoneName } from './zone-store';
import { StopMarkerLayers } from 'gtfs-zone-web-common/map/stop-marker-layers';
import { mapAccent, mapGround } from 'gtfs-zone-web-common/map/basemap-control';
import { signImageId } from 'gtfs-zone-web-common/map/stop-marker-style';
import { casingFor, onGround } from 'gtfs-zone-web-common/marks/contrast';
import {
  ARROW_ROOM,
  CASING_PX,
  FADED,
  GRID,
  GROUNDS,
  HIT_PX,
  INK,
  PATHWAY_LINE,
} from 'gtfs-zone-web-common/marks/tokens';
import {
  LAYER_MAX_ZOOM,
  ROUTES_CASING_LAYER,
  ROUTE_CASING_WIDTH_STOPS,
  ROUTE_SPOTLIGHT_BUMP,
  ROUTE_WIDTH_STOPS,
  STOPS_SOURCE,
  zoomWidth,
} from 'gtfs-zone-web-common/map/layer-specs';

/** On-demand zone polygons (locations.geojson). */
const ZONE_SOURCE = 'zones';
const ZONE_FILL_LAYER = 'zones-fill';
const ZONE_OUTLINE_LAYER = 'zones-outline';
const ZONE_FILL_OPACITY = 0.12;
const ZONE_FILL_OPACITY_FOCUSED = 0.3;
const ZONE_FILL_OPACITY_HOVERED = 0.2;

/** Transfer edges of the focused stop. Ephemeral, cleared with the focus. */
const TRANSFER_SOURCE = 'transfer-edges';
const TRANSFER_FOCUS_LAYER = 'transfer-edges-focus';
const TRANSFER_CASING_LAYER = 'transfer-edges-casing';
const TRANSFER_DASHED_LAYER = 'transfer-edges-dashed';
const TRANSFER_SOLID_LAYER = 'transfer-edges-solid';
const TRANSFER_ARROWS_LAYER = 'transfer-edges-arrows';
const TRANSFER_STUB_FOCUS_LAYER = 'transfer-edges-stub-focus';
const TRANSFER_STUB_CASING_LAYER = 'transfer-edges-stub-casing';
const TRANSFER_STUB_LAYER = 'transfer-edges-stub';
const TRANSFER_ICON_LAYER = 'transfer-edges-icon';
const TRANSFER_STUB_ICON_LAYER = 'transfer-edges-stub-icon';
/** Crosses out a transfer that is not possible, at the corner of its icon. */
const TRANSFER_SIGN_LAYER = 'transfer-edges-sign';
const TRANSFER_STUB_SIGN_LAYER = 'transfer-edges-stub-sign';
const TRANSFER_CLICK_LAYER = 'transfer-edges-clickarea';
const TRANSFER_STUB_CLICK_LAYER = 'transfer-edges-stub-clickarea';
export const TRANSFER_CLICK_LAYERS = [
  TRANSFER_CLICK_LAYER,
  TRANSFER_STUB_CLICK_LAYER,
];
const TRANSFER_LAYER_IDS = [
  ...TRANSFER_CLICK_LAYERS,
  TRANSFER_FOCUS_LAYER,
  TRANSFER_CASING_LAYER,
  TRANSFER_DASHED_LAYER,
  TRANSFER_SOLID_LAYER,
  TRANSFER_ARROWS_LAYER,
  TRANSFER_STUB_FOCUS_LAYER,
  TRANSFER_STUB_CASING_LAYER,
  TRANSFER_STUB_LAYER,
  TRANSFER_ICON_LAYER,
  TRANSFER_STUB_ICON_LAYER,
  TRANSFER_SIGN_LAYER,
  TRANSFER_STUB_SIGN_LAYER,
];
/** Below this the two endpoints are the same place and the line has nothing to draw. */
const TRANSFER_STUB_LENGTH_M = 5;

const SHAPE_SOURCE = 'focused-shape';
const SHAPE_CASING_LAYER = 'focused-shape-casing';
const SHAPE_LINE_LAYER = 'focused-shape-line';
const SHAPE_DIRECTION_LAYER = 'focused-shape-direction';
const SHAPE_LAYER_IDS = [
  SHAPE_DIRECTION_LAYER,
  SHAPE_LINE_LAYER,
  SHAPE_CASING_LAYER,
];
/** Clear of a station's marker, which is often at the same place and wins a click. */
export const TRANSFER_STUB_RADIUS = 21;
const TRANSFER_SIGN_PX = 13;
const TRANSFER_ARROW_SIZE = 1.5;
/** From the middle of the icon to that of the arrow beside it, in px. */
const TRANSFER_ARROW_AWAY = 20;
/** From the middle of the icon to that of its sign, right and up, in px. */
const TRANSFER_SIGN_AWAY = 9;
/**
 * In tile units, the most MapLibre takes: a line cut at the edge of a tile has
 * its arrow and sign at the centre of what is left, and twice.
 */
const TRANSFER_TILE_BUFFER = 512;

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;
/** Of the map at zoom 0, whose one tile is 512 px. */
const DEG_LNG_PER_PX = 360 / 512;

function segmentLengthM([a, b]: [[number, number], [number, number]]): number {
  const mPerDegLng =
    METERS_PER_DEG_LNG_EQUATOR * Math.cos((a[1] * Math.PI) / 180);
  const dx = (b[0] - a[0]) * mPerDegLng;
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** The first whole zoom at which a line this long has room for an arrow. */
function arrowZoom(a: [number, number], b: [number, number]): number {
  const px =
    segmentLengthM([a, b]) /
    (METERS_PER_DEG_LNG_EQUATOR *
      Math.cos((a[1] * Math.PI) / 180) *
      DEG_LNG_PER_PX);
  return Math.ceil(Math.log2((2 * ARROW_ROOM) / px));
}

export class LayerManager {
  private map: MapLibreMap;
  private feed: EditorFeed;
  /** Bumped per stops re-index, so an older one that lands late is dropped. */
  private stopsBuildSeq = 0;

  private readonly stops: StopMarkerLayers;
  private stopsFilter: FilterSpecification | null = null;
  private movedStopId: string | null = null;
  /** Stops of the route spotlight; empty without one. */
  private routeStops: readonly string[] = [];
  /** Of the open station, and those lit whatever is spotlit. */
  private kept: { members: readonly string[]; always: readonly string[] } = {
    members: [],
    always: [],
  };
  /** What the open stop or pathway touches; null when it dims nothing. */
  private touchedStops: readonly string[] | null = null;
  private stationInternals: StationInternalsLayers;
  private readonly osm: OsmShapeLayers;
  private hasOsmShapes = false;
  private pathwayHoverBound = false;
  private focusedZoneId: string | null = null;
  private hoveredZoneId: string | null = null;
  /** What `showTransferEdges` drew, to draw it again in another theme. */
  private shownTransfers: {
    stop_id: string;
    transfers: readonly FeedRow[];
  } | null = null;
  /** `other_stop_id` of the transfer edge that is pointed at, if any. */
  private hoveredTransfer: string | null = null;
  // Zones of the currently spotlighted route (onRoute feature-state holders)
  private routeZoneIds: string[] = [];

  private _resolverDirty = true;
  private _cachedResolver:
    ((stop_id: string) => [number, number] | null) | null = null;

  private readonly onPathwayMouseEnter = () => {
    this.map.getCanvas().style.cursor = 'pointer';
  };
  private readonly onPathwayMouseLeave = () => {
    this.map.getCanvas().style.cursor = '';
  };

  constructor(map: MapLibreMap, feed: EditorFeed) {
    this.map = map;
    this.feed = feed;
    this.stops = new StopMarkerLayers(map, {
      source: STOPS_SOURCE,
      sourceLayer: STOPS_SOURCE_LAYER,
    });
    this.stationInternals = new StationInternalsLayers(map, {
      groundBefore: () => this.belowRoutes(),
      pathwaysBefore: () => this.belowStops(),
      clickable: true,
      onTouched: (stop_ids) => {
        this.touchedStops = stop_ids;
        this.applySpotlight();
      },
    });
    this.osm = new OsmShapeLayers(map, {
      before: () => STATION_GROUND_FILL_LAYER,
    });
  }

  /** The open feed's rows of a mirrored table; empty with no feed open. */
  private rows(table: 'stops' | 'pathways'): readonly FeedRow[] {
    return this.feed.isOpen ? this.feed.table(table) : [];
  }

  /**
   * Selection color, from the active DaisyUI theme and legible on the basemap.
   * Red is reserved for errors, so selection must not use it.
   */
  private accent(): string {
    return mapAccent(this.map);
  }

  /**
   * Re-resolve the accent against the now-active theme and repaint every
   * property that uses it. Called by the theme controller.
   */
  public refreshAccentColor(): void {
    clearThemeColorCache();
    const accent = this.accent();
    this.stops.refreshTheme();
    if (this.map.getLayer(ZONE_FILL_LAYER)) {
      this.map.setPaintProperty(ZONE_FILL_LAYER, 'fill-color', accent);
    }
    if (this.map.getLayer(ZONE_OUTLINE_LAYER)) {
      this.map.setPaintProperty(ZONE_OUTLINE_LAYER, 'line-color', accent);
    }
    if (this.shownTransfers) {
      const { stop_id, transfers } = this.shownTransfers;
      this.showTransferEdges(stop_id, transfers);
    }
    console.log(`[LayerManager] Accent color refreshed to ${accent}`);
  }

  /**
   * Clear all managed layers and sources
   */
  public clearAllLayers(): void {
    const layersToRemove = [
      ...TRANSFER_LAYER_IDS,
      ...SHAPE_LAYER_IDS,
      ZONE_FILL_LAYER,
      ZONE_OUTLINE_LAYER,
      // Legacy layers for backward compatibility
      'stops',
      'routes',
      'shapes',
    ];

    this.osm.remove();
    this.stationInternals.remove();
    this.stops.remove();
    const sourcesToRemove = [
      STOPS_SOURCE,
      TRANSFER_SOURCE,
      SHAPE_SOURCE,
      ZONE_SOURCE,
    ];

    layersToRemove.forEach((layerId) => {
      if (this.map.getLayer(layerId)) {
        this.map.removeLayer(layerId);
      }
    });

    sourcesToRemove.forEach((sourceId) => {
      if (this.map.getSource(sourceId)) {
        this.map.removeSource(sourceId);
      }
    });
  }

  /**
   * Build (or refresh) the on-demand zone polygons from locations.geojson.
   *
   * The stored feature ids are copied into a `location_id` property because
   * MapLibre coerces non-numeric GeoJSON feature ids, and feature-state (the
   * focus highlight) has to survive a string id like "zone-north".
   */
  public updateZonesLayer(): void {
    if (!this.isDrawn()) {
      return;
    }
    const features: GeoJSON.Feature[] = (
      this.feed.isOpen ? listZones(this.feed) : []
    ).map((feature) => ({
      type: 'Feature',
      geometry: feature.geometry,
      properties: {
        ...(feature.properties ?? {}),
        location_id: String(feature.id),
        zone_name: zoneName(feature),
      },
    }));
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features,
    };

    const source = this.map.getSource(ZONE_SOURCE) as GeoJSONSource | undefined;
    if (source) {
      source.setData(data);
    } else {
      this.map.addSource(ZONE_SOURCE, {
        type: 'geojson',
        data,
        promoteId: 'location_id',
      });
      // A fresh source means setStyle wiped the old one and its feature state.
      this.focusedZoneId = null;
      this.hoveredZoneId = null;
      this.routeZoneIds = [];
    }

    this.addZoneLayers();
    console.log(
      `[LayerManager] Zones layer updated (${features.length} zones)`
    );
  }

  /**
   * Fill + outline for the zone polygons.
   *
   * Both go in below the route lines and the stop circles: a zone covers whole
   * neighbourhoods, and on top it would swallow every stop and route click.
   */
  private addZoneLayers(): void {
    if (this.map.getLayer(ZONE_FILL_LAYER)) {
      return;
    }
    const accent = this.accent();
    const before = this.belowRoutes();

    this.map.addLayer(
      {
        id: ZONE_FILL_LAYER,
        type: 'fill',
        source: ZONE_SOURCE,
        paint: {
          'fill-color': accent,
          'fill-opacity': this.zoneFillOpacity(this.routeZoneIds.length > 0),
        },
      },
      before
    );

    this.map.addLayer(
      {
        id: ZONE_OUTLINE_LAYER,
        type: 'line',
        source: ZONE_SOURCE,
        paint: {
          'line-color': accent,
          'line-width': [
            'case',
            ['boolean', ['feature-state', 'focused'], false],
            3,
            ['boolean', ['feature-state', 'hovered'], false],
            2.5,
            2,
          ] as unknown as ExpressionSpecification,
          'line-opacity': this.zoneOutlineOpacity(this.routeZoneIds.length > 0),
          'line-dasharray': [4, 2],
        },
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
      },
      before
    );
  }

  /**
   * Zone fill opacity. Focused wins over hovered: hovering must never disturb
   * the selection, same rule as the stop layers. When a route spotlight is
   * active, zones outside it are dimmed instead of getting the base value.
   */
  private zoneFillOpacity(dimmed: boolean): ExpressionSpecification {
    const base = [
      'case',
      ['boolean', ['feature-state', 'focused'], false],
      ZONE_FILL_OPACITY_FOCUSED,
      ['boolean', ['feature-state', 'hovered'], false],
      ZONE_FILL_OPACITY_HOVERED,
      ZONE_FILL_OPACITY,
    ];
    if (!dimmed) {
      return base as unknown as ExpressionSpecification;
    }
    return [
      'case',
      ['boolean', ['feature-state', 'onRoute'], false],
      base,
      ZONE_FILL_OPACITY * FADED,
    ] as unknown as ExpressionSpecification;
  }

  /** The outline counterpart of zoneFillOpacity. */
  private zoneOutlineOpacity(
    dimmed: boolean
  ): ExpressionSpecification | number {
    if (!dimmed) {
      return 1;
    }
    return [
      'case',
      ['boolean', ['feature-state', 'onRoute'], false],
      1,
      FADED,
    ] as unknown as ExpressionSpecification;
  }

  /**
   * The zone half of the route spotlight: marks the zones a route touches with
   * the onRoute feature-state and dims every other polygon. Pass an empty array
   * to clear. Owned by MapController.applySpotlight, same as setRouteStops.
   */
  public setRouteZones(location_ids: string[]): void {
    console.log(`[LayerManager] Spotlighting ${location_ids.length} zones`);

    if (this.map.getSource(ZONE_SOURCE)) {
      for (const id of this.routeZoneIds) {
        this.map.setFeatureState(
          { source: ZONE_SOURCE, id },
          { onRoute: false }
        );
      }
      for (const id of location_ids) {
        this.map.setFeatureState(
          { source: ZONE_SOURCE, id },
          { onRoute: true }
        );
      }
    }
    this.routeZoneIds = this.map.getSource(ZONE_SOURCE) ? location_ids : [];

    const dimmed = this.routeZoneIds.length > 0;
    if (this.map.getLayer(ZONE_FILL_LAYER)) {
      this.map.setPaintProperty(
        ZONE_FILL_LAYER,
        'fill-opacity',
        this.zoneFillOpacity(dimmed)
      );
    }
    if (this.map.getLayer(ZONE_OUTLINE_LAYER)) {
      this.map.setPaintProperty(
        ZONE_OUTLINE_LAYER,
        'line-opacity',
        this.zoneOutlineOpacity(dimmed)
      );
    }
  }

  /**
   * Light the focused zone. Separate from setFocusedStop: a zone is a polygon
   * in its own source and nothing about the stop layers applies to it.
   */
  public setFocusedZone(location_id: string | null): void {
    if (this.focusedZoneId === location_id) {
      return;
    }
    console.log('[LayerManager] setFocusedZone', {
      prev: this.focusedZoneId,
      next: location_id,
    });
    try {
      if (this.focusedZoneId !== null && this.map.getSource(ZONE_SOURCE)) {
        this.map.setFeatureState(
          { source: ZONE_SOURCE, id: this.focusedZoneId },
          { focused: false }
        );
      }
      this.focusedZoneId = location_id;
      if (location_id !== null && this.map.getSource(ZONE_SOURCE)) {
        this.map.setFeatureState(
          { source: ZONE_SOURCE, id: location_id },
          { focused: true }
        );
      }
    } catch (error) {
      console.warn(
        '[LayerManager] Could not set focused zone:',
        location_id,
        error
      );
    }
  }

  /**
   * Light a zone being hovered elsewhere in the app. Separate feature state
   * from `focused` for the same reason as stops: hovering must not disturb the
   * selection, and a zone that is both reads as focused.
   */
  public setHoveredZone(location_id: string | null): void {
    if (this.hoveredZoneId === location_id) {
      return;
    }
    try {
      if (this.hoveredZoneId !== null && this.map.getSource(ZONE_SOURCE)) {
        this.map.setFeatureState(
          { source: ZONE_SOURCE, id: this.hoveredZoneId },
          { hovered: false }
        );
      }
      this.hoveredZoneId = location_id;
      if (location_id !== null && this.map.getSource(ZONE_SOURCE)) {
        this.map.setFeatureState(
          { source: ZONE_SOURCE, id: location_id },
          { hovered: true }
        );
      }
    } catch (error) {
      console.warn(
        '[LayerManager] Could not set hovered zone:',
        location_id,
        error
      );
    }
  }

  /**
   * Whether the feed is on the map: `addStopsLayer` starts that, and what else
   * the feed or the focus shows is added after it. Until then an update has
   * nothing to change, and the draw to come reads the feed and the focus as
   * they are.
   */
  private isDrawn(): boolean {
    return !!this.map.getSource(STOPS_SOURCE);
  }

  /** Add the stops' source and layers, on top of what is on the map. */
  public addStopsLayer(): void {
    this.stops.clearImages();
    // Vector tiles cut in the feed worker (see MapTiles.buildStops), empty
    // until the re-index below lands. promoteId tells MapLibre to use the
    // stop_id property as the feature id for feature-state lookups, keeping
    // string ids like "place-jfk" that the vector-tile encoder cannot carry.
    if (!this.map.getSource(STOPS_SOURCE)) {
      this.map.addSource(STOPS_SOURCE, {
        type: 'vector',
        tiles: [mapTileUrl(null)],
        maxzoom: CONFIG.MAP_STOPS_MAXZOOM,
        promoteId: 'stop_id',
      });
    }
    this.updateStopsData();
    this.stops.addTo();
    this.addStopsHoverBehavior();
    this.refreshStationInternals();
    this.drawOsmShapes();

    console.log('[LayerManager] stop layers added');
  }

  /**
   * What OpenStreetMap has at the open station, under all that is the feed's;
   * null for none.
   *
   * @param level the `level_index` that is open: shapes of others fade
   */
  public setOsmShapes(
    shapes: StationShapes | null,
    level: number | null
  ): void {
    this.hasOsmShapes = shapes !== null;
    this.osm.setShapes(shapes);
    this.osm.setFocus(level, null);
    this.drawOsmShapes();
  }

  private drawOsmShapes(): void {
    if (!this.hasOsmShapes) {
      this.osm.remove();
    } else if (this.isDrawn()) {
      this.osm.addLayers();
    }
  }

  /**
   * Set or reset the filter on the stops layers.
   * Pass null to clear it (every stop, children faded in by zoom).
   * Pass an array filter expression to apply a custom filter (e.g., station-expanded view).
   */
  public setStopsFilter(filter: FilterSpecification | null): void {
    this.stopsFilter = filter;
    this.applyStopsFilter();
  }

  /** Leave out the stop that the move mode draws itself; null for none. */
  public setMovedStop(stop_id: string | null): void {
    this.movedStopId = stop_id;
    this.applyStopsFilter();
  }

  private applyStopsFilter(): void {
    const filters = [
      ...(this.stopsFilter ? [this.stopsFilter] : []),
      ...(this.movedStopId === null
        ? []
        : [['!=', ['get', 'stop_id'], this.movedStopId]]),
    ];
    this.stops.setFilter(
      filters.length > 0
        ? (['all', ...filters] as unknown as FilterSpecification)
        : null
    );
  }

  /**
   * Add hover behavior for stops
   */
  private addStopsHoverBehavior(): void {
    // Only the clickarea layer: its radius collapses for hidden stops, so
    // hovering an invisible stop doesn't show a pointer cursor.
    this.map.on('mouseenter', this.stops.clickLayer, () => {
      this.map.getCanvas().style.cursor = 'pointer';
    });

    this.map.on('mouseleave', this.stops.clickLayer, () => {
      this.map.getCanvas().style.cursor = '';
    });
  }

  /**
   * Draw the transfers of one stop as edges to the stops they connect to, see
   * `drawnTransfers`.
   *
   * Scoped to the focused stop rather than being a feed-wide layer: transfers
   * are a property of the stop the user is looking at, and a whole feed's worth
   * of them is unreadable.
   */
  public showTransferEdges(
    stop_id: string,
    transfers: readonly FeedRow[]
  ): void {
    this.clearTransferEdges();
    if (!this.isDrawn()) {
      return;
    }
    this.shownTransfers = { stop_id, transfers };

    const stops = this.rows('stops');
    const pathways = this.rows('pathways');
    // Own coords where a stop has them, otherwise its laid-out position in the
    // pathway graph, so an edge lands on the dot that is actually drawn.
    const resolveCoord = this.getCachedResolver(stops, pathways);

    const features: GeoJSON.Feature[] = [];
    for (const { path, ...transfer } of drawnTransfers(stop_id, transfers)) {
      const [from, to] = path.map((id) =>
        id === '' ? null : resolveCoord(id)
      );
      if (!from || !to) {
        console.warn(
          `[LayerManager] transfer ${path.map((id) => id || '(none)').join(' -> ')} cannot be drawn: endpoint has no coordinates`
        );
        continue;
      }

      // Two stops at the same place (a transfer within one station) would be a
      // zero-length line, which MapLibre draws as nothing at all. Mark the
      // place with a ring instead of losing the transfer.
      const geometry: GeoJSON.Geometry =
        segmentLengthM([from, to]) < TRANSFER_STUB_LENGTH_M
          ? { type: 'Point', coordinates: from }
          : { type: 'LineString', coordinates: [from, to] };
      features.push({
        type: 'Feature',
        geometry,
        properties: {
          ...transfer,
          ...(transfer.is_one_way && { arrow_zoom: arrowZoom(from, to) }),
        },
      });
    }

    console.log(
      `[LayerManager] transfer edges for ${stop_id}: ${features.length}`
    );
    if (features.length === 0) {
      return;
    }

    this.map.addSource(TRANSFER_SOURCE, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features },
      promoteId: 'other_stop_id',
      buffer: TRANSFER_TILE_BUFFER,
    });
    this.addTransferLayers();
  }

  /**
   * An ink core in a pale casing on every ground, the reverse of a walkway's
   * pale core, so that the two are told apart. The accent is only under the one
   * that is pointed at.
   */
  private addTransferLayers(): void {
    // Red is the error color and type 3 means the transfer is not possible,
    // which is the one case where it is the right read. A sign says so too.
    const ground = mapGround(this.map);
    const accent = this.accent();
    const error = onGround(
      resolveThemeColor('--color-error', '#ef4444'),
      ground
    );
    const isImpossible = ['==', ['get', 'kind'], 'impossible'];
    const isSuggested = ['==', ['get', 'kind'], 'suggested'];
    const isLine = ['==', ['geometry-type'], 'LineString'];
    const isStub = ['!', isLine];
    const color = ['case', isImpossible, error, INK];
    const casing = [
      'case',
      isImpossible,
      casingFor(error, ground),
      GROUNDS[ground].edge,
    ];
    const glow = {
      width: PATHWAY_LINE.normal + PATHWAY_LINE.hovered,
      opacity: ['case', ['boolean', ['feature-state', 'hovered'], false], 1, 0],
    };
    const before = this.belowStops();
    const add = (layer: Record<string, unknown>) =>
      this.map.addLayer(
        { source: TRANSFER_SOURCE, ...layer } as unknown as Parameters<
          MapLibreMap['addLayer']
        >[0],
        before
      );
    const line = (
      id: string,
      filter: unknown[],
      paint: Record<string, unknown>
    ) =>
      add({
        id,
        type: 'line',
        filter,
        paint,
        layout: {
          'line-cap': paint['line-dasharray'] ? 'butt' : 'round',
          'line-join': 'round',
        },
      });
    // A circle layer would draw the ends of the lines as well.
    const ring = (id: string, paint: Record<string, unknown>) =>
      add({
        id,
        type: 'circle',
        filter: isStub,
        paint: {
          'circle-radius': TRANSFER_STUB_RADIUS,
          'circle-color': 'transparent',
          ...paint,
        },
      });

    line(TRANSFER_FOCUS_LAYER, isLine, {
      'line-color': accent,
      'line-width': glow.width,
      'line-opacity': glow.opacity,
    });
    line(TRANSFER_CASING_LAYER, isLine, {
      'line-color': casing,
      'line-width': PATHWAY_LINE.normal + CASING_PX,
    });
    // line-dasharray is not data-driven, so the dashed ones need their own
    // layer.
    line(TRANSFER_DASHED_LAYER, isSuggested, {
      'line-color': color,
      'line-width': PATHWAY_LINE.normal,
      'line-dasharray': [2, 2],
    });
    line(TRANSFER_SOLID_LAYER, ['!', isSuggested], {
      'line-color': color,
      'line-width': PATHWAY_LINE.normal,
    });

    // A stroke is outside the radius, so each starts half its extra width in.
    const stroke = (width: number, more: Record<string, unknown>) => ({
      'circle-radius': TRANSFER_STUB_RADIUS - width / 2,
      'circle-stroke-width': width,
      ...more,
    });
    ring(
      TRANSFER_STUB_FOCUS_LAYER,
      stroke(glow.width, {
        'circle-stroke-color': accent,
        'circle-stroke-opacity': glow.opacity,
      })
    );
    ring(
      TRANSFER_STUB_CASING_LAYER,
      stroke(PATHWAY_LINE.normal + CASING_PX, { 'circle-stroke-color': casing })
    );
    ring(
      TRANSFER_STUB_LAYER,
      stroke(PATHWAY_LINE.normal, { 'circle-stroke-color': color })
    );

    ensureMapIcons(this.map);
    add({
      id: TRANSFER_ARROWS_LAYER,
      type: 'symbol',
      filter: [
        'all',
        isLine,
        [
          '>=',
          ['zoom'],
          ['coalesce', ['get', 'arrow_zoom'], LAYER_MAX_ZOOM + 1],
        ],
      ],
      layout: {
        'symbol-placement': 'line-center',
        'icon-image': 'route-arrow',
        'icon-size': TRANSFER_ARROW_SIZE,
        'icon-offset': [TRANSFER_ARROW_AWAY / TRANSFER_ARROW_SIZE, 0],
        'icon-keep-upright': false,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
    const icon = [
      'case',
      isImpossible,
      ensureTransferIcon(this.map, error, casingFor(error, ground)),
      ensureTransferIcon(this.map, INK, GROUNDS[ground].edge),
    ];
    for (const [id, filter, placement] of [
      [TRANSFER_ICON_LAYER, isLine, 'line-center'],
      [TRANSFER_STUB_ICON_LAYER, isStub, 'point'],
    ] as const) {
      add({
        id,
        type: 'symbol',
        filter,
        layout: {
          'symbol-placement': placement,
          'icon-image': icon,
          'icon-offset':
            placement === 'point' ? [0, -TRANSFER_STUB_RADIUS] : [0, 0],
          'icon-rotation-alignment': 'viewport',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }
    const size = TRANSFER_SIGN_PX / GRID;
    for (const [id, filter, placement] of [
      [TRANSFER_SIGN_LAYER, isLine, 'line-center'],
      [TRANSFER_STUB_SIGN_LAYER, isStub, 'point'],
    ] as const) {
      add({
        id,
        type: 'symbol',
        filter: ['all', filter, isImpossible],
        layout: {
          'symbol-placement': placement,
          'icon-image': signImageId(ground, 'removed'),
          'icon-size': size,
          'icon-offset': [
            TRANSFER_SIGN_AWAY / size,
            -(
              TRANSFER_SIGN_AWAY +
              (placement === 'point' ? TRANSFER_STUB_RADIUS : 0)
            ) / size,
          ],
          'icon-rotation-alignment': 'viewport',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }

    line(TRANSFER_CLICK_LAYER, isLine, {
      'line-width': HIT_PX,
      'line-opacity': 0,
    });
    ring(TRANSFER_STUB_CLICK_LAYER, {
      'circle-radius': TRANSFER_STUB_RADIUS + TRANSFER_ICON_PX / 2,
    });
  }

  /**
   * Light one transfer edge, in whichever direction it is named: pointed at on
   * the map, or in a row of the stop page's transfers list. Purely visual, like
   * `setHoveredStop`. Pass null to clear.
   */
  public setHoveredTransfer(
    edge: { from_stop_id: string; to_stop_id: string } | null
  ): void {
    const other =
      edge && this.shownTransfers
        ? edge.from_stop_id === this.shownTransfers.stop_id
          ? edge.to_stop_id
          : edge.from_stop_id
        : null;
    if (this.hoveredTransfer === other) {
      return;
    }
    const mark = (id: string | null, hovered: boolean) => {
      if (id !== null && this.map.getSource(TRANSFER_SOURCE)) {
        this.map.setFeatureState({ source: TRANSFER_SOURCE, id }, { hovered });
      }
    };
    mark(this.hoveredTransfer, false);
    this.hoveredTransfer = other;
    mark(other, true);
  }

  public clearTransferEdges(): void {
    this.shownTransfers = null;
    this.hoveredTransfer = null;
    for (const layerId of TRANSFER_LAYER_IDS) {
      if (this.map.getLayer(layerId)) {
        this.map.removeLayer(layerId);
      }
    }
    if (this.map.getSource(TRANSFER_SOURCE)) {
      this.map.removeSource(TRANSFER_SOURCE);
    }
  }

  /**
   * Draw one shape's line with direction arrows, below the stops, in `color`
   * or the accent color. Replaces any shape drawn before.
   */
  public showShapeLine(
    coordinates: [number, number][],
    color: string | null
  ): void {
    this.clearShapeLine();
    if (!this.isDrawn()) {
      return;
    }
    const lineColor = color ?? this.accent();
    if (coordinates.length < 2) {
      console.warn(
        `[LayerManager] shape line needs two points, got ${coordinates.length}`
      );
      return;
    }
    this.map.addSource(SHAPE_SOURCE, {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates },
      },
    });
    const before = this.belowStops();
    const layout = {
      'line-cap': 'round',
      'line-join': 'round',
    } as const;
    this.map.addLayer(
      {
        id: SHAPE_CASING_LAYER,
        type: 'line',
        source: SHAPE_SOURCE,
        paint: {
          'line-color': casingFor(lineColor, mapGround(this.map)),
          'line-width': zoomWidth(
            ROUTE_CASING_WIDTH_STOPS,
            null,
            ROUTE_SPOTLIGHT_BUMP
          ),
        },
        layout,
      },
      before
    );
    this.map.addLayer(
      {
        id: SHAPE_LINE_LAYER,
        type: 'line',
        source: SHAPE_SOURCE,
        paint: {
          'line-color': lineColor,
          'line-width': zoomWidth(
            ROUTE_WIDTH_STOPS,
            null,
            ROUTE_SPOTLIGHT_BUMP
          ),
        },
        layout,
      },
      before
    );
    ensureMapIcons(this.map);
    this.map.addLayer(
      {
        id: SHAPE_DIRECTION_LAYER,
        type: 'symbol',
        source: SHAPE_SOURCE,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 100,
          'icon-image': 'route-arrow',
          'icon-rotation-alignment': 'map',
          'icon-keep-upright': false,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 16, 1],
        },
        paint: { 'icon-opacity': CONFIG.ROUTE_ARROW_OPACITY },
      },
      before
    );
    console.log(`[LayerManager] shape line: ${coordinates.length} points`);
  }

  public clearShapeLine(): void {
    for (const layerId of SHAPE_LAYER_IDS) {
      if (this.map.getLayer(layerId)) {
        this.map.removeLayer(layerId);
      }
    }
    if (this.map.getSource(SHAPE_SOURCE)) {
      this.map.removeSource(SHAPE_SOURCE);
    }
  }

  /**
   * Spotlight the stops of a route: they stay visible and clickable at any
   * zoom, and all others are dimmed. An empty array clears the spotlight.
   */
  public setRouteStops(stop_ids: string[]): void {
    console.log(`[LayerManager] Spotlighting ${stop_ids.length} route stops`);
    this.routeStops = stop_ids;
    this.applySpotlight();
  }

  /**
   * Keep stops visible and clickable regardless of the route spotlight: the
   * `members` of the open station, and `always` the ends of transfer edges,
   * which have to land on a dot that is drawn. While a stop or a pathway in the
   * station is open, only the members it touches are at full strength.
   */
  public setKeptStops(members: string[], always: string[]): void {
    this.kept = { members, always };
    this.applySpotlight();
  }

  /** The route spotlight and what the open object touches, as one. */
  private applySpotlight(): void {
    const { kept, spotlit } = stopSpotlight({
      routeStops: this.routeStops,
      ...this.kept,
      touched: this.touchedStops,
    });
    this.stops.setKept(kept);
    this.stops.setSpotlight(spotlit);
  }

  /**
   * Clear all highlights
   */
  public clearHighlights(): void {
    this.clearTransferEdges();
    this.setFocusedStop(null);
    this.setHoveredStop(null);
    this.setHoveredPathway(null);
    this.setHoveredZone(null);
    this.setRouteStops([]);
    this.setKeptStops([], []);
    if (this.routeZoneIds.length > 0) {
      this.setRouteZones([]);
    }
  }

  public setFocusedStop(stop_id: string | null): void {
    this.stops.setFocused(stop_id);
    const stop =
      stop_id !== null && this.feed.isOpen
        ? this.feed.byKey('stops', stop_id)
        : null;
    this.stationInternals.setFocusedStop(
      stop && stop.location_type !== '1' ? stop_id : null
    );
  }

  /**
   * Light the halo for a stop being hovered elsewhere in the app. Separate
   * feature state from `focused` so hovering never disturbs the selection, and
   * so a stop that is both reads as focused.
   */
  public setHoveredStop(stop_id: string | null): void {
    this.setHoveredStops(stop_id === null ? [] : [stop_id]);
  }

  /**
   * The set-valued form: a location group hover lights every member stop at
   * once. Clearing always clears the whole previous set, so no stop stays lit
   * after the pointer leaves.
   */
  public setHoveredStops(stop_ids: string[]): void {
    this.stops.setHovered(stop_ids);
  }

  public setFocusedPathway(pathway_id: string | null): void {
    this.stationInternals.setFocusedPathway(pathway_id);
  }

  public setHoveredPathway(pathway_id: string | null): void {
    this.stationInternals.setHoveredPathway(pathway_id);
  }

  public invalidateCoordResolver(): void {
    this._resolverDirty = true;
  }

  /** Where the map draws a stop, its own coordinates or not. */
  public stopPosition(stop_id: string): [number, number] | null {
    return this.getCachedResolver(
      this.rows('stops') as readonly Stops[],
      this.rows('pathways') as readonly Pathways[]
    )(stop_id);
  }

  private getCachedResolver(
    stops: readonly Stops[],
    pathways: readonly Pathways[]
  ): (stop_id: string) => [number, number] | null {
    if (!this._resolverDirty && this._cachedResolver) {
      return this._cachedResolver;
    }
    this._cachedResolver = buildStopCoordResolver(stops, pathways);
    this._resolverDirty = false;
    return this._cachedResolver;
  }

  /**
   * Re-index the stops in the feed worker, then point the source at the new
   * tiles. Runs in the background; a newer call supersedes an older one.
   */
  public updateStopsData(): void {
    if (!this.isDrawn() || !this.feed.isOpen) {
      return;
    }
    this.stops.setStopCount(this.rows('stops').length);
    const seq = ++this.stopsBuildSeq;
    const t0 = performance.now();
    this.feed
      .mapStops()
      .then(({ stops }) => {
        if (seq !== this.stopsBuildSeq) {
          console.log('[LayerManager] stops re-index superseded');
          return;
        }
        setSourceTiles(this.map, STOPS_SOURCE, mapTileUrl('stops'));
        console.log(
          `[LayerManager] ${stops} stops re-indexed in ${Math.round(performance.now() - t0)}ms`
        );
      })
      .catch((err: unknown) =>
        console.error('[LayerManager] stops re-index failed:', err)
      );
  }

  /**
   * Check if a layer exists
   */
  public hasLayer(layerId: string): boolean {
    return !!this.map.getLayer(layerId);
  }

  /**
   * Check if a source exists
   */
  public hasSource(sourceId: string): boolean {
    return !!this.map.getSource(sourceId);
  }

  /**
   * Rebuild every station's ground blob and pathways from the feed and make
   * sure their layers are on the map. Call after stops or pathways change and
   * after the stop layers are (re-)added.
   */
  public refreshStationInternals(): void {
    if (!this.isDrawn()) {
      return;
    }
    const stops = this.rows('stops') as readonly Stops[];
    const pathways = this.rows('pathways') as readonly Pathways[];
    this.stationInternals.setData(
      buildStationInternals(
        stops,
        pathways,
        this.getCachedResolver(stops, pathways)
      )
    );
    this.stationInternals.addLayers();
    if (!this.pathwayHoverBound) {
      this.map.on(
        'mouseenter',
        PATHWAYS_CLICKAREA_LAYER,
        this.onPathwayMouseEnter
      );
      this.map.on(
        'mouseleave',
        PATHWAYS_CLICKAREA_LAYER,
        this.onPathwayMouseLeave
      );
      this.pathwayHoverBound = true;
    }
  }

  /**
   * Narrow the station internals to the expanded station, shown at any zoom,
   * or pass null to fade every station's in by zoom.
   */
  public setExpandedStation(station_id: string | null): void {
    this.stationInternals.setExpandedStation(station_id);
  }

  /** The beforeId that puts a layer under the stops. */
  private belowStops(): string | undefined {
    const { bottomLayer } = this.stops;
    return this.map.getLayer(bottomLayer) ? bottomLayer : undefined;
  }

  /** The beforeId that puts a layer under the route lines and the stops. */
  private belowRoutes(): string | undefined {
    return this.map.getLayer(ROUTES_CASING_LAYER)
      ? ROUTES_CASING_LAYER
      : this.belowStops();
  }
}
