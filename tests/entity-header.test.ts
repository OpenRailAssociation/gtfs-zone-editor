/**
 * The entity page header keeps one button order (page tools, then what diff
 * mode offers, then delete), one button style, and names the title before
 * the badges and the badges before the buttons. A disabled button's title
 * sits on a wrapper, since a disabled button gets no pointer events, and ids
 * in attributes are escaped.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { describe, expect, it } from 'vitest';
import {
  deleteButton,
  entityHeader,
  headerButton,
} from '../src/utils/entity-header';

describe('entityHeader', () => {
  it('orders title, badges, tools, diff actions, delete', () => {
    const html = entityHeader({
      remove: deleteButton('gone'),
      diffActions: '<i>revert</i>',
      tools: ['<i>tool</i>'],
      diffBadge: '<i>badge</i>',
      kind: 'Shape',
      titleHtml: 'Title',
    });
    const at = ['Title', 'Shape', 'badge<', 'tool<', 'revert<', 'gone'].map(
      (part) => html.indexOf(part)
    );
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('draws no empty rows', () => {
    expect(entityHeader({ titleHtml: 'Title' }).match(/<div/g)).toHaveLength(2);
  });
});

describe('headerButton', () => {
  it('escapes its data and keeps the hook class', () => {
    const html = headerButton({
      label: 'Go',
      icon: '',
      hook: 'go-btn',
      data: { id: 'A"1', flag: '' },
    });
    expect(html).toContain('data-id="A&quot;1"');
    expect(html).toContain(' data-flag>');
    expect(html).toMatch(/class="btn btn-sm btn-outline [^"]*go-btn"/);
  });

  it('puts the title of a disabled button on a wrapper', () => {
    const on = headerButton({ label: 'Go', icon: '', title: 'Why' });
    expect(on).toMatch(/^<button[^>]* title="Why"/);
    const off = headerButton({
      label: 'Go',
      icon: '',
      title: 'Why',
      disabled: true,
    });
    expect(off).toMatch(/^<span[^>]* title="Why"><button[^>]* disabled>/);
    expect(off.match(/title=/g)).toHaveLength(1);
  });
});
