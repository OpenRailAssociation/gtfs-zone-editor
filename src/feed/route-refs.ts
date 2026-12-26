/**
 * Which stops, zones and location groups each route's trips reference, and
 * the reverse (routes at a stop), held on the main thread for synchronous
 * readers such as the map's spotlight.
 *
 * Built in the worker once per feed and again after an edit to trips,
 * stop_times or routes that can change it (`changesRouteRefs`). Until a build lands, readers see the previous build
 * (or nothing on a fresh feed); `onChange` fires when one lands.
 */

import type { EditorFeed, FeedEditEvent } from './editor-feed';
import type { RouteRefs } from './feed-worker-api';

const EMPTY: RouteRefs = { stops: [], zones: [], groups: [] };
const SOURCE_TABLES = ['trips', 'stop_times', 'routes'];
/** The columns the build reads: an update of others leaves it as it was. */
const SOURCE_COLUMNS: Record<string, string[]> = {
  trips: ['trip_id', 'route_id'],
  stop_times: ['trip_id', 'stop_id', 'location_id', 'location_group_id'],
};

/**
 * Whether an edit or history move can change the index. One without a patch
 * (a jump) counts by its tables alone.
 */
export function changesRouteRefs(
  e: Pick<FeedEditEvent, 'tables' | 'patch'>
): boolean {
  if (!e.tables.some((t) => SOURCE_TABLES.includes(t))) {
    return false;
  }
  if (!e.patch || e.patch.op === 'file') {
    return true;
  }
  const ops = e.patch.op === 'batch' ? e.patch.ops : [e.patch];
  return ops.some((op) => {
    const { table } = op.source;
    if (op.op !== 'update' || !('changes' in op.forward)) {
      return SOURCE_TABLES.includes(table);
    }
    const { changes } = op.forward;
    return (
      SOURCE_COLUMNS[table]?.some((col) => col in changes) ??
      SOURCE_TABLES.includes(table)
    );
  });
}

export class RouteRefsIndex {
  private byRoute: Record<string, RouteRefs> = {};
  private byStop = new Map<string, string[]>();
  private seq = 0;
  private listeners = new Set<() => void>();
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly feed: EditorFeed) {
    feed.onFeedReplaced(() => this.rebuild());
    feed.onEdit((e) => {
      if (changesRouteRefs(e)) {
        this.rebuild();
      }
    });
  }

  /** What a route's trips reference; empty for an unknown route. */
  route(route_id: string): RouteRefs {
    return this.byRoute[route_id] ?? EMPTY;
  }

  /** Routes with a trip stopping at `stop_id`. */
  routesAtStop(stop_id: string): string[] {
    return this.byStop.get(stop_id) ?? [];
  }

  /** Resolves once the latest requested build has landed. */
  whenReady(): Promise<void> {
    return this.pending;
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  private rebuild(): void {
    const seq = ++this.seq;
    if (!this.feed.isOpen) {
      this.install({});
      return;
    }
    const t0 = performance.now();
    this.pending = this.feed
      .routeRefs()
      .then((refs) => {
        if (seq !== this.seq) {
          return;
        }
        this.install(refs);
        console.log(
          `[RouteRefs] ${Object.keys(refs).length} routes indexed in ${Math.round(performance.now() - t0)}ms`
        );
      })
      .catch((e: unknown) => {
        console.error('[RouteRefs] build failed:', e);
      });
  }

  private install(refs: Record<string, RouteRefs>): void {
    this.byRoute = refs;
    const byStop = new Map<string, string[]>();
    for (const [route, r] of Object.entries(refs)) {
      for (const stop of r.stops) {
        const list = byStop.get(stop);
        if (list) {
          list.push(route);
        } else {
          byStop.set(stop, [route]);
        }
      }
    }
    this.byStop = byStop;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error('[RouteRefs] listener threw:', err);
      }
    }
  }
}
