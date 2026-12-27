/**
 * The diff on the map (ADR 0001): while diff mode is on, a veil dims the
 * basemap and the normal feed layers, and the stops, shapes, stop lists,
 * pathways, station badges and zones that differ from the reference are drawn
 * above it in their state's colour, with a sign that says the state without it.
 * The old point or line of a changed element sits under the new one, dashed; a
 * formatting-only change is thin and hollow. With labels on, each live or
 * removed element carries a pill with its name. The colours follow the ground
 * of the basemap and stand out from it, whatever the theme of the page is.
 */

import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  LineLayerSpecification,
  Map as MapLibreMap,
} from 'maplibre-gl';
import { STACK_IMAGE_PREFIX } from 'gtfs-zone-web-common/map/icons';
import {
  PATHWAYS_ICONS_LAYER,
  STATION_STACKS_LAYER,
  spotFrameImage,
  spotIconLayout,
} from 'gtfs-zone-web-common/map/station-internals';
import { STATION_INTERNALS_ZOOM_MIN } from 'gtfs-zone-web-common/map/layer-specs';
import { clearThemeColorCache } from 'gtfs-zone-web-common/util/theme-color';
import { mapGround } from 'gtfs-zone-web-common/map/basemap-control';
import {
  CASING_PX,
  GROUNDS,
  HIT_PX,
  OVERLAY,
} from 'gtfs-zone-web-common/marks/tokens';
import { MAP_MAX_ZOOM } from 'gtfs-zone-web-common/map/basemap-styles';
import type { DiffGeometry, DiffFeatureProps } from '../feed/diff-geometry';
import type { EditorFeed } from '../feed/editor-feed';
import {
  CURRENT_GEOMETRY_FILTER,
  DIFF_CASING_WIDTH,
  DIFF_LINES_CLICK_LAYER,
  DIFF_LINE_SIGN_PX,
  DIFF_LINE_WIDTH,
  DIFF_MARK_HIT,
  DIFF_MARK_SIZE,
  DIFF_OLD_MARK_SIZE,
  DIFF_PATHWAYS_CLICK_LAYER,
  DIFF_PATHWAY_ICONS_LAYER,
  DIFF_SPOTS_LAYER,
  DIFF_SPOT_FRAME,
  DIFF_SPOT_SIGN_SIZE,
  DIFF_STACKS_LAYER,
  DIFF_STOPS_CLICK_LAYER,
  DIFF_STACK_SIGN_OFFSET,
  DIFF_STOP_LABEL_OFFSET,
  DIFF_STOP_SIGN_OFFSET,
  DIFF_STOP_SIGN_PX,
  DIFF_ZONES_LAYER,
  LABEL_FILTER,
  LABEL_IMAGE_EXPRESSION,
  LABEL_SORT_KEY,
  LINE_CLICK_FILTER,
  LINE_SIGN_FILTER,
  MOVE_FILTER,
  OLD_GEOMETRY_FILTER,
  PATHWAY_CLICK_FILTER,
  PATHWAY_MARK_FILTER,
  ZONE_FILL_FILTER,
  diffCasingExpression,
  diffClickTarget,
  diffColorExpression,
  diffFocus,
  diffLabelImages,
  DIFF_PATHWAY_SIGN_OFFSET,
  diffLines,
  diffMarkImage,
  diffOldMarkImage,
  diffOpacityExpression,
  diffSignImage,
  diffSpots,
  emptyDiffCollection,
  offsetIn,
  signSize,
} from '../utils/diff-map-style';
import { diffColors } from '../utils/diff-colors';
import { diffLabelImage } from '../utils/diff-label-image';
import type { DiffController, DiffView } from './diff-controller';
import { openTimetable } from './navigation-actions';
import { guardDiffRead } from './page-diff';
import type { PageStateManager } from './page-state-manager';

const STOPS_SOURCE = 'diff-stops';
const LINES_SOURCE = 'diff-lines';
const STACKS_SOURCE = 'diff-stacks';
const SPOTS_SOURCE = 'diff-spots';
const SOURCES = [STOPS_SOURCE, LINES_SOURCE, SPOTS_SOURCE, STACKS_SOURCE];

const VEIL_LAYER = 'diff-veil';
const LINES_OLD_CASING_LAYER = 'diff-lines-old-casing';
const LINES_OLD_LAYER = 'diff-lines-old';
const LINES_CASING_LAYER = 'diff-lines-casing';
const LINES_LAYER = 'diff-lines';
const LINES_SIGN_LAYER = 'diff-lines-sign';
const PATHWAYS_SIGN_LAYER = 'diff-pathways-sign';
const MOVE_CASING_LAYER = 'diff-stops-move-casing';
const MOVE_LAYER = 'diff-stops-move';
const STOPS_OLD_LAYER = 'diff-stops-old';
const STOPS_LAYER = 'diff-stops';
const STOPS_SIGN_LAYER = 'diff-stops-sign';
const SPOTS_FRAME_LAYER = 'diff-spots-frame';
const SPOTS_SIGN_LAYER = 'diff-spots-sign';
const SPOTS_LABEL_LAYER = 'diff-spots-label';
const STACKS_SIGN_LAYER = 'diff-stacks-sign';
const LINES_LABEL_LAYER = 'diff-lines-label';
const STOPS_LABEL_LAYER = 'diff-stops-label';
const LABEL_LAYERS = [LINES_LABEL_LAYER, STOPS_LABEL_LAYER, SPOTS_LABEL_LAYER];

/** Bottom to top; every one sits above all the normal layers. */
const LAYER_ORDER = [
  VEIL_LAYER,
  DIFF_ZONES_LAYER,
  LINES_OLD_CASING_LAYER,
  LINES_OLD_LAYER,
  LINES_CASING_LAYER,
  LINES_LAYER,
  DIFF_PATHWAY_ICONS_LAYER,
  LINES_SIGN_LAYER,
  PATHWAYS_SIGN_LAYER,
  LINES_LABEL_LAYER,
  DIFF_LINES_CLICK_LAYER,
  DIFF_PATHWAYS_CLICK_LAYER,
  MOVE_CASING_LAYER,
  MOVE_LAYER,
  STOPS_OLD_LAYER,
  STOPS_LAYER,
  STOPS_LABEL_LAYER,
  STOPS_SIGN_LAYER,
  DIFF_STOPS_CLICK_LAYER,
  SPOTS_FRAME_LAYER,
  DIFF_SPOTS_LAYER,
  SPOTS_LABEL_LAYER,
  SPOTS_SIGN_LAYER,
  DIFF_STACKS_LAYER,
  STACKS_SIGN_LAYER,
];

type OpacityProperty = 'fill-opacity' | 'line-opacity' | 'icon-opacity';

/** What fades with the open object, and its opacity at full strength. */
const OPACITIES: [layer: string, property: OpacityProperty, full: number][] = [
  [DIFF_ZONES_LAYER, 'fill-opacity', 0.2],
  [LINES_OLD_CASING_LAYER, 'line-opacity', 1],
  [LINES_OLD_LAYER, 'line-opacity', 1],
  [LINES_CASING_LAYER, 'line-opacity', 1],
  [LINES_LAYER, 'line-opacity', 1],
  [DIFF_PATHWAY_ICONS_LAYER, 'icon-opacity', 1],
  [LINES_LABEL_LAYER, 'icon-opacity', 1],
  [LINES_SIGN_LAYER, 'icon-opacity', 1],
  [PATHWAYS_SIGN_LAYER, 'icon-opacity', 1],
  [MOVE_CASING_LAYER, 'line-opacity', 1],
  [MOVE_LAYER, 'line-opacity', 1],
  [STOPS_OLD_LAYER, 'icon-opacity', 1],
  [STOPS_LAYER, 'icon-opacity', 1],
  [STOPS_LABEL_LAYER, 'icon-opacity', 1],
  [STOPS_SIGN_LAYER, 'icon-opacity', 1],
  [SPOTS_FRAME_LAYER, 'icon-opacity', 1],
  [DIFF_SPOTS_LAYER, 'icon-opacity', 1],
  [SPOTS_LABEL_LAYER, 'icon-opacity', 1],
  [SPOTS_SIGN_LAYER, 'icon-opacity', 1],
  [DIFF_STACKS_LAYER, 'icon-opacity', 1],
  [STACKS_SIGN_LAYER, 'icon-opacity', 1],
];

/** A mark that is always drawn, over whatever is there. */
const ALWAYS = {
  'icon-allow-overlap': true,
  'icon-ignore-placement': true,
  'icon-padding': 0,
} as const;

export class DiffLayers {
  private geometry: DiffGeometry | null = null;
  /** Bumped per request and on every status change, so late results drop. */
  private seq = 0;
  private fetching = false;
  private fetchAgain = false;
  private on = false;
  private labels = false;
  /** Label image ids added to the map, to drop on a theme change or exit. */
  private labelImages = new Set<string>();

  constructor(
    private map: MapLibreMap,
    private feed: EditorFeed,
    private pageStateManager: PageStateManager
  ) {
    // Layers added after ours (a focused shape, transfer edges, a basemap
    // swap's re-add) would land above the veil; put ours back on top, and
    // back at all after a style swap dropped them.
    this.map.on('idle', () => this.restack());
    this.pageStateManager.addNavigationHandler(() => this.applyFocus());
  }

  attach(diff: DiffController): void {
    this.labels = diff.labels;
    diff.onChange((view) => this.follow(view));
    diff.onLabelsChange((on) => this.setLabels(on));
    this.follow(diff.view);
  }

  /** Show or hide the labels; the geometry already carries them. */
  private setLabels(on: boolean): void {
    this.labels = on;
    if (!this.map.getLayer(VEIL_LAYER)) {
      return;
    }
    if (on) {
      this.addLabelImages();
    }
    for (const id of LABEL_LAYERS) {
      this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    }
  }

  /**
   * Render every label the geometry needs. Only while labels are on, so a
   * large diff renders none it does not show.
   */
  private addLabelImages(): void {
    if (!this.geometry) {
      return;
    }
    const t0 = performance.now();
    const colors = diffColors();
    const { edge } = GROUNDS[mapGround(this.map)];
    let added = 0;
    for (const [id, { state, text }] of diffLabelImages(this.geometry)) {
      if (this.map.hasImage(id)) {
        continue;
      }
      const fill = colors[state];
      this.map.addImage(id, diffLabelImage(state, text, fill, edge), {
        pixelRatio: 2,
      });
      this.labelImages.add(id);
      added++;
    }
    if (added > 0) {
      console.log(
        `[DiffLayers] rendered ${added} label image(s) in ${Math.round(performance.now() - t0)}ms`
      );
    }
  }

  private removeLabelImages(): void {
    for (const id of this.labelImages) {
      if (this.map.hasImage(id)) {
        this.map.removeImage(id);
      }
    }
    this.labelImages.clear();
  }

  private follow(view: DiffView): void {
    if (view.status !== 'on') {
      if (this.on || this.geometry) {
        console.log(`[DiffLayers] diff ${view.status}, clearing the layers`);
      }
      this.on = false;
      this.seq++;
      this.geometry = null;
      this.remove();
      return;
    }
    this.on = true;
    void this.refresh();
  }

  /** Fetch the geometry, coalescing calls that land while one runs. */
  private async refresh(): Promise<void> {
    if (this.fetching) {
      this.fetchAgain = true;
      return;
    }
    this.fetching = true;
    try {
      do {
        this.fetchAgain = false;
        const seq = ++this.seq;
        let geometry: DiffGeometry | null;
        try {
          geometry = await guardDiffRead(this.feed.diffGeometry());
        } catch (err) {
          console.error('[DiffLayers] diff geometry failed', err);
          continue;
        }
        if (geometry === null || seq !== this.seq || !this.on) {
          continue;
        }
        this.geometry = geometry;
        this.draw();
      } while (this.fetchAgain && this.on);
    } finally {
      this.fetching = false;
    }
  }

  private draw(): void {
    // The icons and badges look as the station's own do, and those come back
    // some time after a basemap swap; the next idle draws again.
    if (
      !this.geometry ||
      !this.map.isStyleLoaded() ||
      !this.map.getLayer(STATION_STACKS_LAYER)
    ) {
      return;
    }
    if (!this.map.getLayer(VEIL_LAYER)) {
      // Images can outlive a basemap swap, in the colours of the old theme.
      this.removeLabelImages();
    }
    this.ensureLayers();
    const stops = this.map.getSource<GeoJSONSource>(STOPS_SOURCE);
    const lines = this.map.getSource<GeoJSONSource>(LINES_SOURCE);
    if (this.labels) {
      this.addLabelImages();
    }
    this.applyFocus();
    stops?.setData(this.geometry.stops);
    lines?.setData(diffLines(this.geometry));
    this.map
      .getSource<GeoJSONSource>(SPOTS_SOURCE)
      ?.setData(diffSpots(this.geometry));
    this.map
      .getSource<GeoJSONSource>(STACKS_SOURCE)
      ?.setData(this.geometry.stacks);
    console.log(
      `[DiffLayers] drew ${this.geometry.stops.features.length} stop and ${
        diffLines(this.geometry).features.length
      } line features`
    );
  }

  /** The marks of the open object at full strength, the others faded. */
  private applyFocus(): void {
    if (!this.map.getLayer(VEIL_LAYER)) {
      return;
    }
    const focus = diffFocus(this.pageStateManager.getPageState());
    for (const [layer, property, full] of OPACITIES) {
      this.map.setPaintProperty(
        layer,
        property,
        diffOpacityExpression(full, focus)
      );
    }
    // As the station's own badges, which an open station shows at any zoom.
    const inStation = focus?.table === 'stops' || focus?.table === 'pathways';
    for (const layer of [
      SPOTS_FRAME_LAYER,
      DIFF_SPOTS_LAYER,
      SPOTS_LABEL_LAYER,
      SPOTS_SIGN_LAYER,
      DIFF_STACKS_LAYER,
      STACKS_SIGN_LAYER,
    ]) {
      this.map.setLayerZoomRange(
        layer,
        inStation ? 0 : STATION_INTERNALS_ZOOM_MIN,
        MAP_MAX_ZOOM
      );
    }
  }

  private ensureLayers(): void {
    const map = this.map;
    for (const id of SOURCES) {
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'geojson', data: emptyDiffCollection() });
      }
    }
    if (map.getLayer(VEIL_LAYER)) {
      return;
    }
    const ground = mapGround(map);
    const colors = diffColors();
    const color = diffColorExpression(colors);
    const casing = diffCasingExpression(colors, ground);
    const sign = diffSignImage(ground);
    const isPoint: ExpressionSpecification = ['==', ['geometry-type'], 'Point'];
    const line = (
      id: string,
      source: string,
      filter: ExpressionSpecification,
      paint: NonNullable<LineLayerSpecification['paint']>
    ) =>
      map.addLayer({
        id,
        type: 'line',
        source,
        filter,
        layout: {
          'line-cap': 'line-dasharray' in paint ? 'butt' : 'round',
          'line-join': 'round',
        },
        paint,
      });

    map.addLayer({
      id: VEIL_LAYER,
      type: 'background',
      paint: {
        'background-color': GROUNDS[ground].halo,
        'background-opacity': OVERLAY.veil,
      },
    });
    map.addLayer({
      id: DIFF_ZONES_LAYER,
      type: 'fill',
      source: LINES_SOURCE,
      filter: ZONE_FILL_FILTER,
      paint: { 'fill-color': color },
    });
    line(LINES_OLD_CASING_LAYER, LINES_SOURCE, OLD_GEOMETRY_FILTER, {
      'line-color': casing,
      'line-width': OVERLAY.oldLine + CASING_PX,
    });
    line(LINES_OLD_LAYER, LINES_SOURCE, OLD_GEOMETRY_FILTER, {
      'line-color': color,
      'line-width': OVERLAY.oldLine,
      'line-dasharray': [OVERLAY.dash, OVERLAY.dash],
    });
    line(LINES_CASING_LAYER, LINES_SOURCE, CURRENT_GEOMETRY_FILTER, {
      'line-color': casing,
      'line-width': DIFF_CASING_WIDTH,
    });
    line(LINES_LAYER, LINES_SOURCE, CURRENT_GEOMETRY_FILTER, {
      'line-color': color,
      'line-width': DIFF_LINE_WIDTH,
    });
    map.addLayer({
      id: DIFF_PATHWAY_ICONS_LAYER,
      type: 'symbol',
      source: LINES_SOURCE,
      minzoom: STATION_INTERNALS_ZOOM_MIN,
      filter: PATHWAY_MARK_FILTER,
      layout: {
        'symbol-placement': 'line-center',
        'icon-image': map.getLayoutProperty(PATHWAYS_ICONS_LAYER, 'icon-image'),
        'icon-size': map.getLayoutProperty(PATHWAYS_ICONS_LAYER, 'icon-size'),
        'icon-rotation-alignment': 'viewport',
        ...ALWAYS,
      },
    });
    map.addLayer({
      id: LINES_SIGN_LAYER,
      type: 'symbol',
      source: LINES_SOURCE,
      filter: LINE_SIGN_FILTER,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 160,
        'icon-image': sign,
        'icon-size': signSize(DIFF_LINE_SIGN_PX),
        'icon-rotation-alignment': 'viewport',
        'icon-padding': 0,
      },
    });
    map.addLayer({
      id: PATHWAYS_SIGN_LAYER,
      type: 'symbol',
      source: LINES_SOURCE,
      minzoom: STATION_INTERNALS_ZOOM_MIN,
      filter: PATHWAY_MARK_FILTER,
      layout: {
        'symbol-placement': 'line-center',
        'icon-image': sign,
        'icon-size': signSize(DIFF_LINE_SIGN_PX),
        'icon-offset': DIFF_PATHWAY_SIGN_OFFSET,
        'icon-rotation-alignment': 'viewport',
        ...ALWAYS,
      },
    });
    // Placed before the signs below it, one of which it has itself.
    const visibility = this.labels ? 'visible' : 'none';
    map.addLayer({
      id: LINES_LABEL_LAYER,
      type: 'symbol',
      source: LINES_SOURCE,
      filter: LABEL_FILTER,
      layout: {
        visibility,
        'symbol-placement': 'line',
        'symbol-spacing': 400,
        'symbol-sort-key': LABEL_SORT_KEY,
        'icon-image': LABEL_IMAGE_EXPRESSION,
        'icon-rotation-alignment': 'viewport',
        'icon-allow-overlap': false,
        'icon-padding': 4,
      },
    });
    for (const [id, filter] of [
      [DIFF_LINES_CLICK_LAYER, LINE_CLICK_FILTER],
      [DIFF_PATHWAYS_CLICK_LAYER, PATHWAY_CLICK_FILTER],
    ] as const) {
      map.addLayer({
        id,
        type: 'line',
        source: LINES_SOURCE,
        filter,
        paint: { 'line-width': HIT_PX, 'line-opacity': 0 },
      });
    }
    line(MOVE_CASING_LAYER, STOPS_SOURCE, MOVE_FILTER, {
      'line-color': casing,
      'line-width': OVERLAY.move + CASING_PX,
    });
    line(MOVE_LAYER, STOPS_SOURCE, MOVE_FILTER, {
      'line-color': color,
      'line-width': OVERLAY.move,
      'line-dasharray': [OVERLAY.dash, OVERLAY.dash],
    });
    map.addLayer({
      id: STOPS_OLD_LAYER,
      type: 'symbol',
      source: STOPS_SOURCE,
      filter: ['all', isPoint, OLD_GEOMETRY_FILTER],
      layout: {
        'icon-image': diffOldMarkImage(colors, ground),
        'icon-size': DIFF_OLD_MARK_SIZE,
        ...ALWAYS,
      },
    });
    const current: FilterSpecification = [
      'all',
      isPoint,
      CURRENT_GEOMETRY_FILTER,
    ];
    map.addLayer({
      id: STOPS_LAYER,
      type: 'symbol',
      source: STOPS_SOURCE,
      filter: current,
      layout: {
        'icon-image': diffMarkImage(colors, ground),
        'icon-size': DIFF_MARK_SIZE,
        ...ALWAYS,
      },
    });
    map.addLayer({
      id: STOPS_LABEL_LAYER,
      type: 'symbol',
      source: STOPS_SOURCE,
      minzoom: 13,
      filter: ['all', isPoint, LABEL_FILTER],
      layout: {
        visibility,
        'symbol-sort-key': LABEL_SORT_KEY,
        'icon-image': LABEL_IMAGE_EXPRESSION,
        'icon-anchor': 'left',
        'icon-offset': DIFF_STOP_LABEL_OFFSET,
        'icon-allow-overlap': false,
        'icon-padding': 4,
      },
    });
    // Where stops crowd, some signs give way until the zoom has room for them.
    map.addLayer({
      id: STOPS_SIGN_LAYER,
      type: 'symbol',
      source: STOPS_SOURCE,
      filter: current,
      layout: {
        'icon-image': sign,
        'icon-size': signSize(DIFF_STOP_SIGN_PX),
        'icon-offset': DIFF_STOP_SIGN_OFFSET,
        'icon-padding': 0,
      },
    });
    map.addLayer({
      id: DIFF_STOPS_CLICK_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      filter: isPoint,
      paint: { 'circle-radius': DIFF_MARK_HIT, 'circle-opacity': 0 },
    });
    map.addLayer({
      id: SPOTS_FRAME_LAYER,
      type: 'symbol',
      source: SPOTS_SOURCE,
      layout: {
        ...spotIconLayout(),
        'icon-image': spotFrameImage(color, DIFF_SPOT_FRAME),
      },
    });
    map.addLayer({
      id: DIFF_SPOTS_LAYER,
      type: 'symbol',
      source: SPOTS_SOURCE,
      layout: {
        ...spotIconLayout(),
        'icon-image': map.getLayoutProperty(PATHWAYS_ICONS_LAYER, 'icon-image'),
      },
    });
    map.addLayer({
      id: SPOTS_LABEL_LAYER,
      type: 'symbol',
      source: SPOTS_SOURCE,
      filter: LABEL_FILTER,
      layout: {
        visibility,
        'symbol-sort-key': LABEL_SORT_KEY,
        'icon-image': LABEL_IMAGE_EXPRESSION,
        'icon-offset': offsetIn('label_offset'),
        'icon-allow-overlap': false,
        'icon-padding': 4,
      },
    });
    map.addLayer({
      id: SPOTS_SIGN_LAYER,
      type: 'symbol',
      source: SPOTS_SOURCE,
      layout: {
        'icon-image': sign,
        'icon-size': DIFF_SPOT_SIGN_SIZE,
        'icon-offset': offsetIn('sign_offset'),
        ...ALWAYS,
      },
    });
    map.addLayer({
      id: DIFF_STACKS_LAYER,
      type: 'symbol',
      source: STACKS_SOURCE,
      layout: {
        'icon-image': [
          'concat',
          STACK_IMAGE_PREFIX,
          color,
          '|',
          ['get', 'count'],
        ],
        'icon-offset': map.getLayoutProperty(
          STATION_STACKS_LAYER,
          'icon-offset'
        ),
        'icon-allow-overlap': true,
        'icon-padding': 0,
      },
    });
    map.addLayer({
      id: STACKS_SIGN_LAYER,
      type: 'symbol',
      source: STACKS_SOURCE,
      layout: {
        'icon-image': sign,
        'icon-size': signSize(DIFF_STOP_SIGN_PX),
        'icon-offset': DIFF_STACK_SIGN_OFFSET,
        ...ALWAYS,
      },
    });
    console.log('[DiffLayers] layers added');
  }

  /** Keep the diff layers above everything else, re-adding them if gone. */
  private restack(): void {
    if (!this.on || !this.geometry) {
      return;
    }
    if (!this.map.getLayer(VEIL_LAYER)) {
      this.draw();
      return;
    }
    const order = this.map.getLayersOrder();
    const top = order.slice(order.length - LAYER_ORDER.length);
    if (top.every((id, i) => id === LAYER_ORDER[i])) {
      return;
    }
    for (const id of LAYER_ORDER) {
      this.map.moveLayer(id);
    }
  }

  private remove(): void {
    for (const id of [...LAYER_ORDER].reverse()) {
      if (this.map.getLayer(id)) {
        this.map.removeLayer(id);
      }
    }
    for (const id of SOURCES) {
      if (this.map.getSource(id)) {
        this.map.removeSource(id);
      }
    }
    this.removeLabelImages();
  }

  /** Draw again in the new theme's colours. */
  refreshColors(): void {
    clearThemeColorCache();
    if (this.map.getLayer(VEIL_LAYER)) {
      this.remove();
      this.draw();
    }
  }

  /** Open what a clicked diff feature names. */
  async open(props: DiffFeatureProps): Promise<void> {
    const target = diffClickTarget(props);
    console.log(
      `[DiffLayers] clicked ${props.state} ${props.table} ${props.key}`
    );
    switch (target.kind) {
      case 'page':
        await this.pageStateManager.setPageState(target.state);
        return;
      case 'trip': {
        const [trip] = await this.feed.byKeys('trips', [target.trip_id]);
        if (!trip?.route_id || !trip.service_id) {
          console.warn(
            `[DiffLayers] trip ${target.trip_id} has no route or service`
          );
          return;
        }
        await openTimetable(
          trip.route_id,
          trip.service_id,
          trip.direction_id,
          target.trip_id
        );
        return;
      }
    }
  }
}
