/**
 * A translation checked against the type of the field it translates, so a
 * URL field takes only URLs. The translations editor and Check both read it,
 * so a row one rejects the other reports.
 */

import { GTFS_FIELD_SPECS } from '../types/gtfs';
import { extensionFieldSpec } from './extension-fields';
import type { RuleProblem } from './issue-codes';
import { validateFieldValue } from './spec-field-edit';
import { t } from '../i18n/messages';

function str(value: unknown): string {
  return value === undefined || value === null ? '' : String(value);
}

/**
 * Why the row's translation does not fit its field's type, or null. A row
 * without table_name, field_name or translation is the other checks'.
 */
export function translationTypeError(
  row: Record<string, unknown>
): string | null {
  const tableName = str(row.table_name).trim();
  const field = str(row.field_name).trim();
  const value = str(row.translation).trim();
  if (tableName === '' || field === '' || value === '') {
    return null;
  }
  const file = `${tableName}.txt`;
  const spec = GTFS_FIELD_SPECS[file]?.[field] ?? extensionFieldSpec(field);
  const error = validateFieldValue(file, field, spec, value);
  return error ? t('value.fieldError', { field, message: error }) : null;
}

/** The type error as a Check problem on the row's translation field. */
export function translationValueProblem(
  row: Record<string, unknown>
): RuleProblem | null {
  const message = translationTypeError(row);
  return message
    ? { code: 'translation_invalid_value', field: 'translation', message }
    : null;
}
