/**
 * A GTFS file name opens the file in Files over the current page, then has an
 * icon for its GTFS reference section. A file Files does not list has the
 * icon alone, a file the spec does not define has no icon, and names in a
 * message link while its column names do not.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/adr/0001-diff-mode.md
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { tHtml } from '../src/i18n/messages';
import { getPageStateManager } from '../src/modules/page-state-manager';
import {
  fileLink,
  fileReferenceIcon,
  installFileLinks,
  linkFileNames,
} from '../src/utils/file-link';

const REFERENCE = 'https://gtfs.org/documentation/schedule/reference/';

beforeAll(async () => {
  vi.stubGlobal('document', {
    addEventListener: () => {},
    querySelectorAll: () => [],
  });
  let load = () => {};
  installFileLinks({
    feed: {
      onEdit: () => () => {},
      onFeedReplaced: (fn) => {
        load = fn;
        return () => {};
      },
    },
    listedFiles: () => Promise.resolve(new Set(['stops.txt', 'notes.md'])),
  });
  load();
  await vi.waitFor(() =>
    expect(fileLink('stops.txt')).toContain('data-open-file')
  );
});

describe('fileLink', () => {
  it('opens the file over the current page, diff mode kept', () => {
    const manager = getPageStateManager();
    manager.setFeedParams({ diff: '1' }, false);
    manager.adoptState({ type: 'stop', stop_id: 'S1' });
    const html = fileLink('stops.txt');
    const href = /href="#([^"]*)"/.exec(html)![1].replace(/&amp;/g, '&');
    const params = new URLSearchParams(href);
    expect(params.get('stop')).toBe('S1');
    expect(params.get('modal')).toBe('files');
    expect(params.get('modal_table')).toBe('stops.txt');
    expect(params.get('diff')).toBe('1');
    expect(html).toContain(`${REFERENCE}#stopstxt`);
  });

  it('opens on the changed rows only when asked', () => {
    expect(fileLink('stops.txt')).not.toContain('modal_changed');
    const html = fileLink('stops.txt', true);
    expect(html).toContain('modal_changed=1');
    expect(html).toContain('data-changed-rows');
  });

  it('keeps the icon alone for a file not in the feed', () => {
    const html = fileLink('fare_rules.txt');
    expect(html).not.toContain('data-open-file');
    expect(html).toContain(`${REFERENCE}#fare_rulestxt`);
  });

  it('has no icon for a file the spec does not define', () => {
    expect(fileReferenceIcon('notes.md')).toBe('');
    expect(fileLink('notes.md')).toContain('data-open-file="notes.md"');
  });
});

describe('linkFileNames', () => {
  it('links the file and leaves the column', () => {
    const html = linkFileNames(
      tHtml('issues.badRefField', { file: 'stops.txt', field: 'level_id' })
    );
    expect(html).toContain('data-open-file="stops.txt"');
    expect(html).toContain('<code class="gtfs-name">level_id</code>');
  });
});
