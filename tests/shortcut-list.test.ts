/**
 * No shortcut runs while a modal is open, except undo and redo in the
 * timetable, which is itself a modal, and only while nothing covers it.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#keyboard-shortcuts
 */

import { describe, expect, it } from 'vitest';
import { editorShortcuts } from '../src/modules/shortcut-list';

const commands = editorShortcuts({
  uiController: { exportGTFS: () => {}, openLoadModal: async () => {} },
});

const modalWith = (selector: string | null) =>
  ({
    querySelector: (asked: string) => (asked === selector ? {} : null),
  }) as unknown as HTMLElement;

const allowedIn = (modal: HTMLElement) =>
  commands.filter((c) => c.allowInModal?.(modal)).map((c) => c.keys);

describe('shortcuts in modals', () => {
  it('keeps undo and redo, and nothing else, in the timetable', () => {
    expect(allowedIn(modalWith('#schedule-view'))).toEqual([
      'ctrl+z',
      'ctrl+shift+z',
    ]);
  });

  it('allows none in any other modal', () => {
    expect(allowedIn(modalWith(null))).toEqual([]);
  });
});
