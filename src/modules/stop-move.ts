/**
 * Stop move mode: the stop is pinned at the centre of the visible map and the
 * ground moves under it, until the user confirms or cancels.
 *
 * The marker, the ghost of the old place and the line between them are DOM
 * over the map, not map layers, so a style change cannot drop them.
 */

import type { Map as MapLibreMap, PaddingOptions } from 'maplibre-gl';
import type { StopKind } from 'gtfs-zone-web-common/gtfs/stop-markers';
import { mapAccent, mapGround } from 'gtfs-zone-web-common/map/basemap-control';
import { fitPadding } from 'gtfs-zone-web-common/map/fit-padding';
import { nodeMarkup } from 'gtfs-zone-web-common/marks/svg';
import { GRID, GROUNDS, STATE_RING } from 'gtfs-zone-web-common/marks/tokens';
import { modalStackDepth } from 'gtfs-zone-web-common/ui/modal-utils';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import type { FeedRow } from '../feed/editor-feed';
import { t } from '../i18n/messages';
import { hasInlineMenu } from '../utils/inline-edit';
import {
  coveredFromBottom,
  moveKeyAction,
  movedCoords,
  placeChanged,
  samePoint,
  type LngLatPoint,
} from '../utils/stop-move';
import { stopMarkPx, stopRole } from 'gtfs-zone-web-common/gtfs/stop-mark';
import { stopKind } from '../utils/stop-marks';
import { greatCircleM } from '../utils/stop-rules';
import { formatDistance, getUnits } from '../utils/units';

/** Gap around the bar, and the least map left visible above it, in px. */
const BAR_GAP = 12;
const MIN_VISIBLE = 80;

interface ActiveMove {
  row: FeedRow;
  kind: StopKind;
  /** Where the map draws the stop now; null when it draws it nowhere. */
  origin: LngLatPoint | null;
  /** The opening ease has landed, so the map's centre is the new place. */
  arrived: boolean;
  before: {
    center: LngLatPoint;
    zoom: number;
    bearing: number;
    pitch: number;
    padding: PaddingOptions;
  };
  overlay: SVGSVGElement;
  bar: HTMLElement;
  teardown: AbortController;
}

export interface StopMoveCallbacks {
  onConfirm: (
    stop_id: string,
    coords: { stop_lat: string; stop_lon: string }
  ) => void;
  /** The mode is over, confirmed or not. Runs before `onConfirm`. */
  onEnd: () => void;
}

export class StopMove {
  private move: ActiveMove | null = null;

  constructor(
    private map: MapLibreMap,
    private callbacks: StopMoveCallbacks
  ) {}

  /** The stop being moved, or null outside the mode. */
  public get stopId(): string | null {
    return this.move?.row.stop_id ?? null;
  }

  /** Enter the mode. `drawnAt` is where the map draws the stop, if it does. */
  public start(row: FeedRow, drawnAt: [number, number] | null): void {
    this.end();
    const map = this.map;
    const origin =
      drawnAt && Math.abs(drawnAt[1]) <= 90
        ? { lng: drawnAt[0], lat: drawnAt[1] }
        : null;
    // Lands any camera move still running, so `before` is not a frame of it.
    map.stop();
    const teardown = new AbortController();
    const move: ActiveMove = {
      row,
      kind: stopKind(row),
      origin,
      arrived: false,
      before: {
        center: map.getCenter(),
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
        padding: map.getPadding(),
      },
      overlay: renderOverlay(stopKind(row)),
      bar: renderBar(),
      teardown,
    };
    this.move = move;
    const { signal } = teardown;
    const host = map.getContainer().parentElement!;
    host.append(move.overlay, move.bar);
    const button = (action: string) =>
      move.bar.querySelector<HTMLButtonElement>(`[data-move="${action}"]`)!;
    button('confirm').addEventListener('click', () => this.confirm());
    button('cancel').addEventListener('click', () => this.cancel());
    // Capture: the app's own Escape shortcut clears the selection, and with
    // it the page's focus on this stop.
    document.addEventListener('keydown', (e) => this.handleKey(e), {
      capture: true,
      signal,
    });

    const draw = () => this.draw();
    const land = () => {
      // A press during the ease stops it short of the stop.
      if (origin && !samePoint(map.getCenter(), origin)) {
        map.jumpTo({ center: origin });
      }
      move.arrived = true;
      this.updatePadding();
      this.draw();
    };
    map.on('move', draw);
    const observer = new ResizeObserver(() => this.updatePadding());
    observer.observe(map.getContainer());
    for (const panel of coveringPanels()) {
      observer.observe(panel);
    }
    signal.addEventListener('abort', () => {
      map.off('move', draw);
      map.off('moveend', land);
      observer.disconnect();
    });

    // Arrow keys pan the map while it has focus.
    map.getCanvas().focus({ preventScroll: true });
    map.once('moveend', land);
    map.easeTo({
      center: origin ?? map.getCenter(),
      padding: this.visiblePadding(move) ?? map.getPadding(),
      duration: 600,
    });
    this.draw();
    console.log(`[StopMove] moving stop ${row.stop_id}`);
  }

  /** Leave the mode without writing, with the map left where it is. */
  public end(): void {
    const move = this.move;
    if (!move) {
      return;
    }
    this.move = null;
    move.teardown.abort();
    move.overlay.remove();
    move.bar.remove();
    this.restorePadding(move.before.padding);
    this.syncPanel();
    console.log(`[StopMove] ended for stop ${move.row.stop_id}`);
    this.callbacks.onEnd();
  }

  /** End the mode when an edit from elsewhere touched the stop's place. */
  public followEdit(now: FeedRow | null): void {
    if (this.move && placeChanged(this.move.row, now)) {
      console.log('[StopMove] the stop changed meanwhile');
      this.end();
    }
  }

  /** Show the live position on the stop page, after a render or a move. */
  public syncPanel(): void {
    const text = this.move ? this.readout(this.move) : '';
    for (const el of document.querySelectorAll('[data-move-readout]')) {
      el.textContent = text;
    }
    for (const el of document.querySelectorAll<HTMLButtonElement>(
      '[data-move-stop]'
    )) {
      el.disabled = this.move !== null;
    }
  }

  private confirm(): void {
    const move = this.move;
    if (!move) {
      return;
    }
    const coords = movedCoords(move.row, move.origin, this.position(move));
    this.end();
    if (!coords) {
      notify.info(t('map.moveUnchanged'), { duration: 3000 });
      return;
    }
    this.callbacks.onConfirm(move.row.stop_id, coords);
  }

  private cancel(): void {
    const move = this.move;
    if (!move) {
      return;
    }
    this.end();
    this.map.easeTo({ ...move.before, duration: 600 });
  }

  private handleKey(e: KeyboardEvent): void {
    if (modalStackDepth() > 0 || hasInlineMenu()) {
      return;
    }
    const target = e.target instanceof Element ? e.target : null;
    const action = moveKeyAction(e, target);
    if (!action) {
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (action === 'confirm') {
      this.confirm();
    } else {
      this.cancel();
    }
  }

  /** Where the stop would be put now. */
  private position(move: ActiveMove): LngLatPoint {
    return !move.arrived && move.origin
      ? move.origin
      : this.map.getCenter().wrap();
  }

  private readout(move: ActiveMove): string {
    const at = this.position(move);
    const coords = `${at.lat.toFixed(6)}, ${at.lng.toFixed(6)}`;
    if (!move.origin) {
      return coords;
    }
    const metres = greatCircleM(
      move.origin.lat,
      move.origin.lng,
      at.lat,
      at.lng
    );
    return t('map.movePosition', {
      coords,
      distance: formatDistance(metres, getUnits()),
    });
  }

  private draw(): void {
    const move = this.move;
    if (!move) {
      return;
    }
    const pin = this.map.project(
      !move.arrived && move.origin ? move.origin : this.map.getCenter()
    );
    const from = move.origin ? this.map.project(move.origin) : pin;
    for (const line of move.overlay.querySelectorAll('line')) {
      line.setAttribute('x1', String(from.x));
      line.setAttribute('y1', String(from.y));
      line.setAttribute('x2', String(pin.x));
      line.setAttribute('y2', String(pin.y));
    }
    const px = stopMarkPx(move.kind, this.map.getZoom());
    for (const [name, at] of [
      ['ghost', from],
      ['pin', pin],
    ] as const) {
      const mark = move.overlay.querySelector(`[data-move="${name}"]`)!;
      mark.setAttribute('transform', `translate(${at.x} ${at.y})`);
      mark
        .querySelector('[data-mark]')!
        .setAttribute('transform', `scale(${px / GRID})`);
    }
    move.overlay
      .querySelector('circle')!
      .setAttribute('r', String(px / 2 + STATE_RING.gap));
    this.refreshColors();
    this.syncPanel();
  }

  /** Take the colours of the theme and the basemap as they are now. */
  public refreshColors(): void {
    if (!this.move) {
      return;
    }
    const { style } = this.move.overlay;
    const ground = mapGround(this.map);
    // The marks pick their colours by scheme, and the map has its own.
    style.colorScheme = ground === 'light' ? 'light' : 'dark';
    style.color = mapAccent(this.map);
    style.setProperty('--mark-edge', GROUNDS[ground].edge);
  }

  /**
   * Padding that centres the pin between the map controls and the bar, which
   * is put above whatever covers the bottom of the map. Null when a panel
   * leaves no room.
   */
  private visiblePadding(move: ActiveMove): PaddingOptions | null {
    const container = this.map.getContainer();
    const covered = coveredFromBottom(
      container.getBoundingClientRect(),
      coveringPanels().map((el) => el.getBoundingClientRect())
    );
    const padding = fitPadding(
      this.map,
      0,
      covered + move.bar.offsetHeight + 2 * BAR_GAP
    );
    if (container.clientHeight - padding.top! - padding.bottom! < MIN_VISIBLE) {
      return null;
    }
    move.bar.style.bottom = `${covered + BAR_GAP}px`;
    return padding;
  }

  private updatePadding(): void {
    const move = this.move;
    if (!move?.arrived) {
      return;
    }
    const padding = this.visiblePadding(move);
    const now = this.map.getPadding();
    if (padding && (padding.top !== now.top || padding.bottom !== now.bottom)) {
      this.map.setPadding(padding);
    }
  }

  /** Put the padding back without the ground shifting on screen. */
  private restorePadding(padding: PaddingOptions): void {
    const { clientWidth, clientHeight } = this.map.getContainer();
    const { top = 0, bottom = 0, left = 0, right = 0 } = padding;
    const center = this.map.unproject([
      (left + clientWidth - right) / 2,
      (top + clientHeight - bottom) / 2,
    ]);
    this.map.jumpTo({ center, padding });
  }
}

/** Elements that can lie over the bottom of the map on a narrow screen. */
function coveringPanels(): HTMLElement[] {
  return ['right-panel', 'mobile-dock']
    .map((id) => document.getElementById(id))
    .filter((el) => el !== null);
}

/** `currentColor` is the accent. */
function renderOverlay(kind: StopKind): SVGSVGElement {
  const mark = `<g data-mark>${nodeMarkup(stopRole(kind), GRID)}</g>`;
  const holder = document.createElement('div');
  holder.innerHTML = `
    <svg class="absolute inset-0 z-10 h-full w-full pointer-events-none" aria-hidden="true">
      <line class="stroke-(--mark-edge)" stroke-width="4" />
      <line stroke="currentColor" stroke-width="2" stroke-dasharray="4 4" />
      <g data-move="ghost" opacity="0.45">${mark}</g>
      <g data-move="pin">
        <circle fill="currentColor" fill-opacity="${STATE_RING.fill}" stroke="currentColor" stroke-width="${STATE_RING.selected}" />
        ${mark}
      </g>
    </svg>`;
  return holder.querySelector('svg')!;
}

function renderBar(): HTMLElement {
  const bar = document.createElement('div');
  bar.id = 'stop-move-bar';
  bar.className =
    'absolute left-1/2 z-40 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-3 rounded-box border border-base-300 bg-base-100 p-2 pl-3 shadow-lg';
  bar.innerHTML = `
    <div class="min-w-0">
      <div class="text-sm">${t('map.moveHint')}</div>
      <div class="text-xs tabular-nums opacity-70" data-move-readout></div>
    </div>
    <div class="flex shrink-0 gap-2">
      <button type="button" class="btn btn-sm" data-move="cancel">${t('common.cancel')}</button>
      <button type="button" class="btn btn-sm btn-primary" data-move="confirm">${t('map.moveConfirm')}</button>
    </div>`;
  return bar;
}
