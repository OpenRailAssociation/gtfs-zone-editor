/**
 * Pure styling and click rules for the diff map layers (ADR 0001): one
 * colour and one sign per state, the old geometry of a changed element under
 * its new one, formatting-only changes drawn thin and hollow, and what a click
 * on a feature opens. The marks are those of web-common's `marks/`.
 */

import type { ExpressionSpecification } from 'maplibre-gl';
import {
  signImageId,
  stopImageId,
} from 'gtfs-zone-web-common/map/stop-marker-style';
import {
  STOP_KIND,
  type StopKind,
} from 'gtfs-zone-web-common/gtfs/stop-markers';
import { casingFor } from 'gtfs-zone-web-common/marks/contrast';
import {
  CASING_PX,
  DIAGRAM_ICON_PX,
  FADED,
  GRID,
  HIT_PX,
  OVERLAY,
  PAPER,
  PATHWAY_ICON_PX,
  SPOT_FRAME,
  STACK_AWAY,
  type MapGround,
} from 'gtfs-zone-web-common/marks/tokens';
import { spotPixels } from 'gtfs-zone-web-common/gtfs/station/places';
import { pathwayWidth } from 'gtfs-zone-web-common/marks/shapes';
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
import { stopMarkPx, stopRole } from 'gtfs-zone-web-common/gtfs/stop-mark';

export type DiffColors = Readonly<Record<DiffKind, string>>;

const STATES: readonly DiffKind[] = ['added', 'changed', 'removed'];

const expr = (parts: unknown[]): ExpressionSpecification =>
  parts as unknown as ExpressionSpecification;

/** A value per state of a feature. */
const byState = (value: (state: DiffKind) => unknown): unknown[] => [
  'match',
  ['get', 'state'],
  ...STATES.filter((state) => state !== 'changed').flatMap((state) => [
    state,
    value(state),
  ]),
  value('changed'),
];

const IS_PATHWAY: ExpressionSpecification = [
  '==',
  ['get', 'table'],
  'pathways',
];
const IS_FORMATTING = ['==', ['get', 'formatting'], true];

/** Paint colour of a feature by its `state`. */
export const diffColorExpression = (
  colors: DiffColors
): ExpressionSpecification => expr(byState((state) => colors[state]));

/** The colour of the casing around it. */
export const diffCasingExpression = (
  colors: DiffColors,
  ground: MapGround
): ExpressionSpecification =>
  expr(byState((state) => casingFor(colors[state], ground)));

/** Width of a line and, with `extra`, of its casing: a real change is wide. */
const lineWidth = (extra: number): ExpressionSpecification =>
  expr([
    'case',
    IS_FORMATTING,
    OVERLAY.slightLine + extra,
    OVERLAY.line + extra,
  ]);
export const DIFF_LINE_WIDTH = lineWidth(0);
export const DIFF_CASING_WIDTH = lineWidth(CASING_PX);

const KIND = ['get', 'kind'];
const KINDS = Object.values(STOP_KIND);
const MARK_ZOOMS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19];

/** A value per kind of stop. */
const byKind = (value: (kind: StopKind) => unknown): unknown[] => [
  'match',
  KIND,
  ...KINDS.filter((kind) => kind !== STOP_KIND.stop).flatMap((kind) => [
    kind,
    value(kind),
  ]),
  value(STOP_KIND.stop),
];

/** A value of a mark's diameter in px, by kind and zoom. */
const bySize = (value: (px: number) => unknown): ExpressionSpecification =>
  expr([
    'interpolate',
    ['linear'],
    ['zoom'],
    ...MARK_ZOOMS.flatMap((zoom) => [
      zoom,
      byKind((kind) => value(stopMarkPx(kind, zoom))),
    ]),
  ]);

/** The `icon-size` of a stop's mark. */
export const DIFF_MARK_SIZE = bySize((px) => px / GRID);

/** Radius of its click area. */
export const DIFF_MARK_HIT = bySize((px) => Math.max(px, HIT_PX) / 2);

/**
 * A stop's own mark with its inside in the state's colour, or in paper where
 * only the formatting differs.
 */
export function diffMarkImage(
  colors: DiffColors,
  ground: MapGround
): ExpressionSpecification {
  const image = (kind: StopKind, zoom: number) => {
    const role = stopRole(kind);
    const size = zoom >= (role === 'station' ? 13 : 17) ? 'large' : 'small';
    const id = (fill: string) => stopImageId(ground, role, size, { fill });
    return ['case', IS_FORMATTING, id(PAPER), byState((s) => id(colors[s]))];
  };
  const at = (zoom: number) => byKind((kind) => image(kind, zoom));
  return expr(['step', ['zoom'], at(0), 13, at(13), 17, at(17)]);
}

/** The place a changed stop was at: dashed, in the same colour. */
export const diffOldMarkImage = (
  colors: DiffColors,
  ground: MapGround
): ExpressionSpecification =>
  expr(
    byState((state) =>
      stopImageId(ground, 'unlocated', 'large', { fill: colors[state] })
    )
  );
export const DIFF_OLD_MARK_SIZE = OVERLAY.oldStop / GRID;

/** The sign that says the state without the colour. */
export const diffSignImage = (ground: MapGround): ExpressionSpecification =>
  expr(byState((state) => signImageId(ground, state)));

/** The `icon-size` of a sign of `px`. */
export const signSize = (px: number): number => px / GRID;

export const DIFF_LINE_SIGN_PX = OVERLAY.lineSign;
export const DIFF_STOP_SIGN_PX = OVERLAY.stopSign;

/** An `icon-offset` in px on the screen for a sign of `px`. */
export const signOffset = (x: number, y: number, px: number): unknown[] => [
  'literal',
  [x / signSize(px), y / signSize(px)],
];

/** At the upper right of a stop's mark. */
export const DIFF_STOP_SIGN_OFFSET = bySize((px) => {
  const away = px * OVERLAY.stopSignAway.share + OVERLAY.stopSignAway.more;
  return signOffset(away, -away, DIFF_STOP_SIGN_PX);
});
/** A label is right of the mark and its sign. */
export const DIFF_STOP_LABEL_OFFSET = bySize((px) => [
  'literal',
  [px * 0.35 + 14, 0],
]);

const stackSignOffset = (away: number): unknown[] =>
  signOffset(
    away + OVERLAY.stackSignAway.x,
    -away - OVERLAY.stackSignAway.y,
    DIFF_STOP_SIGN_PX
  );

/** At the upper right of a station's number badge, which has an offset itself. */
export const DIFF_STACK_SIGN_OFFSET = expr([
  'case',
  ['in', ['concat', '"', ['get', 'station_id'], '"'], ['get', 'stop_ids']],
  stackSignOffset(STACK_AWAY.station),
  stackSignOffset(STACK_AWAY.stop),
]);

/** Beside the icon of a pathway. */
export const DIFF_PATHWAY_SIGN_OFFSET = expr(
  signOffset(OVERLAY.lineSignAway, -OVERLAY.lineSignAway, DIFF_LINE_SIGN_PX)
);

/** How far the frame of an icon in its place reaches: less for formatting. */
export const DIFF_SPOT_FRAME = expr([
  'case',
  IS_FORMATTING,
  SPOT_FRAME.slight,
  SPOT_FRAME.normal,
]);

/** Grows with the icon, so that its offset does as well. */
export const DIFF_SPOT_SIGN_SIZE = expr([
  'interpolate',
  ['linear'],
  ['zoom'],
  ...PATHWAY_ICON_PX.flatMap(([zoom, px]) => [
    zoom,
    (signSize(DIFF_LINE_SIGN_PX) * px) / DIAGRAM_ICON_PX,
  ]),
]);

/** Between the icon of a pathway and its label below it. */
const SPOT_LABEL_AWAY = 7;

/** The icons in their places, each with where its sign and its label go. */
export function diffSpots({ spots }: DiffGeometry): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: spots.features.map(({ properties, ...feature }) => {
      const { x: right = 0, y: down = 0, count } = properties;
      const { x, y } = spotPixels({ x: right, y: down });
      const more = spotPixels({ x: (pathwayWidth(count) - GRID) / 2, y: 0 }).x;
      const size = signSize(DIFF_LINE_SIGN_PX);
      return {
        ...feature,
        properties: {
          ...properties,
          sign_offset: [
            (x + more + OVERLAY.lineSignAway) / size,
            (y - OVERLAY.lineSignAway) / size,
          ],
          label_offset: [x, y + DIAGRAM_ICON_PX + SPOT_LABEL_AWAY],
        },
      };
    }),
  };
}

export const offsetIn = (name: string): ExpressionSpecification =>
  expr(['array', 'number', 2, ['get', name]]);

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

/** `full`, faded for a mark that is not part of `focus`. */
export function diffOpacityExpression(
  full: number,
  focus: DiffFocus | null = null
): ExpressionSpecification | number {
  if (!focus) {
    return full;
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
    full,
    full * FADED,
  ];
}

/**
 * The old geometry of a changed element, drawn dashed under the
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
    ...geometry.spots.features,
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

const IS_ZONE: ExpressionSpecification = [
  '==',
  ['get', 'table'],
  GTFS_TABLES.LOCATIONS_GEOJSON,
];

/** What each click layer over the lines holds; a zone counts all over. */
export const PATHWAY_CLICK_FILTER = IS_PATHWAY;
export const PATHWAY_MARK_FILTER: ExpressionSpecification = [
  'all',
  IS_PATHWAY,
  CURRENT_GEOMETRY_FILTER,
];
export const LINE_SIGN_FILTER: ExpressionSpecification = [
  'all',
  ['!', IS_PATHWAY],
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

/** What a mark of a removed row opens. */
export const removedProps = (
  row: Pick<DiffFeatureProps, 'table' | 'key'>
): DiffFeatureProps => ({
  table: row.table,
  key: row.key,
  state: 'removed',
  side: 'reference',
  formatting: false,
});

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
export const DIFF_SPOTS_LAYER = 'diff-spots';
export const DIFF_STOPS_CLICK_LAYER = 'diff-stops-clickarea';
export const DIFF_LINES_CLICK_LAYER = 'diff-lines-clickarea';
export const DIFF_PATHWAYS_CLICK_LAYER = 'diff-pathways-clickarea';
export const DIFF_PATHWAY_ICONS_LAYER = 'diff-pathways-icons';
export const DIFF_ZONES_LAYER = 'diff-zones';
export const DIFF_CLICK_LAYERS = [
  DIFF_STACKS_LAYER,
  DIFF_SPOTS_LAYER,
  DIFF_STOPS_CLICK_LAYER,
  DIFF_LINES_CLICK_LAYER,
  DIFF_PATHWAYS_CLICK_LAYER,
  DIFF_ZONES_LAYER,
] as const;
