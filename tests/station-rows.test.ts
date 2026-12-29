/**
 * The open station: a stop, a boarding area under a platform and a pathway all
 * name the station itself, a stop outside one names none. Its rows for the
 * drawings are copies of everything below it, and stations without levels or
 * pathways still draw.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#station-views
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutStation } from 'gtfs-zone-web-common/gtfs/station/diagram-layout';
import { buildGraph } from 'gtfs-zone-web-common/gtfs/station/station-graph';
import type { FeedRow } from '../src/feed/editor-feed';
import {
  stationIdOfPage,
  stationIdOfPathway,
  stationIdOfStop,
  stationRows,
} from '../src/utils/station-rows';

type Rows = Record<string, string>[];
type Tables = Partial<Record<'stops' | 'levels' | 'pathways', Rows>>;

const KEYS = { stops: 'stop_id', levels: 'level_id', pathways: 'pathway_id' };

/** Mirror reads over frozen rows, as `EditorFeed` gives them. */
function feedOf(tables: Tables) {
  const table = (name: string): readonly FeedRow[] =>
    (tables[name as keyof Tables] ?? []).map((row) => Object.freeze(row));
  return {
    table,
    byKey: (name: string, key: string) =>
      table(name).find((row) => row[KEYS[name as keyof Tables]] === key) ??
      null,
  };
}

function readFixture(name: string): Rows {
  const path = join(import.meta.dirname, '../fixtures/station', `${name}.txt`);
  return Papa.parse<Record<string, string>>(readFileSync(path, 'utf8'), {
    header: true,
    skipEmptyLines: true,
  }).data;
}

const FIXTURE = {
  stops: readFixture('stops'),
  levels: readFixture('levels'),
  pathways: readFixture('pathways'),
};
const feed = feedOf(FIXTURE);
const ids = (rows: readonly Record<string, string>[], key: string) =>
  rows.map((row) => row[key]).sort();

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('the station of a page', () => {
  it('is the station for a boarding area, not its platform', () => {
    expect(stationIdOfStop(feed, 'deep_red_front')).toBe('deep');
  });

  it('is the station for itself and what is right below it', () => {
    for (const id of ['deep', 'deep_red', 'deep_north', 'deep_tickets']) {
      expect(stationIdOfStop(feed, id)).toBe('deep');
    }
  });

  it('is none outside a station', () => {
    expect(stationIdOfStop(feed, 'halt')).toBeNull();
    expect(stationIdOfStop(feed, 'missing')).toBeNull();
    expect(stationIdOfPage(feed, { type: 'home' })).toBeNull();
    expect(
      stationIdOfPage(feed, { type: 'route', route_id: 'red' })
    ).toBeNull();
  });

  it('is found from either end of a pathway', () => {
    expect(stationIdOfPathway(feed, 'red_front_walk')).toBe('deep');
    const half = feedOf({
      ...FIXTURE,
      pathways: [
        { pathway_id: 'p', from_stop_id: 'missing', to_stop_id: 'deep_red' },
      ],
    });
    expect(stationIdOfPathway(half, 'p')).toBe('deep');
    expect(stationIdOfPathway(half, 'missing')).toBeNull();
  });

  it('ends on a dangling or circular parent_station', () => {
    const broken = feedOf({
      stops: [
        { stop_id: 'a', parent_station: 'b' },
        { stop_id: 'b', parent_station: 'a' },
        { stop_id: 'c', parent_station: 'missing' },
      ],
    });
    expect(stationIdOfStop(broken, 'a')).toBeNull();
    expect(stationIdOfStop(broken, 'c')).toBeNull();
  });
});

describe('the rows of a station', () => {
  it('are everything below it, with its pathways and levels', () => {
    const rows = stationRows(feed, 'deep')!;
    expect(rows.station.stop_id).toBe('deep');
    expect(ids(rows.stops, 'stop_id')).toEqual(
      ids(FIXTURE.stops, 'stop_id').filter((id) => id.startsWith('deep'))
    );
    expect(ids(rows.pathways, 'pathway_id')).toEqual(
      ids(FIXTURE.pathways, 'pathway_id')
    );
    expect(ids(rows.levels, 'level_id')).toEqual(
      ids(FIXTURE.levels, 'level_id')
    );
  });

  it('are copies of the frozen rows', () => {
    const rows = stationRows(feed, 'deep')!;
    for (const row of [...rows.stops, ...rows.levels, ...rows.pathways]) {
      expect(Object.isFrozen(row)).toBe(false);
    }
  });

  it('hold no level that only other stations use', () => {
    const rows = stationRows(feed, 'flat')!;
    expect(ids(rows.stops, 'stop_id')).toEqual(['flat', 'flat_1', 'flat_2']);
    expect(rows.levels).toEqual([]);
    expect(rows.pathways).toEqual([]);
  });

  it('are null for a missing station', () => {
    expect(stationRows(feed, 'missing')).toBeNull();
  });

  it('draw without levels.txt, level_id or pathways.txt', () => {
    const plain = FIXTURE.stops.map((row) => {
      const copy = { ...row };
      delete copy.level_id;
      return copy;
    });
    const plates = (tables: Tables, id: string) =>
      layoutStation(buildGraph(stationRows(feedOf(tables), id)!), null);
    expect(plates(FIXTURE, 'deep').nodes.size).toBe(8);
    expect(plates({ stops: FIXTURE.stops }, 'deep').nodes.size).toBe(8);
    expect(plates({ stops: plain }, 'deep').nodes.size).toBe(8);
    expect(plates({ stops: plain }, 'flat').nodes.size).toBe(2);
  });
});
