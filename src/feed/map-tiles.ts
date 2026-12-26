/**
 * Vector tiles of the map's route lines and stops, cut in the feed worker.
 *
 * Each layer is a geojson-vt index fed one feature at a time from the
 * store, so no whole-feed GeoJSON is ever held. Tiles go out as MVT bytes;
 * the main thread hands them to MapLibre through a custom protocol.
 */

import { GeoJSONVT, type GeoJSONVTTile } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import type { FeedStore } from 'gtfs-zone-web-common/gtfs/store/feed-store';
import { routeSortKey } from 'gtfs-zone-web-common/gtfs/route-sort';
import {
  routeColor,
  routeTextColor,
  casingColor,
} from 'gtfs-zone-web-common/gtfs/route-colors';
import {
  stopLine,
  stopMarkers,
  stopNames,
  stopTileProperties,
  type StopFeatureProperties,
  type StopLine,
} from 'gtfs-zone-web-common/gtfs/stop-markers';
import { routesAtStops } from 'gtfs-zone-web-common/gtfs/store/feed-queries';
import { CONFIG } from '../config';
import type { Pathways, Stops } from '../types/gtfs-entities';
import {
  buildStopCoordResolver,
  hasValidCoords,
} from 'gtfs-zone-web-common/gtfs/stop-coords';
import { routeLines } from './route-lines';

export type MapTileLayer = 'routes' | 'stops';

export interface MapRoutesBuilt {
  /** [west, south, east, north] of each drawn route's lines. */
  bounds: Record<string, [number, number, number, number]>;
  lines: number;
}

const EXTENT = 4096;

const NO_FEATURE = { type: 'Feature', geometry: null, properties: null };

/**
 * An array-like that makes feature `i` only when geojson-vt asks for it, so
 * the whole collection never exists at once.
 */
function lazyFeatures(
  length: number,
  make: (i: number) => GeoJSON.Feature | null
): GeoJSON.Feature[] {
  return new Proxy([] as GeoJSON.Feature[], {
    get(target, prop, receiver) {
      if (prop === 'length') {
        return length;
      }
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        // geojson-vt skips a feature without a geometry, but throws on null.
        return make(Number(prop)) ?? NO_FEATURE;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

/** What a stop is indexed with: its marker, and the station it is part of. */
type IndexedStop = StopFeatureProperties & { station_id: string };

/** Every route as a line for the stop markers, coloured as the map draws it. */
function stopLines(store: FeedStore): Map<string, StopLine> {
  const lines = new Map<string, StopLine>();
  store.scan(
    'routes',
    [
      'route_id',
      'route_short_name',
      'route_long_name',
      'route_color',
      'route_text_color',
      'route_type',
      'route_sort_order',
    ],
    ([id, short_name, long_name, color, textColor, type, sort_order]) => {
      const drawn = routeColor(id, color);
      lines.set(
        id,
        stopLine({
          id,
          short_name,
          long_name,
          color: drawn,
          text_color: routeTextColor(drawn, textColor),
          type: parseInt(type, 10),
          sort_order,
        })
      );
    }
  );
  return lines;
}

function locationType(stop: Stops): number {
  return parseInt(String(stop.location_type ?? '0'), 10) || 0;
}

/** The tile with only the properties zoom `z` draws. */
function stopTile(tile: GeoJSONVTTile, z: number): GeoJSONVTTile {
  return {
    ...tile,
    features: tile.features.map((feature) => {
      const stop = feature.tags as unknown as IndexedStop;
      return {
        ...feature,
        tags: {
          ...stopTileProperties(stop, z, CONFIG.MAP_STOPS_MAXZOOM),
          station_id: stop.station_id,
        },
      };
    }),
  } as unknown as GeoJSONVTTile;
}

export class MapTiles {
  private indexes: Partial<Record<MapTileLayer, GeoJSONVT>> = {};

  /** Index every route as one MultiLineString of its simplified lines. */
  buildRoutes(store: FeedStore): MapRoutesBuilt {
    const t0 = performance.now();
    // Free the old index first so a re-index never holds two.
    delete this.indexes.routes;
    const routes = new Map<string, { color: string; type: string }>();
    if (store.hasTable('routes')) {
      store.scan(
        'routes',
        ['route_id', 'route_color', 'route_type'],
        ([id, color, type]) => {
          routes.set(id, { color, type });
        }
      );
    }
    const geometries = routeLines(store).filter((g) => routes.has(g.routeId));
    const bounds: MapRoutesBuilt['bounds'] = {};
    let lines = 0;
    for (const g of geometries) {
      bounds[g.routeId] = g.bbox;
      lines += g.lineStarts.length;
    }
    const features = lazyFeatures(geometries.length, (i) => {
      const g = geometries[i];
      const route = routes.get(g.routeId)!;
      const total = g.coords.length / 2;
      const coordinates: [number, number][][] = [];
      for (let l = 0; l < g.lineStarts.length; l++) {
        const from = g.lineStarts[l];
        const to = l + 1 < g.lineStarts.length ? g.lineStarts[l + 1] : total;
        const line: [number, number][] = [];
        for (let p = from; p < to; p++) {
          line.push([g.coords[p * 2], g.coords[p * 2 + 1]]);
        }
        coordinates.push(line);
      }
      const color = routeColor(g.routeId, route.color);
      return {
        type: 'Feature',
        geometry: { type: 'MultiLineString', coordinates },
        properties: {
          route_id: g.routeId,
          color,
          colorDark: casingColor(color),
          // line-sort-key: mode rank blended with the route's line count.
          sortKey: routeSortKey(route.type, g.lineStarts.length),
        },
      };
    });
    this.indexes.routes = new GeoJSONVT(
      { type: 'FeatureCollection', features },
      {
        maxZoom: CONFIG.MAP_ROUTES_MAXZOOM,
        tolerance: CONFIG.MAP_TILE_TOLERANCE,
        buffer: CONFIG.MAP_TILE_BUFFER,
        extent: EXTENT,
      }
    );
    console.log(
      `[MapTiles] routes: ${geometries.length} routes, ${lines} lines indexed in ${Math.round(performance.now() - t0)}ms`
    );
    return { bounds, lines };
  }

  /**
   * Index every stop that has a drawable position: its own coords, or one
   * resolved from its station and pathways (see buildStopCoordResolver).
   * Each carries its marker, which shows the lines that stop there.
   */
  buildStops(store: FeedStore): { stops: number } {
    const t0 = performance.now();
    delete this.indexes.stops;
    const rows = (table: string) =>
      store.hasTable(table) ? store.rows(table).map((r) => r.row) : [];
    const stops = rows('stops') as unknown as Stops[];
    const pathways = rows('pathways') as unknown as Pathways[];
    const byId = new Map<string, Stops>();
    for (const s of stops) {
      byId.set(String(s.stop_id), s);
    }
    const resolve = buildStopCoordResolver(stops, pathways);

    // The station a stop belongs to: itself for a station, else the nearest
    // location_type=1 ancestor, else ''.
    const stationOf = (stop: Stops): string => {
      if (locationType(stop) === 1) {
        return String(stop.stop_id);
      }
      let current = stop;
      for (let i = 0; i < 5; i++) {
        const parent = current.parent_station
          ? byId.get(String(current.parent_station))
          : undefined;
        if (!parent) {
          return '';
        }
        if (locationType(parent) === 1) {
          return String(parent.stop_id);
        }
        current = parent;
      }
      return '';
    };

    const columns = {
      ids: stops.map((s) => String(s.stop_id)),
      types: stops.map(locationType),
      parents: stops.map((s) => String(s.parent_station ?? '')),
    };
    const served = routesAtStops(store);
    const markers = stopMarkers(columns, stopLines(store), (id) =>
      served.get(id)
    );
    const names = stopNames(
      columns,
      stops.map((s) => s.stop_name)
    );

    let skipped = 0;
    let drawn = 0;
    const features = lazyFeatures(stops.length, (i) => {
      const stop = stops[i];
      const coord = resolve(String(stop.stop_id));
      if (!coord) {
        const type = locationType(stop);
        if (!hasValidCoords(stop) && type !== 3 && type !== 4) {
          skipped++;
        }
        return null;
      }
      drawn++;
      const properties: IndexedStop = {
        ...markers[i],
        stop_id: columns.ids[i],
        name: names[i],
        unlocated: hasValidCoords(stop) ? undefined : true,
        station_id: stationOf(stop),
      };
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: coord },
        properties,
      };
    });
    this.indexes.stops = new GeoJSONVT(
      { type: 'FeatureCollection', features },
      {
        maxZoom: CONFIG.MAP_STOPS_MAXZOOM,
        buffer: CONFIG.MAP_TILE_BUFFER,
        extent: EXTENT,
      }
    );
    if (skipped > 0) {
      console.warn(
        `[MapTiles] ${skipped} stops have no resolvable coords and are not drawn`
      );
    }
    console.log(
      `[MapTiles] stops: ${drawn} indexed in ${Math.round(performance.now() - t0)}ms`
    );
    return { stops: drawn };
  }

  /** One tile as MVT bytes (layer named after `layer`), or null when empty. */
  tile(
    layer: MapTileLayer,
    z: number,
    x: number,
    y: number
  ): Uint8Array | null {
    const index = this.indexes[layer];
    const tile = index?.getTile(z, x, y);
    if (!tile || tile.features.length === 0) {
      return null;
    }
    const drawn = layer === 'stops' ? stopTile(tile, z) : tile;
    return fromGeojsonVt({ [layer]: drawn }, { version: 2, extent: EXTENT });
  }

  clear(): void {
    this.indexes = {};
  }
}
