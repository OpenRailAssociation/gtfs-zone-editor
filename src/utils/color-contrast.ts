/**
 * WCAG contrast between GTFS colors (six hex digits, no `#`), by the maths of
 * web-common's `marks/contrast`.
 */

import {
  contrastRatio as ratioOf,
  textOn,
} from 'gtfs-zone-web-common/marks/contrast';

const GTFS_COLOR = /^[0-9A-Fa-f]{6}$/;

/** Whether `value` is a GTFS color. */
export function isGtfsHexColor(value: string): boolean {
  return GTFS_COLOR.test(value);
}

/** Contrast ratio of two GTFS colors, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  return ratioOf(`#${a}`, `#${b}`);
}

/** Black or white, whichever contrasts more with `fill`. */
export function legibleTextColor(fill: string): string {
  return textOn(`#${fill}`).slice(1).toUpperCase();
}
