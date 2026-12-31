/**
 * Nothing begun on one feed is written to the next: a discarded live editor, a
 * closed value menu and a cleared raw grid commit nothing, whatever event or
 * save comes after.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#feed-scoped-caches
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorFeed } from '../src/feed/editor-feed';
import { Editor } from '../src/modules/editor';
import {
  closeInlineMenu,
  discardLiveEditor,
  flushInlineEdits,
  hasLiveEditor,
  openInlineEditor,
  openInlineMenu,
} from '../src/utils/inline-edit';

// Reads the document when imported.
vi.mock('clusterize.js', () => ({ default: class {} }));

/** Enough of an element for an editor and a menu, with working listeners. */
class FakeElement extends EventTarget {
  value = '';
  className = '';
  innerHTML = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  classList = { add: () => {}, remove: () => {} };
  removed = false;
  contains(): boolean {
    return false;
  }
  focus(): void {}
  select(): void {}
  setAttribute(): void {}
  removeAttribute(): void {}
  replaceWith(): void {}
  remove(): void {
    this.removed = true;
  }
  getBoundingClientRect() {
    return { bottom: 0, left: 0, width: 0 };
  }
}

let made: FakeElement[];

beforeEach(() => {
  made = [];
  const doc = Object.assign(new EventTarget(), {
    querySelector: () => null,
    createElement: () => {
      const el = new FakeElement();
      made.push(el);
      return el;
    },
    body: { appendChild: () => {} },
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { scrollX: 0, scrollY: 0 });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  discardLiveEditor();
  closeInlineMenu();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const span = () => new FakeElement() as unknown as HTMLElement;

describe('the live inline editor', () => {
  function type(text: string) {
    const onCommit = vi.fn();
    openInlineEditor(span(), { value: 'old', onCommit });
    const input = made[0];
    input.value = text;
    return { input, onCommit };
  }

  it('commits on the flush a navigation runs', async () => {
    const { onCommit } = type('typed');
    await flushInlineEdits();
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('typed');
  });

  it('commits nothing once discarded', async () => {
    const { input, onCommit } = type('typed');
    discardLiveEditor();
    expect(hasLiveEditor()).toBe(false);

    await flushInlineEdits();
    input.dispatchEvent(new Event('blur'));
    document.dispatchEvent(new Event('click'));
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('the value menu', () => {
  it('closes without picking', () => {
    const onPick = vi.fn();
    openInlineMenu(span(), {
      title: 'Mode',
      options: [
        { value: '0', label: 'Tram' },
        { value: '3', label: 'Bus' },
      ],
      currentValue: '0',
      onPick,
    });
    closeInlineMenu();
    expect(made[0].removed).toBe(true);
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('the raw grid', () => {
  function gridWithPendingCell() {
    const apply = vi.fn((_ops: unknown[]) => Promise.resolve(true));
    const editor = new Editor();
    Object.assign(editor, {
      feed: { apply } as unknown as EditorFeed,
      currentFile: 'stops.txt',
      tableData: [{ stop_id: 'S1', stop_name: 'Old' }],
    });
    const input = new FakeElement();
    input.dataset = { row: '0', col: 'stop_name' };
    input.value = 'Typed';
    editor.updateTableCell(input as unknown as HTMLInputElement, false);
    return { editor, apply, input };
  }

  it('saves a cell still being typed in when asked to', async () => {
    const { editor, apply } = gridWithPendingCell();
    await editor.saveCurrentFileChanges();
    expect(apply).toHaveBeenCalledOnce();
  });

  it('saves nothing once cleared, even with the next feed open in it', async () => {
    const { editor, apply, input } = gridWithPendingCell();
    editor.clearEditor();
    editor.updateTableCell(input as unknown as HTMLInputElement, true);

    Object.assign(editor, {
      currentFile: 'stops.txt',
      tableData: [{ stop_id: 'S1', stop_name: 'Other feed' }],
    });
    await editor.saveCurrentFileChanges();
    await editor.closeEditor();
    expect(apply).not.toHaveBeenCalled();
  });
});
