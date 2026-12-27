/**
 * Holds: the Timetables list groups routes under their agency in the feed's
 * own order (`route_sort_order`, then mode, trip count and name), names no
 * agency when there is only one group, and a search for an agency keeps its
 * routes, as a search for a route keeps its agency's heading. Documented in
 * `src/modules/timetable-browser-modal.ts` and `src/utils/route-order.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import { browserItems } from '../src/modules/timetable-browser-modal';
import { sortRoutes } from '../src/utils/route-order';

const route = (
  route_id: string,
  agency_id = '',
  rest: Record<string, string> = {}
) => ({ route_id, agency_id, route_type: '3', ...rest });
const ids = (items: ReturnType<typeof browserItems>) =>
  items.map((item) =>
    item.kind === 'agency'
      ? `[${item.agency?.agency_id ?? 'none'}]`
      : item.route.route_id
  );

describe('sortRoutes', () => {
  it('puts route_sort_order first and routes without one last', () => {
    const routes = [
      route('no-order', '', { route_type: '1' }),
      route('second', '', { route_sort_order: '20' }),
      route('first', '', { route_sort_order: '3' }),
      route('blank', '', { route_sort_order: ' ' }),
    ];
    expect(sortRoutes(routes, () => 0).map((r) => r.route_id)).toEqual([
      'first',
      'second',
      'no-order',
      'blank',
    ]);
  });

  it('falls back to mode, then trips, then name as numbers', () => {
    const trips: Record<string, number> = { busy: 900 };
    const routes = [
      route('10'),
      route('9'),
      route('busy'),
      route('metro', '', { route_type: '1' }),
    ];
    expect(
      sortRoutes(routes, (id) => trips[id] ?? 0).map((r) => r.route_id)
    ).toEqual(['metro', 'busy', '9', '10']);
  });
});

describe('browserItems', () => {
  const agencies = [
    { agency_id: 'a', agency_name: 'Alpha Transit' },
    { agency_id: 'b', agency_name: 'Beta Bus' },
    { agency_id: 'c', agency_name: 'No Routes' },
  ];

  it('gives a single agency no heading, and a route without agency_id to it', () => {
    expect(
      ids(browserItems([agencies[0]], [route('1', 'a'), route('2')], () => 0))
    ).toEqual(['1', '2']);
  });

  it('heads each agency that has routes, the largest first, strays last', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const routes = [
      route('1', 'a'),
      route('2', 'b'),
      route('3', 'b'),
      route('4', 'gone'),
    ];
    expect(ids(browserItems(agencies, routes, () => 0))).toEqual([
      '[b]',
      '2',
      '3',
      '[a]',
      '1',
      '[none]',
      '4',
    ]);
  });

  it('searches both ways between an agency and its routes', () => {
    const items = browserItems(
      agencies,
      [route('1', 'a'), route('x9', 'b'), route('y', 'b')],
      () => 0
    );
    const find = (needle: string) =>
      ids(items.filter((item) => item.searchText.includes(needle)));
    expect(find('beta')).toEqual(['[b]', 'x9', 'y']);
    expect(find('x9')).toEqual(['[b]', 'x9']);
  });
});
