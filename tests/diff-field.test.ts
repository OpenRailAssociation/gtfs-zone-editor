/**
 * The diff field piece shows every difference in its state's colour and
 * hides none: a formatting-only change is marked apart (hollow dot, both raw
 * values), an old value is struck under the new one and escaped, an empty
 * one still says so, and a page title's badge names how the entity differs.
 * A revert button shows only in diff mode, and stop_lat / stop_lon revert
 * together; a revert's restored parents list once per entry, by table.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/i18n/messages';
import {
  diffBadge,
  diffDot,
  diffOldValueHtml,
  diffRevertButton,
  groupRevertRefs,
  revertFields,
} from '../src/utils/diff-field';

const diffMode = vi.hoisted(() => ({ on: false }));
vi.mock('../src/modules/page-diff', () => ({
  pageDiffOn: () => diffMode.on,
}));

describe('diffDot', () => {
  it('colours each state with its theme colour', () => {
    expect(diffDot('added', false)).toContain('status-success');
    expect(diffDot('columnAdded', false)).toContain('status-success');
    expect(diffDot('changed', false)).toContain('status-warning');
    expect(diffDot('removed', false)).toContain('status-error');
  });

  it('draws a formatting-only change hollow, with its own tooltip', () => {
    const dot = diffDot('changed', true);
    expect(dot).not.toContain('status-warning');
    expect(dot).toContain('border-warning');
    expect(dot).toContain(t('diff.fieldFormatting'));
  });

  it('says a column is new rather than the field changed', () => {
    expect(diffDot('columnAdded', false)).toContain(t('diff.fieldColumnAdded'));
  });
});

describe('diffOldValueHtml', () => {
  it('strikes the old value and escapes it', () => {
    const html = diffOldValueHtml('<b>Old</b>');
    expect(html).toContain('line-through');
    expect(html).toContain('&lt;b&gt;Old&lt;/b&gt;');
    expect(html).not.toContain('<b>');
  });

  it('names an empty old value instead of striking nothing', () => {
    expect(diffOldValueHtml('')).toContain(t('diff.fieldWasEmpty'));
  });

  it('shows both raw values for a formatting-only change', () => {
    const html = diffOldValueHtml('08:00:00', { now: '8:00:00' });
    expect(html).toContain('08:00:00');
    expect(html).toContain('&rarr; 8:00:00');
  });

  it('puts a rename prefix before the struck id', () => {
    const html = diffOldValueHtml('S1', { prefix: t('diff.fieldRenamedFrom') });
    expect(html.indexOf(t('diff.fieldRenamedFrom'))).toBeLessThan(
      html.indexOf('S1')
    );
  });
});

describe('diffBadge', () => {
  const entry = { formatting: false };

  it('names each kind of entity difference', () => {
    expect(diffBadge({ ...entry, kind: 'added' })).toContain(
      t('diff.badgeAdded')
    );
    expect(diffBadge({ ...entry, kind: 'removed' })).toContain(
      t('diff.badgeRemoved')
    );
    expect(diffBadge({ ...entry, kind: 'changed' })).toContain(
      t('diff.badgeChanged')
    );
    expect(diffBadge({ kind: 'changed', formatting: true })).toContain(
      t('diff.badgeFormatting')
    );
  });

  it('names the old id of a renamed entity', () => {
    expect(
      diffBadge({ ...entry, kind: 'changed', renamedFrom: 'S1' })
    ).toContain(t('diff.badgeRenamed', { id: 'S1' }));
  });
});

describe('revert button', () => {
  afterEach(() => {
    diffMode.on = false;
  });

  it('is absent while diff mode is off', () => {
    expect(diffRevertButton('stops', 'S1', 'stop_name')).toBe('');
    expect(
      diffOldValueHtml('Old', {
        revert: { table: 'stops', key: 'S1', field: 'stop_name' },
      })
    ).not.toContain('data-diff-revert');
  });

  it('ends the old value line with its target in diff mode', () => {
    diffMode.on = true;
    const html = diffOldValueHtml('Old', {
      revert: { table: 'stops', key: 'S"1', field: 'stop_name' },
    });
    expect(html).toContain('data-diff-revert');
    expect(html).toContain('data-table="stops"');
    expect(html).toContain('data-key="S&quot;1"');
    expect(html).toContain('data-fields="stop_name"');
    expect(html.indexOf('data-diff-revert')).toBeGreaterThan(
      html.indexOf('line-through')
    );
  });

  it('reverts a stop location as one pair, under its own title', () => {
    diffMode.on = true;
    expect(revertFields('stops', 'stop_lat')).toEqual([
      'stop_lat',
      'stop_lon',
    ]);
    expect(revertFields('stops', 'stop_lon')).toEqual([
      'stop_lat',
      'stop_lon',
    ]);
    expect(revertFields('stops', 'stop_name')).toEqual(['stop_name']);
    expect(revertFields('shapes', 'shape_pt_lat')).toEqual(['shape_pt_lat']);
    const html = diffRevertButton('stops', 'S1', 'stop_lon');
    expect(html).toContain('data-fields="stop_lat,stop_lon"');
    expect(html).toContain(t('diff.revertLocation'));
  });
});

describe('groupRevertRefs', () => {
  it('groups by table in first-seen order, each key once', () => {
    expect(
      groupRevertRefs([
        { table: 'calendar_dates', key: 'WE,20260101' },
        { table: 'routes', key: 'R1' },
        { table: 'calendar_dates', key: 'WE,20260102' },
        { table: 'calendar_dates', key: 'WE,20260101' },
      ])
    ).toEqual([
      { table: 'calendar_dates', keys: ['WE,20260101', 'WE,20260102'] },
      { table: 'routes', keys: ['R1'] },
    ]);
    expect(groupRevertRefs([])).toEqual([]);
  });
});
