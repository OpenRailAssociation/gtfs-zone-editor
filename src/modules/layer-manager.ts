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
  StationInternalsLayers,
  buildStationInternals,
} from 'gtfs-zone-web-common/map/station-internals';
import { listZones, zoneName } from './zone-store';
import { StopMarkerLayers } from 'gtfs-zone-web-common/map/stop-marker-layers';
import { casingColor } from 'gtfs-zone-web-common/gtfs/route-colors';
import {
  ROUTES_CASING_LAYER,
  ROUTE_CASING_WIDTH_STOPS,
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
const ZONE_OUTLINE_OPACITY = 0.8;
// Applied to zones outside the route spotlight, as the stops outside it are.
const ZONE_FILL_OPACITY_DIMMED = 0.03;
const ZONE_OUTLINE_OPACITY_DIMMED = 0.2;

/** Transfer edges of the focused stop. Ephemeral, cleared with the focus. */
const TRANSFER_SOURCE = 'transfer-edges';
const TRANSFER_DASHED_LAYER = 'transfer-edges-dashed';
const TRANSFER_SOLID_LAYER = 'transfer-edges-solid';
const TRANSFER_STUB_LAYER = 'transfer-edges-stub';
const TRANSFER_LAYER_IDS = [
  TRANSFER_DASHED_LAYER,
  TRANSFER_SOLID_LAYER,
  TRANSFER_STUB_LAYER,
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
const TRANSFER_WIDTH = 2.5;
const TRANSFER_WIDTH_HOVERED = 4.5;
const TRANSFER_OPACITY = 0.9;
const TRANSFER_OPACITY_HOVERED = 1;

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG_EQUATOR = 111320;

function segmentLengthM([a, b]: [[number, number], [number, number]]): number {
  const mPerDegLng =
    METERS_PER_DEG_LNG_EQUATOR * Math.cos((a[1] * Math.PI) / 180);
  const dx = (b[0] - a[0]) * mPerDegLng;
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

export class LayerManager {
  private map: MapLibreMap;
  private feed: EditorFeed;
  /** Bumped per stops re-index, so an older one that lands late is dropped. */
  private stopsBuildSeq = 0;

  private readonly stops: StopMarkerLayers;
  private stationInternals: StationInternalsLayers;
  private pathwayHoverBound = false;
  private focusedZoneId: string | null = null;
  private hoveredZoneId: string | null = null;
  // The transfer edge under the pointer elsewhere in the app, if any
  private hoveredTransfer: { from_stop_id: string; to_stop_id: string } | null =
    null;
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
    });
  }

  /** The open feed's rows of a mirrored table; empty with no feed open. */
  private rows(table: 'stops' | 'pathways'): readonly FeedRow[] {
    return this.feed.isOpen ? this.feed.table(table) : [];
  }

  /**
   * Selection color, taken from the active DaisyUI theme. Red is reserved for
   * errors, so selection must not use it.
   */
  private accent(): string {
    return resolveThemeColor('--color-primary', '#3b82f6');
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

    this.stationInternals.remove();
    this.stops.remove();
    this.stops.clearImages();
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
            1.5,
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
      ZONE_FILL_OPACITY_DIMMED,
    ] as unknown as ExpressionSpecification;
  }

  /** The outline counterpart of zoneFillOpacity. */
  private zoneOutlineOpacity(dimmed: boolean): ExpressionSpecification {
    if (!dimmed) {
      return ZONE_OUTLINE_OPACITY as unknown as ExpressionSpecification;
    }
    return [
      'case',
      ['boolean', ['feature-state', 'onRoute'], false],
      ZONE_OUTLINE_OPACITY,
      ZONE_OUTLINE_OPACITY_DIMMED,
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

  /** Add the stops' source and layers, on top of what is on the map. */
  public addStopsLayer(): void {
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

    console.log('[LayerManager] stop layers added');
  }

  /**
   * Set or reset the filter on the stops layers.
   * Pass null to clear it (every stop, children faded in by zoom).
   * Pass an array filter expression to apply a custom filter (e.g., station-expanded view).
   */
  public setStopsFilter(filter: FilterSpecification | null): void {
    this.stops.setFilter(filter);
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
   * Draw the transfers of one stop as edges to the stops they connect to.
   *
   * Scoped to the focused stop rather than being a feed-wide layer: transfers
   * are a property of the stop the user is looking at, and a whole feed's worth
   * of them is unreadable. Types 4 and 5 link two trips rather than two places,
   * so they have no geometry here and are left out.
   */
  public showTransferEdges(
    stop_id: string,
    transfers: readonly FeedRow[]
  ): void {
    this.clearTransferEdges();

    const stops = this.rows('stops');
    const pathways = this.rows('pathways');
    // Own coords where a stop has them, otherwise its laid-out position in the
    // pathway graph, so an edge lands on the dot that is actually drawn.
    const resolveCoord = this.getCachedResolver(stops, pathways);

    const features: GeoJSON.Feature[] = [];
    for (const transfer of transfers) {
      const from = String(transfer.from_stop_id ?? '');
      const to = String(transfer.to_stop_id ?? '');
      if (from !== stop_id && to !== stop_id) {
        continue;
      }
      const type = Number(transfer.transfer_type ?? 0) || 0;
      if (type === 4 || type === 5) {
        continue;
      }

      const fromCoord = from === '' ? null : resolveCoord(from);
      const toCoord = to === '' ? null : resolveCoord(to);
      if (!fromCoord || !toCoord) {
        console.warn(
          `[LayerManager] transfer ${from || '(none)'} -> ${to || '(none)'} cannot be drawn: endpoint has no coordinates`
        );
        continue;
      }

      const properties = {
        from_stop_id: from,
        to_stop_id: to,
        transfer_type: type,
      };
      // Two stops at the same place (a transfer within one station) would be a
      // zero-length line, which MapLibre draws as nothing at all. Mark the
      // place with a dot instead of losing the transfer.
      const geometry: GeoJSON.Geometry =
        segmentLengthM([fromCoord, toCoord]) < TRANSFER_STUB_LENGTH_M
          ? { type: 'Point', coordinates: fromCoord }
          : { type: 'LineString', coordinates: [fromCoord, toCoord] };
      features.push({ type: 'Feature', geometry, properties });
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
    });

    // Red is the error color and type 3 means the transfer is not possible,
    // which is the one case where it is the right read.
    const color = [
      'case',
      ['==', ['get', 'transfer_type'], 3],
      resolveThemeColor('--color-error', '#ef4444'),
      this.accent(),
    ] as unknown as ExpressionSpecification;
    // line-dasharray is not data-driven, so the dashed types need their own
    // layer. 0 (or empty) is a suggestion; 1, 2 and 3 are rules.
    const before = this.belowStops();
    const width = this.transferEmphasis(TRANSFER_WIDTH, TRANSFER_WIDTH_HOVERED);
    const opacity = this.transferEmphasis(
      TRANSFER_OPACITY,
      TRANSFER_OPACITY_HOVERED
    );

    this.map.addLayer(
      {
        id: TRANSFER_DASHED_LAYER,
        type: 'line',
        source: TRANSFER_SOURCE,
        filter: [
          '==',
          ['get', 'transfer_type'],
          0,
        ] as unknown as FilterSpecification,
        paint: {
          'line-color': color,
          'line-width': width,
          'line-opacity': opacity,
          'line-dasharray': [2, 2],
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      } as unknown as Parameters<MapLibreMap['addLayer']>[0],
      before
    );

    this.map.addLayer(
      {
        id: TRANSFER_SOLID_LAYER,
        type: 'line',
        source: TRANSFER_SOURCE,
        filter: [
          '!=',
          ['get', 'transfer_type'],
          0,
        ] as unknown as FilterSpecification,
        paint: {
          'line-color': color,
          'line-width': width,
          'line-opacity': opacity,
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      } as unknown as Parameters<MapLibreMap['addLayer']>[0],
      before
    );

    // Point features only: a circle layer ignores the line geometries.
    this.map.addLayer(
      {
        id: TRANSFER_STUB_LAYER,
        type: 'circle',
        source: TRANSFER_SOURCE,
        paint: {
          'circle-radius': 10,
          'circle-color': 'transparent',
          'circle-stroke-color': color,
          'circle-stroke-width': width,
          'circle-stroke-opacity': opacity,
        },
      } as unknown as Parameters<MapLibreMap['addLayer']>[0],
      before
    );
  }

  /**
   * Emphasis expression for the hovered transfer edge, matched on the endpoint
   * pair the features carry. Built in one place so the three transfer layers
   * and `setHoveredTransfer` never drift apart.
   */
  private transferEmphasis(
    plain: number,
    emphasized: number
  ): ExpressionSpecification | number {
    if (!this.hoveredTransfer) {
      return plain;
    }
    return [
      'case',
      [
        'all',
        ['==', ['get', 'from_stop_id'], this.hoveredTransfer.from_stop_id],
        ['==', ['get', 'to_stop_id'], this.hoveredTransfer.to_stop_id],
      ],
      emphasized,
      plain,
    ] as unknown as ExpressionSpecification;
  }

  /**
   * Light one transfer edge, e.g. from a hovered row in the stop page's
   * transfers list. Purely visual, like `setHoveredStop`. Pass null to clear.
   */
  public setHoveredTransfer(
    edge: { from_stop_id: string; to_stop_id: string } | null
  ): void {
    const same =
      this.hoveredTransfer?.from_stop_id === edge?.from_stop_id &&
      this.hoveredTransfer?.to_stop_id === edge?.to_stop_id;
    if (same) {
      return;
    }
    this.hoveredTransfer = edge;

    const width = this.transferEmphasis(TRANSFER_WIDTH, TRANSFER_WIDTH_HOVERED);
    const opacity = this.transferEmphasis(
      TRANSFER_OPACITY,
      TRANSFER_OPACITY_HOVERED
    );
    for (const layerId of [TRANSFER_DASHED_LAYER, TRANSFER_SOLID_LAYER]) {
      if (this.map.getLayer(layerId)) {
        this.map.setPaintProperty(layerId, 'line-width', width);
        this.map.setPaintProperty(layerId, 'line-opacity', opacity);
      }
    }
    if (this.map.getLayer(TRANSFER_STUB_LAYER)) {
      this.map.setPaintProperty(
        TRANSFER_STUB_LAYER,
        'circle-stroke-width',
        width
      );
      this.map.setPaintProperty(
        TRANSFER_STUB_LAYER,
        'circle-stroke-opacity',
        opacity
      );
    }
  }

  public clearTransferEdges(): void {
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
          'line-color': casingColor(lineColor),
          'line-width': zoomWidth(
            ROUTE_CASING_WIDTH_STOPS,
            null,
            CONFIG.SPOTLIGHT_CASING_BUMP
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
            CONFIG.SPOTLIGHT_LINE_BUMP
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
    this.stops.setSpotlight(stop_ids.length > 0 ? stop_ids : null);
  }

  /**
   * Keep stops fully visible and clickable regardless of the route spotlight.
   *
   * Selection is additive: expanding a station must not hide the platforms it
   * contains, and a transfer edge must land on a dot that is actually drawn.
   * Pass an empty array to clear.
   */
  public setKeptStops(stop_ids: string[]): void {
    this.stops.setKept(stop_ids);
  }

  /**
   * Clear all highlights
   */
  public clearHighlights(): void {
    this.clearTransferEdges();
    this.setFocusedStop(null);
    this.setHoveredStop(null);
    this.setHoveredZone(null);
    this.setRouteStops([]);
    this.setKeptStops([]);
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
    if (!this.map.getSource(STOPS_SOURCE) || !this.feed.isOpen) {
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

  /**
   * The beforeId that puts a layer under the stops. A basemap switch or a feed
   * load removes the stop layers and re-adds them after an await, and a station
   * focused in between gets here first: the layer then goes on top for now,
   * and the stops added after it still land above.
   */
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
