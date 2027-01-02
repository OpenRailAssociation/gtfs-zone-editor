/**
 * Home with no feed open is what search engines index: it keeps the title of
 * the static page. With a feed open, the title is the crumb trail's.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#state-model
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EditorFeed } from '../src/feed/editor-feed';
import { en } from '../src/i18n/catalog.en';
import { documentTitle } from '../src/modules/breadcrumbs';

const feed = (isOpen: boolean) => ({ isOpen }) as EditorFeed;

describe('document title', () => {
  it('keeps the static page title on home with no feed open', () => {
    const html = readFileSync(
      resolve(import.meta.dirname, '../src/index.html'),
      'utf-8'
    );
    expect(documentTitle(feed(false), [])).toBe(en['app.title']);
    expect(html).toContain(`<title>${en['app.title']}</title>`);
  });

  it('names the app on home with a feed open', () => {
    expect(documentTitle(feed(true), [])).toBe('edit.gtfs.zone');
  });

  it('names the object on an inner page', () => {
    expect(
      documentTitle(feed(true), [
        {
          label: 'Red',
          typeLabel: 'Route',
          pageState: { type: 'route', route_id: 'R1' },
        },
      ])
    ).toBe('Route Red | edit.gtfs.zone');
  });
});
