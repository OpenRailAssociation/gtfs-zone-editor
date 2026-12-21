/**
 * Editing one column of an existing translation row is judged only by the
 * rules that involve that column, so a bad value imported in another column
 * does not block the edit. The bad value is still reported by Check.
 * https://gtfs.org/documentation/schedule/reference/#translationstxt
 */

import { describe, expect, it } from 'vitest';
import { validateTranslationRow } from '../src/modules/translation-matrix';

const badUrl = {
  table_name: 'agency',
  field_name: 'agency_url',
  language: 'fr',
  field_value: 'https://example.com',
  translation: 'nope',
};

describe('validateTranslationRow on an edit', () => {
  it('lets another column change while the translation holds a bad URL', () => {
    expect(
      validateTranslationRow({ ...badUrl, language: 'de' }, ['language'])
    ).toBeNull();
  });

  it('still rejects the bad URL when the translation itself is edited', () => {
    expect(
      validateTranslationRow({ ...badUrl, translation: 'still bad' }, [
        'translation',
      ])
    ).toMatch(/agency_url/);
  });

  it('lets the translation change while record_id and field_value clash', () => {
    expect(
      validateTranslationRow(
        {
          table_name: 'agency',
          field_name: 'agency_name',
          language: 'fr',
          record_id: 'A1',
          field_value: 'Agency',
          translation: 'Agence',
        },
        ['translation']
      )
    ).toBeNull();
  });

  it('rejects an edit that introduces a clash with another column', () => {
    expect(
      validateTranslationRow(
        {
          table_name: 'agency',
          field_name: 'agency_name',
          language: 'fr',
          record_id: 'A1',
          field_value: 'Agency',
          translation: 'Agence',
        },
        ['record_id']
      )
    ).not.toBeNull();
  });

  it('judges the whole row when no edited columns are given', () => {
    expect(validateTranslationRow({ ...badUrl, language: 'de' })).toMatch(
      /agency_url/
    );
  });
});
