/**
 * Patch system: every patch kind the log can hold gets its own description,
 * so the edit toast, the undo/redo toasts and the history list never fall back
 * to the "unknown change" label for a recorded patch.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#patch-system
 */

import { describe, expect, it } from 'vitest';
import { batch, updateOp } from '../src/feed/patch-build';
import { humanLabel } from '../src/utils/patch-label';
import { t } from '../src/i18n/messages';
import type { FeedPatch } from '../src/types/patch';

/** One sample per patch op; the record type makes a new op fail to compile. */
const SAMPLES: { [K in FeedPatch['op']]: FeedPatch & { op: K } } = {
  insert: {
    op: 'insert',
    source: { table: 'stops', id: 'S1' },
    forward: { record: { stop_id: 'S1', stop_name: 'One' } },
    inverse: { id: 'S1' },
  },
  update: {
    op: 'update',
    source: { table: 'stops', id: 'S1', col: 'stop_name' },
    forward: { changes: { stop_name: 'Uno' } },
    inverse: { changes: { stop_name: 'One' } },
  },
  delete: {
    op: 'delete',
    source: { table: 'stops', id: 'S1' },
    forward: { id: 'S1' },
    inverse: { record: { stop_id: 'S1', stop_name: 'One' } },
  },
  batch: { op: 'batch', ops: [] },
  file: { op: 'file', name: 'notes.txt', before: 'a', after: 'b' },
};

describe('humanLabel', () => {
  it.each(Object.values(SAMPLES))('describes a $op patch', (patch) => {
    const label = humanLabel(patch);
    expect(label).not.toBe(t('patch.unknown'));
    expect(label).not.toBe('');
  });

  it('names the file of a file patch', () => {
    expect(humanLabel(SAMPLES.file)).toContain('notes.txt');
  });

  it('keeps the label given for a single op', () => {
    const before = { stop_id: 'S1', stop_name: 'One' };
    const op = updateOp('stops', before, { ...before, stop_name: 'Uno' })!;
    expect(humanLabel(batch([op], 'Revert stop_name of S1')!)).toBe(
      'Revert stop_name of S1'
    );
    expect(batch([op])).toBe(op);
  });
});
