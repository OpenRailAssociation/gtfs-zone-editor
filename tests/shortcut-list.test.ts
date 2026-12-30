/**
 * Undo and redo are the only shortcuts that run while a modal is open, and
 * they leave text fields to the browser's own undo, but run from a select.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#keyboard-shortcuts
 */

import { expect, it } from 'vitest';
import { editorShortcuts } from '../src/modules/shortcut-list';

it('allows undo and redo, and nothing else, in a modal', () => {
  const commands = editorShortcuts({
    uiController: { exportGTFS: () => {}, openLoadModal: async () => {} },
  });
  const allowed = commands.filter((c) => c.allowInModal?.({} as HTMLElement));
  expect(allowed.map((c) => c.keys)).toEqual(['ctrl+z', 'ctrl+shift+z']);
  expect(allowed.some((c) => c.allowInInputFields)).toBe(false);
  expect(commands.filter((c) => c.allowInSelect)).toEqual(allowed);
});
