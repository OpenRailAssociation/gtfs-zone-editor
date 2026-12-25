/**
 * Which stops, zones and location groups each route's trips reference, and
 * the reverse (routes at a stop), held on the main thread for synchronous
 * readers such as the map's spotlight.
 *
 * Built in the worker once per feed and again after any edit to trips,
 * stop_times or routes. Until a build lands, readers see the previous build
 * (or nothing on a fresh feed); `onChange` fires when one lands.
 */

import type { EditorFeed } from './editor-feed';
import type { RouteRefs } from './feed-worker-api';

const EMPTY: RouteRefs = { stops: [], zones: [], groups: [] };
const SOURCE_TABLES = ['trips', 'stop_times', 'routes'];

/** Whether the same routes stop at the same stops in both builds. */
function sameService(
  a: Record<string, RouteRefs>,
  b: Record<string, RouteRefs>
): boolean {
  const routes = Object.keys(a);
  return (
    routes.length === Object.keys(b).length &&
    routes.every((route) => {
      const stops = a[route].stops;
      const others = b[route]?.stops;
      if (stops.length !== others?.length) {
        return false;
      }
      const known = new Set(others);
      return stops.every((stop) => known.has(stop));
    })
  );
}

export class RouteRefsIndex {
  private byRoute: Record<string, RouteRefs> = {};
  private byStop = new Map<string, string[]>();
  private seq = 0;
  private listeners = new Set<() => void>();
  private serviceListeners = new Set<() => void>();
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly feed: EditorFeed) {
    feed.onFeedReplaced(() => this.rebuild(false));
    feed.onEdit((e) => {
      if (e.tables.some((t) => SOURCE_TABLES.includes(t))) {
        this.rebuild(e.kind === 'change');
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

  /**
   * Fires when a change has altered which routes stop where, which most edits
   * to a timetable do not. Not for a new feed or a history move.
   */
  onServiceChange(listener: () => void): void {
    this.serviceListeners.add(listener);
  }

  private rebuild(isChange: boolean): void {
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
        const before = this.byRoute;
        this.install(refs);
        if (isChange && !sameService(before, refs)) {
          this.notify(this.serviceListeners);
        }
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
    this.notify(this.listeners);
  }

  private notify(listeners: Set<() => void>): void {
    for (const listener of listeners) {
      try {
        listener();
      } catch (err) {
        console.error('[RouteRefs] listener threw:', err);
      }
    }
  }
}
