/**
 * The diff of the open station for its layers while diff mode is on. Reads the
 * station of the reference and the diff's entries, and tells when they are there.
 */

import type { DiagramOverlay } from 'gtfs-zone-web-common/gtfs/station/diagram-overlay';
import type { StationRows } from 'gtfs-zone-web-common/gtfs/station/station-rows';
import type { EditorFeed } from '../feed/editor-feed';
import type { PageState } from '../types/page-state';
import { diffColors } from '../utils/diff-colors';
import { diffFocus } from '../utils/diff-map-style';
import {
  holdsRemoved,
  overlayOf,
  stationDiff,
  type StationDiff,
} from '../utils/station-overlay';
import type { DiffController } from './diff-controller';
import { diffEntries, guardDiffRead } from './page-diff';

export class StationDiffs {
  private diff: DiffController | null = null;
  private shown: { station_id: string; marks: StationDiff } | null = null;
  /** The station that is read or was, for the diff as it is. */
  private wanted: string | null = null;
  /** Bumped by whatever makes a read that runs late. */
  private seq = 0;

  constructor(
    private feed: EditorFeed,
    private onReady: () => void
  ) {}

  attach(diff: DiffController): void {
    this.diff = diff;
    diff.onChange(({ status }) => {
      this.wanted = null;
      this.seq++;
      if (status !== 'on') {
        this.shown = null;
      }
      this.onReady();
    });
    diff.onLabelsChange(() => this.onReady());
  }

  /** Null while diff mode is off, and until the station is read. */
  overlay(
    station_id: string,
    rows: StationRows,
    page: PageState
  ): DiagramOverlay | null {
    if (this.diff?.view.status !== 'on') {
      return null;
    }
    if (this.wanted !== station_id) {
      this.wanted = station_id;
      void this.read(station_id, rows);
    }
    return this.shown?.station_id === station_id
      ? overlayOf(this.shown.marks, diffColors(), {
          focus: diffFocus(page),
          labels: this.diff.labels,
        })
      : null;
  }

  /** Whether a page is of a removed row that is drawn in this station. */
  isIn(station_id: string | null, page: PageState): boolean {
    return (
      page.type === 'removed' &&
      this.shown !== null &&
      this.shown.station_id === station_id &&
      holdsRemoved(this.shown.marks, page.table, page.key)
    );
  }

  private async read(station_id: string, now: StationRows): Promise<void> {
    const seq = ++this.seq;
    try {
      const [stops, pathways] = await Promise.all([
        diffEntries('stops'),
        diffEntries('pathways'),
      ]);
      const before = await guardDiffRead(
        this.feed.referenceStation(
          stops?.get(station_id)?.renamedFrom ?? station_id
        )
      );
      if (seq !== this.seq) {
        return;
      }
      const marks = stationDiff(before, now, { stops, pathways });
      this.shown = { station_id, marks };
      console.log(
        `[StationDiffs] ${station_id}: ${marks.stops.length} stop, ${marks.lines.length} line, ${marks.spots.length} icon and ${marks.stacks.length} badge mark(s)`
      );
      this.onReady();
    } catch (err) {
      console.error('[StationDiffs] reading the station failed', err);
    }
  }
}
