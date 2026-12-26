/**
 * Pure styling and click rules for the diff map layers (ADR 0001): one
 * colour per state, the old geometry of a changed element under its new
 * one, formatting-only changes drawn faint, and what a click on a feature
 * opens.
 */

import type { ExpressionSpecification } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import {
  diffOwner,
  type DiffFeature,
  type DiffFeatureProps,
  type DiffGeometry,
} from '../feed/diff-geometry';
import type { DiffKind } from '../feed/feed-diff';
import type { PageLocation, PageState } from '../types/page-state';
import { GTFS_TABLES } from '../types/gtfs';
import { removedPageTarget } from './removed-page';

/** DaisyUI tokens per state, and what to paint when one does not resolve. */
export const DIFF_STATE_TOKENS: Readonly<
  Record<DiffKind, { token: string; fallback: string }>
> = {
  added: { token: '--color-success', fallback: '#16a34a' },
  changed: { token: '--color-warning', fallback: '#d97706' },
  removed: { token: '--color-error', fallback: '#dc2626' },
};

/** Opacity of a formatting-only change, relative to a real one. */
export const FORMATTING_OPACITY = 0.4;

/** Paint colour of a feature by its `state`. */
export function diffColorExpression(
  colors: Readonly<Record<DiffKind, string>>
): ExpressionSpecification {
  return [
    'match',
    ['get', 'state'],
    'added',
    colors.added,
    'removed',
    colors.removed,
    colors.changed,
  ];
}

/** Opacity of the marks of other objects while one is open. */
export const UNFOCUSED_OPACITY = 0.2;

/** The open object, as a store table and its diff entry key. */
export interface DiffFocus {
  table: string;
  key: string;
}

/** Page types whose objects have marks of their own on the map. */
const FOCUS_TABLES: readonly string[] = [
  'routes',
  'stops',
  'shapes',
  'pathways',
  GTFS_TABLES.LOCATIONS_GEOJSON,
];

/** The object whose marks stay at full strength on `page`; null for all. */
export function diffFocus(page: PageLocation): DiffFocus | null {
  const target = page.type === 'removed' ? page : removedPageTarget(page);
  return target && FOCUS_TABLES.includes(target.table)
    ? { table: target.table, key: target.key }
    : null;
}

/**
 * `full` for a real change, faded for a formatting-only one, and faded again
 * for a mark that is not part of `focus`.
 */
export function diffOpacityExpression(
  full: number,
  focus: DiffFocus | null = null
): ExpressionSpecification {
  const opacity: ExpressionSpecification = [
    'case',
    ['==', ['get', 'formatting'], true],
    full * FORMATTING_OPACITY,
    full,
  ];
  if (!focus) {
    return opacity;
  }
  const { table, key } = focus;
  return [
    'case',
    [
      'any',
      ['all', ['==', ['get', 'table'], table], ['==', ['get', 'key'], key]],
      [
        'in',
        JSON.stringify(diffOwner(table, key)),
        ['coalesce', ['get', 'owners'], ''],
      ],
    ],
    opacity,
    ['*', UNFOCUSED_OPACITY, opacity],
  ];
}

/**
 * The old geometry of a changed element, drawn dashed or hollow under the
 * new one. A removed element's reference geometry is its only geometry, so
 * it is drawn like any current one.
 */
export const OLD_GEOMETRY_FILTER: ExpressionSpecification = [
  'all',
  ['==', ['get', 'side'], 'reference'],
  ['!=', ['get', 'state'], 'removed'],
];

/** Geometry drawn solid: live, and removed elements from the reference. */
export const CURRENT_GEOMETRY_FILTER: ExpressionSpecification = [
  'any',
  ['==', ['get', 'side'], 'live'],
  ['==', ['get', 'state'], 'removed'],
];

export const MOVE_FILTER: ExpressionSpecification = [
  '==',
  ['get', 'side'],
  'move',
];

/** Prefix of the label image ids; then the state, `|`, and the label. */
const LABEL_IMAGE = 'diff-label|';

/** Image id of the label `text` drawn in `state`'s colour. */
export function diffLabelImageId(state: DiffKind, text: string): string {
  return `${LABEL_IMAGE}${state}|${text}`;
}

/** The `icon-image` of a labelled feature, matching `diffLabelImageId`. */
export const LABEL_IMAGE_EXPRESSION: ExpressionSpecification = [
  'concat',
  LABEL_IMAGE,
  ['get', 'state'],
  '|',
  ['get', 'label'],
];

export const LABEL_FILTER: ExpressionSpecification = ['has', 'label'];

/**
 * Placement rank of a label, lowest placed first when labels collide:
 * removed, then changed, then added, then formatting-only changes.
 */
export const LABEL_SORT_KEY: ExpressionSpecification = [
  'case',
  ['==', ['get', 'formatting'], true],
  3,
  ['match', ['get', 'state'], 'removed', 0, 'changed', 1, 2],
];

/** Each distinct label image `geometry` needs, by id. */
export function diffLabelImages(
  geometry: DiffGeometry
): Map<string, { state: DiffKind; text: string }> {
  const out = new Map<string, { state: DiffKind; text: string }>();
  for (const f of [
    ...geometry.stops.features,
    ...diffLines(geometry).features,
  ]) {
    const { state, label } = f.properties;
    if (label !== undefined) {
      out.set(diffLabelImageId(state, label), { state, text: label });
    }
  }
  return out;
}

/** What the line layers draw: the paths of trips, pathways, zone outlines. */
export function diffLines(
  geometry: DiffGeometry
): FeatureCollection<DiffFeature['geometry'], DiffFeatureProps> {
  return {
    type: 'FeatureCollection',
    features: [
      ...geometry.zones.features,
      ...geometry.shapes.features,
      ...geometry.stopLists.features,
      ...geometry.pathways.features,
    ],
  };
}

const IS_PATHWAY: ExpressionSpecification = [
  '==',
  ['get', 'table'],
  'pathways',
];
const IS_ZONE: ExpressionSpecification = [
  '==',
  ['get', 'table'],
  GTFS_TABLES.LOCATIONS_GEOJSON,
];

/** What each click layer over the lines holds; a zone counts all over. */
export const PATHWAY_CLICK_FILTER = IS_PATHWAY;
export const PATHWAY_ICON_FILTER: ExpressionSpecification = [
  'all',
  IS_PATHWAY,
  CURRENT_GEOMETRY_FILTER,
];
export const ZONE_FILL_FILTER: ExpressionSpecification = [
  'all',
  IS_ZONE,
  CURRENT_GEOMETRY_FILTER,
];
export const LINE_CLICK_FILTER: ExpressionSpecification = [
  '!',
  ['any', IS_PATHWAY, IS_ZONE],
];

export function emptyDiffCollection(): FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

/** What a click on a diff feature does. */
export type DiffClickTarget =
  | { kind: 'page'; state: PageState }
  /** The timetable that holds the trip; its route and service are looked up. */
  | { kind: 'trip'; trip_id: string };

/**
 * Where a click on a feature leads. Every side of an added or changed
 * element opens its live page (an old point included); a removed element
 * opens its read-only page.
 */
export function diffClickTarget(props: DiffFeatureProps): DiffClickTarget {
  if (props.state === 'removed') {
    return {
      kind: 'page',
      state: { type: 'removed', table: props.table, key: props.key },
    };
  }
  switch (props.table) {
    case 'stops':
      return { kind: 'page', state: { type: 'stop', stop_id: props.key } };
    case 'pathways':
      return {
        kind: 'page',
        state: { type: 'pathway', pathway_id: props.key },
      };
    case GTFS_TABLES.LOCATIONS_GEOJSON:
      return { kind: 'page', state: { type: 'zone', location_id: props.key } };
    case 'shapes':
      return { kind: 'page', state: { type: 'shape', shape_id: props.key } };
    case 'trips':
      return { kind: 'trip', trip_id: props.key };
  }
}

/**
 * Feature properties as MapLibre hands them back from a query: GeoJSON
 * booleans survive, but anything else is checked rather than trusted.
 */
export function readDiffProps(
  raw: Record<string, unknown> | null | undefined
): DiffFeatureProps | null {
  if (!raw) {
    return null;
  }
  const { table, key, state, side, formatting } = raw;
  if (
    (table !== 'stops' &&
      table !== 'shapes' &&
      table !== 'trips' &&
      table !== 'pathways' &&
      table !== GTFS_TABLES.LOCATIONS_GEOJSON) ||
    typeof key !== 'string' ||
    (state !== 'added' && state !== 'changed' && state !== 'removed') ||
    (side !== 'live' && side !== 'reference' && side !== 'move')
  ) {
    return null;
  }
  return {
    table,
    key,
    state,
    side,
    formatting: formatting === true,
    ...(typeof raw.label === 'string' && { label: raw.label }),
    ...(typeof raw.renamedFrom === 'string' && {
      renamedFrom: raw.renamedFrom,
    }),
  };
}

/** Hit-test layers of the diff. */
export const DIFF_STACKS_LAYER = 'diff-stacks';
export const DIFF_STOPS_CLICK_LAYER = 'diff-stops-clickarea';
export const DIFF_LINES_CLICK_LAYER = 'diff-lines-clickarea';
export const DIFF_PATHWAYS_CLICK_LAYER = 'diff-pathways-clickarea';
export const DIFF_PATHWAY_ICONS_LAYER = 'diff-pathways-icons';
export const DIFF_ZONES_LAYER = 'diff-zones';
export const DIFF_CLICK_LAYERS = [
  DIFF_STACKS_LAYER,
  DIFF_STOPS_CLICK_LAYER,
  DIFF_LINES_CLICK_LAYER,
  DIFF_PATHWAYS_CLICK_LAYER,
  DIFF_ZONES_LAYER,
] as const;
