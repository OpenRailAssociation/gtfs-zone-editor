/**
 * Timetable Database Module
 * Handles all database operations for timetable (schedule) functionality
 * Follows "FAIL HARD" error policy - no fallbacks, expose real errors
 */

import type { StopTimes } from '../types/gtfs-entities';
import type { EditorFeed } from '../feed/editor-feed';
import type { StopTimeRef } from 'gtfs-zone-web-common/gtfs/types';
import { StopTimesSchema } from '../types/gtfs';
import type { CoupledTimes } from '../utils/stop-time-coupling';
import { TimeFormatter } from '../utils/time-formatter';
import { chronologicalOrder } from '../utils/stop-time-order';
import { mirrorTripTimes, shiftRowTimes } from '../utils/stop-time-shift';
import { insertSequence, keepSequences } from '../utils/stop-sequence';
import { t } from '../i18n/messages';

/** The two ends of a stop_time's pickup/drop-off window. */
export type FlexWindowField =
  'start_pickup_drop_off_window' | 'end_pickup_drop_off_window';

/**
 * The full before/after row set for one trip, both in trip order.
 *
 * Nothing is written: the caller diffs the two sets, writes once, and records
 * the matching patch. Every `stop_sequence` follows the rules in
 * `utils/stop-sequence`.
 */
export interface StopTimeEditPlan {
  /** Every stop_time of the trip as it currently stands. */
  beforeRows: StopTimes[];
  /** The same rows after the edit. */
  afterRows: StopTimes[];
  /** Per `afterRows` row, its index in `beforeRows`, or -1 for a new one. */
  origins: number[];
  /** True when the edit creates a stop_time that did not exist. */
  isInsert: boolean;
  /**
   * The `afterRows` row the edit wrote or created. An insert can shift
   * numbers, so its stop_sequence is where the caller's selection goes.
   */
  resultRow?: StopTimes;
  /** How many rows a re-sort moved. */
  movedCount?: number;
}

/** `rows` numbered by `sequences`, one value per row. */
export function withSequences(
  rows: readonly StopTimes[],
  sequences: readonly string[]
): StopTimes[] {
  return rows.map(
    (row, i) =>
      ({ ...row, stop_sequence: sequences[i] }) as unknown as StopTimes
  );
}

/** The `stop_sequence` values of a trip's rows, as stored. */
export function sequencesOf(rows: readonly StopTimes[]): string[] {
  return rows.map((row) => String(row.stop_sequence ?? ''));
}

/**
 * The fields a new on-demand row copies from a sibling trip's row on the same
 * timetable row. The window is deliberately not here: a differing window per
 * trip is the whole point of having several trips.
 */
export interface FlexRowShape {
  pickup_type: string;
  drop_off_type: string;
  pickup_booking_rule_id: string;
  drop_off_booking_rule_id: string;
}

/**
 * One stop_time as a single readable token for the debug logs:
 * `seq:ref@time`, where the time is whichever of arrival, departure or
 * pickup window the row actually carries.
 */
function describeRow(st: StopTimes): string {
  const ref = st.stop_id || st.location_group_id || st.location_id || '?';
  const time =
    st.arrival_time ||
    st.departure_time ||
    st.start_pickup_drop_off_window ||
    st.end_pickup_drop_off_window ||
    '-';
  return `${st.stop_sequence}:${ref}@${time}`;
}

/**
 * Timetable Database - Database operations for schedule functionality
 *
 * This class is responsible for:
 * - All stop_times table CRUD operations
 * - Time validation using GTFS schemas
 * - Arrival/departure constraint validation
 * - Linked time management (same arrival/departure values)
 * - FAIL HARD error handling with user notifications
 *
 * Follows the GTFS standard property naming and Enhanced GTFS Object pattern.
 * Never implements fallback logic - always exposes real errors for debugging.
 */
/** A time the stop_times schema rejected, as opposed to a failed write. */
export class TimeValidationError extends Error {}

/** Throw a `TimeValidationError` naming the reason when `time` is not a GTFS time. */
export function assertValidTime(time: string): void {
  const result =
    // Cast to z.ZodType to access safeParse, ZodTypeAny from ZodRawShape
    // doesn't expose safeParse in its TypeScript type in Zod v4
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (StopTimesSchema.shape.arrival_time as any).safeParse(time);
  if (!result.success) {
    console.error('Time validation failed:', result.error);
    throw new TimeValidationError(
      t('tt.invalidTime', {
        time,
        reason: result.error.issues[0]?.message ?? t('value.invalid'),
      })
    );
  }
}

export class TimetableDatabase {
  constructor(private readonly feed: EditorFeed) {}

  /**
   * Plan the effect of a single arrival/departure edit on a trip, without writing.
   *
   * Returns the trip's complete stop_times before and after the edit so the
   * caller can diff them, write once, and record one patch.
   *
   * The target row is located by stop_sequence, the only unambiguous key on a
   * loop route where one stop_id appears several times in a trip. No
   * stop_sequence means the cell has no saved row, so the edit inserts one;
   * `forceInsert` does the same for the pending add-stop row.
   *
   * `insertIndex` is where a new row lands in the trip's own stop_sequence
   * order; it defaults to the end. Passing the slot the edited cell occupies on
   * the strip is what keeps a second visit to the same stop from being appended
   * behind the first. Nothing else moves: the trip is never re-sorted by time
   * behind the user's back, which is `planTripResort`'s job.
   *
   * @param trip_id - GTFS trip identifier
   * @param stop_id - GTFS stop identifier
   * @param timeType - Which field to write ('arrival' or 'departure')
   * @param newTime - New HH:MM:SS value, or null to clear the field
   * @param stopSequence - stop_sequence of the row being edited, when known
   * @param forceInsert - Always create a new stop_time instead of editing one
   * @param insertIndex - Slot in the trip's stop_sequence order for a new row
   * @param coupled - Both time fields as coupleStopTimes resolved them; when
   *   given, they are written together instead of only the edited field
   * @throws {Error} When the time fails GTFS schema validation
   */
  async planStopTimeEdit(
    trip_id: string,
    stop_id: string,
    timeType: 'arrival' | 'departure',
    newTime: string | null,
    stopSequence?: string,
    forceInsert = false,
    insertIndex?: number,
    coupled?: CoupledTimes
  ): Promise<StopTimeEditPlan> {
    if (newTime !== null) {
      assertValidTime(newTime);
    }

    const field = timeType === 'arrival' ? 'arrival_time' : 'departure_time';
    // Coupling supplies field values only, never the insert-vs-update decision.
    const written: Record<string, string | null> = coupled
      ? {
          arrival_time: coupled.arrival_time,
          departure_time: coupled.departure_time,
        }
      : { [field]: newTime };
    const beforeRows = await this.readTripRows(trip_id);

    const targetIndex =
      forceInsert || !stopSequence
        ? -1
        : beforeRows.findIndex(
            (st) => String(st.stop_sequence) === stopSequence
          );

    // A row stays where the user put it. stop_sequence order is what defines a
    // strip element's occurrence, so sorting by time here would silently
    // rewrite the identity of rows the user never touched, and a trip that then
    // disagrees with its siblings about stop order has no valid supersequence
    // at all. Sorting is an explicit action instead: see planTripResort.
    const isInsert = targetIndex === -1;
    const plan = isInsert
      ? this.planInsert(
          beforeRows,
          {
            trip_id,
            stop_id,
            arrival_time: null,
            departure_time: null,
            ...written,
          } as unknown as StopTimes,
          insertIndex
        )
      : this.planUpdate(beforeRows, targetIndex, written);

    console.log(
      `[TimetableDatabase] planStopTimeEdit ${JSON.stringify({
        trip_id,
        stop_id,
        timeType,
        newTime,
        written,
        stopSequence,
        forceInsert,
        insertIndex,
        isInsert,
        before: beforeRows.map(describeRow),
        after: plan.afterRows.map(describeRow),
      })}`
    );

    return plan;
  }

  /** Write `fields` on one row; every row keeps its number. */
  private planUpdate(
    beforeRows: StopTimes[],
    index: number,
    fields: Record<string, string | null>
  ): StopTimeEditPlan {
    const edited = beforeRows.map((st, i) =>
      i === index ? ({ ...st, ...fields } as unknown as StopTimes) : st
    );
    const afterRows = withSequences(
      edited,
      keepSequences(sequencesOf(beforeRows))
    );
    return {
      beforeRows,
      afterRows,
      origins: beforeRows.map((_, i) => i),
      isInsert: false,
      resultRow: afterRows[index],
    };
  }

  /** Place `row` at `insertIndex` in trip order, by default at the end. */
  private planInsert(
    beforeRows: StopTimes[],
    row: StopTimes,
    insertIndex = beforeRows.length
  ): StopTimeEditPlan {
    const slot = Math.max(0, Math.min(insertIndex, beforeRows.length));
    const afterRows = withSequences(
      [...beforeRows.slice(0, slot), row, ...beforeRows.slice(slot)],
      insertSequence(sequencesOf(beforeRows), slot)
    );
    return {
      beforeRows,
      afterRows,
      origins: afterRows.map((_, i) =>
        i === slot ? -1 : i < slot ? i : i - 1
      ),
      isInsert: true,
      resultRow: afterRows[slot],
    };
  }

  /**
   * Plan the creation of an on-demand stop_time on a trip, without writing.
   *
   * The sibling of planStopTimeEdit for flex rows. It cannot reuse that method:
   * that one edits a named time field on a row addressed by stop_sequence, and
   * a flex row has neither.
   *
   * `insertIndex` is where the row lands in the trip's own stop_sequence order;
   * it defaults to the end. Appending unconditionally would scramble the
   * deviated-route shape, where a deviation zone has to sit between the two
   * timed stops it deviates from.
   *
   * Both ends of the window are seeded with the typed value: a window is only
   * valid with both set, so the first edit creates a zero-length window that the
   * second edit widens. pickup_type/drop_off_type default to 2 (must phone the
   * agency, both directions), the only pair that is legal for both fields under
   * a window, unless `shape` carries the values copied from a sibling trip.
   *
   * @param trip_id - GTFS trip identifier
   * @param ref - The location group or zone the new row references
   * @param window - HH:MM:SS value for both ends of the window
   * @param insertIndex - Slot in the trip's stop_sequence order; defaults to last
   * @param shape - Types and booking rules to copy onto the new row
   */
  async planFlexStopTimeInsert(
    trip_id: string,
    ref: StopTimeRef,
    window: string,
    insertIndex?: number,
    shape?: FlexRowShape
  ): Promise<StopTimeEditPlan> {
    if (ref.kind === 'stop') {
      throw new Error(
        `planFlexStopTimeInsert called with a stop ref (${ref.id}); stops go through planStopTimeEdit`
      );
    }

    const beforeRows = await this.readTripRows(trip_id);

    const refField =
      ref.kind === 'location_group' ? 'location_group_id' : 'location_id';
    const newRow = {
      trip_id,
      [refField]: ref.id,
      arrival_time: null,
      departure_time: null,
      start_pickup_drop_off_window: window,
      end_pickup_drop_off_window: window,
      pickup_type: shape ? shape.pickup_type : 2,
      drop_off_type: shape ? shape.drop_off_type : 2,
      ...(shape?.pickup_booking_rule_id
        ? { pickup_booking_rule_id: shape.pickup_booking_rule_id }
        : {}),
      ...(shape?.drop_off_booking_rule_id
        ? { drop_off_booking_rule_id: shape.drop_off_booking_rule_id }
        : {}),
    } as unknown as StopTimes;

    const plan = this.planInsert(beforeRows, newRow, insertIndex);

    console.log(
      `[TimetableDatabase] planFlexStopTimeInsert ${JSON.stringify({
        trip_id,
        ref: `${ref.kind}:${ref.id}`,
        window,
        insertIndex,
        before: beforeRows.map(describeRow),
        after: plan.afterRows.map(describeRow),
      })}`
    );

    return plan;
  }

  /**
   * Plan the removal of one stop_time from a trip, without writing.
   *
   * Clearing the last thing that made a row a stop on this trip is a delete
   * rather than a field clear: a flex row with no window fails
   * `validateFlexStopTimeRow`, and a stop row with no arrival, no departure and
   * no window is not addressable from the grid at all, so in both cases "empty"
   * can only mean "this trip does not serve this row". The other rows keep
   * their numbers.
   *
   * @param trip_id - GTFS trip identifier
   * @param stopSequence - stop_sequence of the row to remove
   */
  async planStopTimeDelete(
    trip_id: string,
    stopSequence: string
  ): Promise<StopTimeEditPlan | null> {
    const beforeRows = await this.readTripRows(trip_id);

    const targetIndex = beforeRows.findIndex(
      (st) => String(st.stop_sequence) === stopSequence
    );
    if (targetIndex === -1) {
      return null;
    }

    const origins = beforeRows
      .map((_, index) => index)
      .filter((index) => index !== targetIndex);
    const kept = origins.map((index) => beforeRows[index]);
    return {
      beforeRows,
      afterRows: withSequences(kept, keepSequences(sequencesOf(kept))),
      origins,
      isInsert: false,
    };
  }

  /**
   * Plan a re-sort of one whole trip into chronological order, without writing.
   *
   * The explicit counterpart to the edits, which never move a row on their own.
   * The trip's numbers are dealt out again in the new order, and stop_sequence
   * order is what gives a strip element its occurrence number, so a re-sort can
   * change which strip column every row of the trip belongs to - and if it
   * leaves this trip disagreeing with its siblings about stop order, the route
   * has no valid supersequence and the strip falls back to a fold that can emit
   * duplicate columns. That is a thing to do on request and then look at, not a
   * side effect of typing a time.
   *
   * Returns null when the trip has no rows or is already in order, so the
   * caller can say "nothing to do" instead of recording an empty patch.
   *
   * @param trip_id - GTFS trip identifier
   */
  async planTripResort(trip_id: string): Promise<StopTimeEditPlan | null> {
    const beforeRows = await this.readTripRows(trip_id);
    if (beforeRows.length === 0) {
      return null;
    }

    const reordered = chronologicalOrder(beforeRows);
    const origins = reordered.map((row) => beforeRows.indexOf(row));
    const movedCount = origins.filter((from, to) => from !== to).length;

    console.log(
      `[TimetableDatabase] planTripResort ${JSON.stringify({
        trip_id,
        movedCount,
        before: beforeRows.map(describeRow),
        after: reordered.map(describeRow),
      })}`
    );

    if (movedCount === 0) {
      return null;
    }

    return {
      beforeRows,
      afterRows: withSequences(
        reordered,
        keepSequences(sequencesOf(beforeRows))
      ),
      origins,
      isInsert: false,
      movedCount,
    };
  }

  /**
   * Plan a shift of every time in one trip, without writing.
   *
   * A shift moves the whole trip along the clock and cannot change stop order,
   * so rows keep their stop_sequence.
   *
   * @param trip_id - GTFS trip identifier
   * @param offsetSeconds - Seconds to add to every time, may be negative
   */
  async planTripShift(
    trip_id: string,
    offsetSeconds: number
  ): Promise<StopTimeEditPlan | null> {
    const beforeRows = await this.readTripRows(trip_id);
    if (beforeRows.length === 0 || offsetSeconds === 0) {
      return null;
    }

    const afterRows = withSequences(
      beforeRows.map((st) => shiftRowTimes(st, offsetSeconds)),
      keepSequences(sequencesOf(beforeRows))
    );

    console.log(
      `[TimetableDatabase] planTripShift ${JSON.stringify({
        trip_id,
        offsetSeconds,
        before: beforeRows.map(describeRow),
        after: afterRows.map(describeRow),
      })}`
    );

    return {
      beforeRows,
      afterRows,
      origins: beforeRows.map((_, i) => i),
      isInsert: false,
    };
  }

  /**
   * Plan a reversal of one trip's stop order, without writing.
   *
   * The rows are reversed over the trip's own numbers, and the times mirrored so
   * the trip still runs forward: the reversed trip departs when the original
   * did and its leg durations are the original's in reverse. shape_dist_traveled
   * is cleared because it measures along a shape the trip no longer follows.
   *
   * Returns null for a trip with fewer than two rows, which has no order to
   * reverse.
   *
   * @param trip_id - GTFS trip identifier
   */
  async planTripReverse(trip_id: string): Promise<StopTimeEditPlan | null> {
    const beforeRows = await this.readTripRows(trip_id);
    if (beforeRows.length < 2) {
      return null;
    }

    const afterRows = withSequences(
      mirrorTripTimes(beforeRows),
      keepSequences(sequencesOf(beforeRows))
    );

    const last = beforeRows.length - 1;
    console.log(
      `[TimetableDatabase] planTripReverse ${JSON.stringify({
        trip_id,
        before: beforeRows.map(describeRow),
        after: afterRows.map(describeRow),
      })}`
    );

    return {
      beforeRows,
      afterRows,
      origins: beforeRows.map((_, index) => last - index),
      isInsert: false,
    };
  }

  /** One trip's stop_times, sorted by stop_sequence. */
  private async readTripRows(trip_id: string): Promise<StopTimes[]> {
    const rows = (await this.feed.read(
      'stopTimesForTrip',
      trip_id
    )) as unknown as StopTimes[];
    rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
    return rows;
  }

  /**
   * Get one trip's stop_time by its primary key.
   *
   * Addressed by stop_sequence only: a stop_id is ambiguous on loop routes,
   * where the same stop appears at several positions of a trip. A cell with no
   * stop_sequence has no record behind it yet, so this returns null rather than
   * guessing at another instance of the same stop.
   *
   * @param trip_id - GTFS trip identifier
   * @param stop_sequence - stop_sequence of the row, when the caller knows it
   * @returns Promise resolving to StopTimes record or null if not found
   */
  async getStopTime(
    trip_id: string,
    stop_sequence?: string
  ): Promise<StopTimes | null> {
    if (!stop_sequence) {
      return null;
    }
    const rows = await this.readTripRows(trip_id);
    return (
      rows.find((st) => String(st.stop_sequence) === stop_sequence) ?? null
    );
  }

  /**
   * Check the arrival <= departure constraint on a resolved pair.
   *
   * The pair comes from `coupleStopTimes`, so both fields are the values the
   * edit is about to write, not the row's stored counterpart.
   *
   * @param times - Both time fields as they are about to be written
   * @returns false when the arrival is after the departure
   */
  validateArrivalDepartureConstraint(times: CoupledTimes): boolean {
    const arrival = TimeFormatter.timeToSeconds(times.arrival_time);
    const departure = TimeFormatter.timeToSeconds(times.departure_time);
    return arrival === null || departure === null || arrival <= departure;
  }
}
