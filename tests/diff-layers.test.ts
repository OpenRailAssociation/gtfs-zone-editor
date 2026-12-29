/**
 * The marks of diff mode are drawn up to the deepest zoom of the map, whatever is
 * open: the `maxzoom` of a layer is exclusive in MapLibre.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#diff-core
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { MAP_MAX_ZOOM } from 'gtfs-zone-web-common/map/basemap-styles';
import {
  PATHWAYS_ICONS_LAYER,
  STATION_STACKS_LAYER,
} from 'gtfs-zone-web-common/map/station-internals';
import type { EditorFeed } from '../src/feed/editor-feed';
import type { DiffController } from '../src/modules/diff-controller';
import { DiffLayers } from '../src/modules/diff-layers';
import type { PageStateManager } from '../src/modules/page-state-manager';
import type { PageState } from '../src/types/page-state';
import { emptyDiffCollection } from '../src/utils/diff-map-style';

vi.mock('gtfs-zone-web-common/map/basemap-control', () => ({
  mapGround: () => 'light',
}));
vi.mock('../src/utils/diff-colors', () => ({
  diffColors: () => ({
    added: '#008000',
    changed: '#a06000',
    removed: '#c00000',
  }),
}));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Drawn = Partial<LayerSpecification> & { id: string };

function fakeMap() {
  const layers = new Map<string, Drawn>(
    [PATHWAYS_ICONS_LAYER, STATION_STACKS_LAYER].map((id) => [id, { id }])
  );
  const sources = new Map<string, { setData: () => void }>();
  const map = {
    on: () => {},
    getSource: (id: string) => sources.get(id),
    addSource: (id: string) => sources.set(id, { setData: () => {} }),
    getLayer: (id: string) => layers.get(id),
    addLayer: (layer: Drawn) => layers.set(layer.id, layer),
    getLayoutProperty: () => 'as the station',
    setPaintProperty: () => {},
    setLayerZoomRange: (id: string, minzoom: number, maxzoom: number) =>
      Object.assign(layers.get(id)!, { minzoom, maxzoom }),
  };
  return { map: map as unknown as MapLibreMap, layers };
}

it.each<PageState>([{ type: 'home' }, { type: 'stop', stop_id: 'S' }])(
  'draws every layer at the deepest zoom, with $type open',
  async (page) => {
    const { map, layers } = fakeMap();
    const none = emptyDiffCollection();
    const geometry = {
      stops: none,
      shapes: none,
      stopLists: none,
      pathways: none,
      spots: none,
      stacks: none,
      zones: none,
    };
    const diffLayers = new DiffLayers(
      map,
      { diffGeometry: async () => geometry } as unknown as EditorFeed,
      {
        addNavigationHandler: () => {},
        getPageState: () => page,
      } as unknown as PageStateManager
    );
    diffLayers.attach({
      labels: false,
      view: { status: 'on' },
      onChange: () => {},
      onLabelsChange: () => {},
    } as unknown as DiffController);
    await vi.waitFor(() => expect(layers.has('diff-stacks-sign')).toBe(true));

    const gone = [...layers.values()].filter(
      ({ maxzoom }) => maxzoom !== undefined && maxzoom <= MAP_MAX_ZOOM
    );
    expect(gone.map(({ id }) => id)).toEqual([]);
    expect(layers.get('diff-spots')?.maxzoom).toBeGreaterThan(MAP_MAX_ZOOM);
  }
);
