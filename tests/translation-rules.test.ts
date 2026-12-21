// SPDX-FileCopyrightText: MobilityData IO and gtfs-validator contributors
// SPDX-License-Identifier: Apache-2.0
// Ported to TypeScript from the MobilityData GTFS validator, with changes.

/**
 * Translation rules: a translation named by field_value leaves record_id
 * and record_sub_id empty, and one named by record leaves empty the record
 * fields its table is not keyed by, reported as
 * translation_unexpected_value. Cases follow the validator's own tests
 * (TranslationFieldAndReferenceValidatorTest). A translation that does not
 * fit the type of the field it translates is reported on its row as
 * translation_invalid_value, by the same check the translations editor
 * rejects it with. docs/validation-coverage.md maps each code.
 * https://gtfs.org/documentation/schedule/reference/#translationstxt
 */

import { describe, expect, it } from 'vitest';
import { translationUnexpectedValues } from '../src/utils/translation-rules';
import { translationValueProblem } from '../src/utils/translation-value';

type Row = Record<string, string>;
type Keys = { id: string; sub?: string } | null | undefined;

function problems(row: Row, keys: Keys): [string, string][] {
  return translationUnexpectedValues(row, keys).map((p) => [p.code, p.field]);
}

const agencyName = {
  table_name: 'agency',
  field_name: 'agency_name',
  language: 'en',
};

describe('translation_unexpected_value', () => {
  it('reports record_id and record_sub_id next to field_value', () => {
    expect(
      problems(
        { ...agencyName, record_id: 'id', field_value: 'Agency Zero' },
        { id: 'agency_id' }
      )
    ).toEqual([['translation_unexpected_value', 'record_id']]);
    expect(
      problems(
        { ...agencyName, record_sub_id: 'sub_id', field_value: 'Agency Zero' },
        { id: 'agency_id' }
      )
    ).toEqual([['translation_unexpected_value', 'record_sub_id']]);
  });

  it('reports a record_id on feed_info, which has no record key', () => {
    expect(
      problems(
        {
          table_name: 'feed_info',
          field_name: 'feed_publisher_name',
          language: 'en',
          record_id: 'feed-id',
        },
        null
      )
    ).toEqual([['translation_unexpected_value', 'record_id']]);
  });

  it('reports a record_sub_id on a table keyed by one field', () => {
    expect(
      problems(
        { ...agencyName, record_id: 'a', record_sub_id: 'x' },
        { id: 'agency_id' }
      )
    ).toEqual([['translation_unexpected_value', 'record_sub_id']]);
  });

  it('accepts record_id and record_sub_id on stop_times', () => {
    expect(
      problems(
        {
          table_name: 'stop_times',
          field_name: 'stop_headsign',
          record_id: 't1',
          record_sub_id: '1',
        },
        { id: 'trip_id', sub: 'stop_sequence' }
      )
    ).toEqual([]);
  });

  it('checks record fields only once the table and field are known', () => {
    expect(
      problems({ ...agencyName, record_id: 'a', record_sub_id: 'x' }, undefined)
    ).toEqual([]);
  });
});

describe('translation_invalid_value', () => {
  const agencyUrl = {
    table_name: 'agency',
    field_name: 'agency_url',
    language: 'fr',
    field_value: 'https://example.com',
  };

  it('reports a translation that is not a URL on its translation field', () => {
    const problem = translationValueProblem({
      ...agencyUrl,
      translation: 'nope',
    });
    expect(problem?.code).toBe('translation_invalid_value');
    expect(problem?.field).toBe('translation');
    expect(problem?.message).toMatch(/agency_url/);
  });

  it('accepts a URL for a URL field', () => {
    expect(
      translationValueProblem({
        ...agencyUrl,
        translation: 'https://example.fr',
      })
    ).toBeNull();
  });

  it('reports a translation that is not an email for an email field', () => {
    expect(
      translationValueProblem({
        table_name: 'agency',
        field_name: 'agency_email',
        language: 'fr',
        field_value: 'info@example.com',
        translation: 'not an email',
      })?.code
    ).toBe('translation_invalid_value');
  });

  it.each([
    ['agency', 'agency_name'],
    ['stops', 'stop_name'],
    ['routes', 'route_long_name'],
    ['trips', 'trip_headsign'],
    ['stop_times', 'stop_headsign'],
  ])('never reports a translation of free text (%s.%s)', (table, field) => {
    expect(
      translationValueProblem({
        table_name: table,
        field_name: field,
        language: 'fr',
        field_value: 'x',
        translation: 'nope, not a URL @ all #123',
      })
    ).toBeNull();
  });
});
