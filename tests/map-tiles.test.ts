/**
 * A stop with no position is left out of the stops tiles, and the others are
 * still drawn (`src/feed/map-tiles.ts`).
 */
import { describe, expect, it } from 'vitest';
import { MapTiles } from '../src/feed/map-tiles';
import { importZip, zipCsvs } from './feed-io';

describe('stops tiles', () => {
  it('draws the other stops when one has no coordinates', async () => {
    const { store } = await importZip(
      zipCsvs({
        stops: 'stop_id,stop_lat,stop_lon\nnowhere,,\nplaced,47.37,8.53\n',
      })
    );
    const tiles = new MapTiles();
    expect(tiles.buildStops(store)).toEqual({ stops: 1 });
    expect(tiles.tile('stops', 0, 0, 0)).not.toBeNull();
  });
});
