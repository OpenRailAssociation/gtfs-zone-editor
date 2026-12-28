/**
 * The map draws the open feed on the loaded style, whichever comes last, and
 * again on every new style.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#map-style
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Evented, type Map as MapLibreMap } from 'maplibre-gl';
import { MapController } from '../src/modules/map-controller';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const noop = () => {};
  const map = new (class extends Evented {})();
  const feed = { isOpen: true, feedGeneration: 1, byKey: () => null };
  /** The feed generation of each draw that reached the stops. */
  const drawn: number[] = [];
  const indexing: (() => void)[] = [];
  const controller = new MapController();
  Object.assign(controller, {
    map,
    feed,
    layerManager: new Proxy(
      { addStopsLayer: () => drawn.push(feed.feedGeneration) },
      { get: (target, key) => Reflect.get(target, key) ?? noop }
    ),
    routeRenderer: new Proxy(
      { renderRoutes: () => new Promise<void>((go) => indexing.push(go)) },
      { get: (target, key) => Reflect.get(target, key) ?? noop }
    ),
    fitMapToData: noop,
  });
  controller['followStyle'](map as unknown as MapLibreMap);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    controller,
    feed,
    drawn,
    fire: async (type: 'styledataloading' | 'style.load') => {
      map.fire(type);
      await settle();
    },
    /** The feed worker answers every route index asked for so far. */
    indexed: async () => {
      indexing.splice(0).forEach((go) => go());
      await settle();
    },
  };
}

it('draws a feed that is loaded before the style once it is in', async () => {
  const { controller, drawn, fire, indexed } = setup();
  const update = controller.updateMap();
  await indexed();
  expect(drawn).toEqual([]);
  await fire('style.load');
  await indexed();
  await update;
  expect(drawn).toEqual([1]);
});

it('draws only the last of two feeds loaded before the style', async () => {
  const { controller, feed, drawn, fire, indexed } = setup();
  const first = controller.updateMap();
  feed.feedGeneration = 2;
  const second = controller.updateMap();
  await fire('style.load');
  await indexed();
  await Promise.all([first, second]);
  expect(drawn).toEqual([2]);
});

it('starts over when the style changes under a draw', async () => {
  const { controller, drawn, fire, indexed } = setup();
  await fire('style.load');
  await indexed();
  expect(drawn).toEqual([1]);

  const update = controller.redrawMap();
  await fire('styledataloading');
  await indexed();
  expect(drawn).toEqual([1]);
  await fire('style.load');
  await indexed();
  await update;
  expect(drawn).toEqual([1, 1]);
});

it('draws the open feed again on every new style', async () => {
  const { drawn, fire, indexed } = setup();
  for (const count of [1, 2, 3]) {
    await fire('style.load');
    await indexed();
    expect(drawn).toHaveLength(count);
  }
});
