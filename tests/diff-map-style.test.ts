/**
 * Diff map layers: each state paints in its own colour, in a casing that stands
 * out from every basemap, and has its own sign; a stop is its own mark; a
 * formatting-only change is thin and hollow; every feature lands in exactly one of
 * the old, current and move layers, with a changed element's reference
 * geometry in the old one and a removed element's in the current one; a
 * click opens the live page of an added or changed stop, shape, trip, pathway or zone from
 * any of its sides, and the read-only page of a removed one. A label's
 * image id names its state and text, labels without text draw nothing, and
 * colliding labels place removed, changed, added, then formatting-only.
 * With an object open its own marks and those that are part of it stay at
 * full strength and the others fade; a page without marks fades nothing.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { describe, expect, it } from 'vitest';
import type { ExpressionSpecification } from 'maplibre-gl';
import {
  diffOwner,
  type DiffFeatureProps,
  type DiffGeometry,
} from '../src/feed/diff-geometry';
import { STOP_KIND } from 'gtfs-zone-web-common/gtfs/stop-markers';
import {
  contrastRatio,
  MARK_CONTRAST,
} from 'gtfs-zone-web-common/marks/contrast';
import {
  FADED,
  GROUNDS,
  PAPER,
  type MapGround,
} from 'gtfs-zone-web-common/marks/tokens';
import type { PageLocation } from '../src/types/page-state';
import {
  CURRENT_GEOMETRY_FILTER,
  DIFF_CASING_WIDTH,
  DIFF_LINE_WIDTH,
  MOVE_FILTER,
  LABEL_FILTER,
  LABEL_IMAGE_EXPRESSION,
  LABEL_SORT_KEY,
  OLD_GEOMETRY_FILTER,
  diffCasingExpression,
  diffClickTarget,
  diffColorExpression,
  diffFocus,
  diffLabelImageId,
  diffLabelImages,
  diffLines,
  diffMarkImage,
  diffOldMarkImage,
  diffOpacityExpression,
  diffSignImage,
  readDiffProps,
} from '../src/utils/diff-map-style';

/** Evaluates the expression operators the diff layers use. */
function evaluate(expr: unknown, props: DiffFeatureProps, zoom = 0): unknown {
  if (!Array.isArray(expr)) {
    return expr;
  }
  const [op, ...args] = expr as [string, ...unknown[]];
  const at = (i: number): unknown => evaluate(args[i], props, zoom);
  switch (op) {
    case 'get':
      return (props as unknown as Record<string, unknown>)[args[0] as string];
    case 'has':
      return (
        (props as unknown as Record<string, unknown>)[args[0] as string] !==
        undefined
      );
    case 'concat':
      return args.map((_, i) => String(at(i))).join('');
    case '==':
      return at(0) === at(1);
    case 'in':
      return String(at(1)).includes(String(at(0)));
    case 'coalesce':
      return at(0) ?? at(1);
    case '*':
      return (at(0) as number) * (at(1) as number);
    case '!=':
      return at(0) !== at(1);
    case 'all':
      return args.every((_, i) => at(i) === true);
    case 'any':
      return args.some((_, i) => at(i) === true);
    case 'case': {
      for (let i = 0; i + 1 < args.length; i += 2) {
        if (at(i) === true) {
          return at(i + 1);
        }
      }
      return at(args.length - 1);
    }
    case 'match': {
      const input = at(0);
      for (let i = 1; i + 1 < args.length; i += 2) {
        if (args[i] === input) {
          return at(i + 1);
        }
      }
      return at(args.length - 1);
    }
    case 'step': {
      let value = at(1);
      for (let i = 2; i + 1 < args.length; i += 2) {
        value = zoom >= (args[i] as number) ? at(i + 1) : value;
      }
      return value;
    }
    default:
      throw new Error(`unsupported operator ${op}`);
  }
}

const none = () => ({ type: 'FeatureCollection' as const, features: [] });
const EMPTY: DiffGeometry = {
  stops: none(),
  shapes: none(),
  stopLists: none(),
  pathways: none(),
  spots: none(),
  stacks: none(),
  zones: none(),
};

function props(over: Partial<DiffFeatureProps> = {}): DiffFeatureProps {
  return {
    table: 'stops',
    key: 'S1',
    state: 'changed',
    side: 'live',
    formatting: false,
    ...over,
  };
}

/** The light theme's, as hex. */
const COLORS = { added: '#00d390', changed: '#fcb700', removed: '#ff627d' };
const STATES = ['added', 'changed', 'removed'] as const;
const GROUND_IDS = Object.keys(GROUNDS) as MapGround[];

describe('diff colours', () => {
  it('paints each state in its own colour', () => {
    const expr = diffColorExpression(COLORS);
    for (const state of ['added', 'changed', 'removed'] as const) {
      expect(evaluate(expr, props({ state }))).toBe(COLORS[state]);
    }
  });

  it('draws a formatting-only change thinner, at full strength', () => {
    const width = (formatting: boolean) =>
      evaluate(DIFF_LINE_WIDTH, props({ formatting })) as number;
    expect(width(true)).toBeLessThan(width(false));
    expect(
      evaluate(diffOpacityExpression(1), props({ formatting: true }))
    ).toBe(1);
  });

  it.each(GROUND_IDS)('puts every line in a casing that holds on %s', (on) => {
    const { ref } = GROUNDS[on];
    for (const state of STATES) {
      const core = COLORS[state];
      const casing = evaluate(
        diffCasingExpression(COLORS, on),
        props({ state })
      ) as string;
      expect(
        Math.max(contrastRatio(core, ref), contrastRatio(casing, ref))
      ).toBeGreaterThanOrEqual(MARK_CONTRAST);
    }
    expect(evaluate(DIFF_CASING_WIDTH, props())).toBeGreaterThan(
      evaluate(DIFF_LINE_WIDTH, props()) as number
    );
  });
});

describe('diff marks', () => {
  const image = (over: Partial<DiffFeatureProps>, zoom = 18) =>
    evaluate(diffMarkImage(COLORS, 'light'), props(over), zoom) as string;

  it.each([
    [STOP_KIND.stop, 'stop'],
    [STOP_KIND.station, 'station'],
    [STOP_KIND.platform, 'stop'],
    [STOP_KIND.entrance, 'entrance'],
    [STOP_KIND.node, 'node'],
    [STOP_KIND.boardingArea, 'boarding'],
  ] as const)('draws a stop of kind %s as its own mark, %s', (kind, role) => {
    for (const state of STATES) {
      const id = image({ kind, state });
      expect(id).toContain(`|${role}|`);
      expect(id).toContain(COLORS[state]);
    }
  });

  it('leaves the inside of a formatting-only change paper', () => {
    const id = image({ kind: STOP_KIND.stop, formatting: true });
    expect(id).toContain(PAPER);
    expect(id).not.toContain(COLORS.changed);
  });

  it('gives each state a sign of its own, and the old place none', () => {
    const signs = STATES.map((state) =>
      evaluate(diffSignImage('dark'), props({ state }))
    );
    expect(new Set(signs).size).toBe(STATES.length);
    expect(
      evaluate(diffOldMarkImage(COLORS, 'dark'), props({ side: 'reference' }))
    ).toContain('|unlocated|');
  });
});

describe('diff focus', () => {
  const opacity = (page: PageLocation, over: Partial<DiffFeatureProps>) =>
    evaluate(diffOpacityExpression(1, diffFocus(page)), props(over));
  const owners = JSON.stringify([diffOwner('stops', 'ST"1')]);

  it('keeps the marks of the open object and fades the others', () => {
    const page = { type: 'stop', stop_id: 'S1' } as const;
    expect(opacity(page, { key: 'S1' })).toBe(1);
    expect(opacity(page, { key: 'S11' })).toBe(FADED);
    expect(opacity(page, { table: 'shapes', key: 'S1' })).toBe(FADED);
  });

  it('keeps what is part of the open object', () => {
    expect(opacity({ type: 'stop', stop_id: 'ST"1' }, { owners })).toBe(1);
    expect(opacity({ type: 'stop', stop_id: '1' }, { owners })).toBe(FADED);
  });

  it('follows a removed page, and fades nothing without an object', () => {
    const removed = { type: 'removed', table: 'stops', key: 'S1' } as const;
    expect(opacity(removed, {})).toBe(1);
    expect(opacity(removed, { key: 'S2' })).toBe(FADED);
    for (const page of [
      { type: 'home' },
      { type: 'agency', agency_id: 'S2' },
      { type: 'service', service_id: 'S2' },
    ] as const) {
      expect(opacity(page, {})).toBe(1);
    }
  });
});

describe('diff layer filters', () => {
  const layerOf = (p: DiffFeatureProps): string[] =>
    (
      [
        ['old', OLD_GEOMETRY_FILTER],
        ['current', CURRENT_GEOMETRY_FILTER],
        ['move', MOVE_FILTER],
      ] as [string, ExpressionSpecification][]
    )
      .filter(([, f]) => evaluate(f, p) === true)
      .map(([name]) => name);

  it.each([
    ['added', 'live', 'current'],
    ['changed', 'live', 'current'],
    ['changed', 'reference', 'old'],
    ['changed', 'move', 'move'],
    ['removed', 'reference', 'current'],
  ] as const)('%s %s goes in the %s layer only', (state, side, layer) => {
    expect(layerOf(props({ state, side }))).toEqual([layer]);
  });
});

describe('diff click targets', () => {
  it('opens the live stop page from either point of a moved stop', () => {
    for (const side of ['live', 'reference', 'move'] as const) {
      expect(diffClickTarget(props({ side }))).toEqual({
        kind: 'page',
        state: { type: 'stop', stop_id: 'S1' },
      });
    }
  });

  it('opens the shape page and the trip timetable', () => {
    expect(
      diffClickTarget(props({ table: 'shapes', key: 'SH1', state: 'added' }))
    ).toEqual({ kind: 'page', state: { type: 'shape', shape_id: 'SH1' } });
    expect(diffClickTarget(props({ table: 'trips', key: 'T1' }))).toEqual({
      kind: 'trip',
      trip_id: 'T1',
    });
  });

  it('opens the pathway and the zone page', () => {
    expect(diffClickTarget(props({ table: 'pathways', key: 'P1' }))).toEqual({
      kind: 'page',
      state: { type: 'pathway', pathway_id: 'P1' },
    });
    expect(
      diffClickTarget(props({ table: 'locations.geojson', key: 'Z1' }))
    ).toEqual({ kind: 'page', state: { type: 'zone', location_id: 'Z1' } });
  });

  it('opens a removed element on its read-only page', () => {
    expect(
      diffClickTarget(
        props({
          table: 'shapes',
          key: 'SH9',
          state: 'removed',
          side: 'reference',
        })
      )
    ).toEqual({
      kind: 'page',
      state: { type: 'removed', table: 'shapes', key: 'SH9' },
    });
  });
});

describe('diff feature properties', () => {
  it('reads back what the worker wrote', () => {
    const p = props({ renamedFrom: 'S0', formatting: true, label: 'One' });
    expect(readDiffProps({ ...p })).toEqual(p);
  });

  it('rejects a feature that is not a diff feature', () => {
    expect(readDiffProps({ stop_id: 'S1' })).toBeNull();
    expect(readDiffProps(null)).toBeNull();
    expect(readDiffProps({ ...props(), state: 'unchanged' })).toBeNull();
  });
});

describe('diff lines', () => {
  it('draws shapes and stop lists together', () => {
    const line = (key: string, table: DiffFeatureProps['table']) => ({
      type: 'Feature' as const,
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
      properties: props({ table, key }),
    });
    const geometry: DiffGeometry = {
      ...EMPTY,
      shapes: { type: 'FeatureCollection', features: [line('SH1', 'shapes')] },
      stopLists: {
        type: 'FeatureCollection',
        features: [line('T1', 'trips')],
      },
    };
    expect(diffLines(geometry).features.map((f) => f.properties.key)).toEqual([
      'SH1',
      'T1',
    ]);
  });
});

describe('diff labels', () => {
  it('names the image of a label by its state and text', () => {
    const p = props({ state: 'removed', label: 'A -> B' });
    expect(evaluate(LABEL_IMAGE_EXPRESSION, p)).toBe(
      diffLabelImageId('removed', 'A -> B')
    );
    expect(diffLabelImageId('added', 'X')).not.toBe(
      diffLabelImageId('changed', 'X')
    );
  });

  it('draws only labelled features', () => {
    expect(evaluate(LABEL_FILTER, props({ label: 'One' }))).toBe(true);
    expect(evaluate(LABEL_FILTER, props())).toBe(false);
  });

  it('places removed, then changed, then added, then formatting-only', () => {
    const rank = (over: Partial<DiffFeatureProps>) =>
      evaluate(LABEL_SORT_KEY, props(over)) as number;
    const ranks = [
      rank({ state: 'removed' }),
      rank({ state: 'changed' }),
      rank({ state: 'added' }),
      rank({ state: 'changed', formatting: true }),
    ];
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(new Set(ranks).size).toBe(4);
  });

  it('lists each distinct label image once', () => {
    const point = (over: Partial<DiffFeatureProps>) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [0, 0] },
      properties: props(over),
    });
    const geometry: DiffGeometry = {
      ...EMPTY,
      stops: {
        type: 'FeatureCollection',
        features: [
          point({ key: 'S1', label: 'One' }),
          point({ key: 'S2', label: 'One' }),
          point({ key: 'S3', label: 'One', state: 'added' }),
          point({ key: 'S1', side: 'reference' }),
        ],
      },
    };
    expect([...diffLabelImages(geometry).keys()].sort()).toEqual(
      [
        diffLabelImageId('added', 'One'),
        diffLabelImageId('changed', 'One'),
      ].sort()
    );
  });
});
