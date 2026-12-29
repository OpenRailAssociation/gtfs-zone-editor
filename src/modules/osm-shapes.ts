/**
 * What OpenStreetMap has at the open station, for as long as the reader has it
 * switched on, which is remembered. Nothing is asked for while it is off.
 *
 * It is a drawing under the station and never becomes a part of the feed
 * (docs/adr/0003-osm-shapes.md): this takes copies of the station's rows and
 * knows no feed.
 */

import {
  guessFloors,
  moveShapes,
  withChoices,
} from 'gtfs-zone-web-common/gtfs/station/floor-match';
import type { OsmCells } from 'gtfs-zone-web-common/gtfs/station/osm-cells';
import {
  shapePlaces,
  shapesAtStation,
} from 'gtfs-zone-web-common/gtfs/station/osm-shapes';
import {
  buildGraph,
  levelIndex,
  type StationGraph,
} from 'gtfs-zone-web-common/gtfs/station/station-graph';
import type { StationRows } from 'gtfs-zone-web-common/gtfs/station/station-rows';
import type {
  OsmShape,
  StationShapes,
} from 'gtfs-zone-web-common/gtfs/station/station-shapes';

const STORAGE_KEY = 'osm-shapes';

function readIsOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch (error) {
    console.warn('[OsmShapes] could not read the setting:', error);
    return false;
  }
}

interface OpenStation {
  key: number;
  rows: StationRows;
  graph: StationGraph;
  /** What is around it, and more; null until it is loaded. */
  features: OsmShape[] | null;
  /** Those of the rows before, while what other rows need is on its way. */
  shapes: StationShapes | null;
  abort: AbortController;
}

export interface OsmShapesHooks {
  /** The open station has other shapes than `at` gave last. */
  onChange: () => void;
  /** Once, until something loads or the reader switches it on again. */
  onFailed: () => void;
}

export class OsmShapes {
  private on = readIsOn();
  private hasFailed = false;
  private station: OpenStation | null = null;

  constructor(
    private readonly cells: Pick<OsmCells, 'load'>,
    private readonly hooks: OsmShapesHooks
  ) {}

  get isOn(): boolean {
    return this.on;
  }

  setOn(on: boolean): void {
    this.on = on;
    this.hasFailed = false;
    try {
      localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
    } catch (error) {
      console.warn('[OsmShapes] could not store the setting:', error);
    }
    console.log(`[OsmShapes] ${on ? 'on' : 'off'}`);
  }

  /**
   * The shapes at the open station, on the feed's levels; null while there are
   * none to draw. Those that are still to come are told by `onChange`.
   *
   * @param key tells the station from others, through edits and a rename
   * @param rows another object after each edit; null without an open station
   */
  at(key: number, rows: StationRows | null): StationShapes | null {
    if (!this.on || !rows) {
      this.station?.abort.abort();
      this.station = null;
      return null;
    }
    if (this.station?.rows !== rows) {
      this.station?.abort.abort();
      const before = this.station?.key === key ? this.station : null;
      this.station = {
        key,
        rows,
        graph: buildGraph(rows),
        features: before?.features ?? null,
        shapes: before?.shapes ?? null,
        abort: new AbortController(),
      };
      void this.load(this.station);
    }
    return this.station!.shapes;
  }

  /** The `level_index` of a stop in the open station. */
  levelOf(stop_id: string): number | null {
    const { graph } = this.station ?? {};
    const level_id = graph?.stops.get(stop_id)?.level_id;
    return levelIndex(graph?.levels.get(level_id ?? ''));
  }

  /** Files that are here already are not asked for again. */
  private async load(station: OpenStation): Promise<void> {
    const { graph, abort } = station;
    try {
      const { features } = await this.cells.load(
        shapePlaces(graph),
        abort.signal
      );
      station.features = features;
      this.hasFailed = false;
    } catch (error) {
      if (abort.signal.aborted) {
        return;
      }
      console.warn('[OsmShapes] could not be loaded:', error);
      if (!this.hasFailed) {
        this.hasFailed = true;
        this.hooks.onFailed();
      }
    }
    if (abort.signal.aborted || !station.features) {
      return;
    }
    const shapes = shapesAtStation(graph, station.features);
    const floors = guessFloors(graph, shapes.shapes);
    station.shapes = moveShapes(
      shapes,
      withChoices(floors, new Map(), new Set())
    );
    console.log(
      `[OsmShapes] ${shapes.shapes.length} at ${graph.station.stop_id}`
    );
    this.hooks.onChange();
  }
}
