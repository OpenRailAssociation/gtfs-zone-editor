/**
 * Grouping the fares-large feed's `fare_leg_rules.txt` the way the Fares
 * modal does (from_area_id and to_area_id as list columns) covers every row
 * exactly once and finishes within a generous time budget. The timing is
 * logged so later work on large fare systems can show its effect.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/src/modules/editable-table.ts (`groupRows`)
 */

import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import type { EditorFeed } from '../src/feed/editor-feed';
import {
  groupRows,
  type EditableTableConfig,
} from '../src/modules/editable-table';
import { faresLargeCsvs } from './fares-large-fixture';

const BUDGET_MS = 5_000;

function legRuleRows(): Record<string, unknown>[] {
  const parsed = Papa.parse<Record<string, string>>(
    faresLargeCsvs().fare_leg_rules,
    { header: true, skipEmptyLines: true }
  );
  return parsed.data;
}

describe('fare_leg_rules grouping on a large fare system', () => {
  it('groups every row once within the budget', () => {
    const rows = legRuleRows();
    const config: EditableTableConfig = {
      instanceId: 'perf',
      tableName: 'fare_leg_rules.txt',
      rows,
      columnOverrides: {
        from_area_id: { list: true },
        to_area_id: { list: true },
      },
      deps: { feed: {} as EditorFeed },
    };

    const start = performance.now();
    const groups = groupRows(config);
    const elapsed = performance.now() - start;
    console.log(
      `[fare-leg-grouping-perf] ${rows.length} rows -> ${groups.length} groups in ${elapsed.toFixed(0)} ms`
    );

    expect(groups.flatMap((g) => g.rows)).toHaveLength(rows.length);
    expect(new Set(groups.flatMap((g) => g.rows))).toEqual(new Set(rows));
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});
