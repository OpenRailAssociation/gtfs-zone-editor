/**
 * A transfer's stop is told apart from others of its name: its description
 * when that adds something, else its platform code, else its level. Its id
 * shows once, linked to the stop, and feed values are escaped. A connection holds the
 * stop-to-stop transfers between its two stops in both directions, and never
 * the in-seat types 4 and 5, which join trips.
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/gtfs-implementation-status.md
 */

import { describe, expect, it } from 'vitest';
import { t } from '../src/i18n/messages';
import {
  isConnectionTransfer,
  stopDetail,
  transferStopLabel,
} from '../src/utils/transfer-stops';

const airport = { stop_id: '70047', stop_name: 'Airport' };

describe('stopDetail', () => {
  it('prefers the description over the platform code and the level', () => {
    const stop = {
      ...airport,
      stop_desc: 'Airport - Blue Line - Bowdoin',
      platform_code: '2',
    };
    expect(stopDetail(stop, 'Platforms')).toBe('Airport - Blue Line - Bowdoin');
  });

  it('skips a description that only repeats the name', () => {
    const stop = { ...airport, stop_desc: ' Airport ', platform_code: '2' };
    expect(stopDetail(stop, 'Platforms')).toBe(
      t('transfers.platform', { code: '2' })
    );
  });

  it('falls back to the level, then to nothing', () => {
    expect(stopDetail(airport, 'Platforms')).toBe('Platforms');
    expect(stopDetail(airport)).toBe('');
  });
});

describe('transferStopLabel', () => {
  it('shows the id of a stop without a name once', () => {
    const html = transferStopLabel({ stop_id: '70047' }, '');
    expect(html.split('>70047<')).toHaveLength(2);
  });

  it('puts the id, as a link to the stop, and the detail under the name', () => {
    expect(transferStopLabel(airport, 'Blue Line')).toContain(
      'href="#stop=70047">70047</a> · Blue Line'
    );
  });

  it('escapes feed values', () => {
    const html = transferStopLabel(
      { stop_id: '<i>1</i>', stop_name: '<b>A</b>' },
      '<u>d</u>'
    );
    expect(html).not.toMatch(/<[biu]>/);
  });
});

describe('isConnectionTransfer', () => {
  const connection = { from_stop_id: 'A', to_stop_id: 'B' };
  const row = (from: string, to: string, transfer_type?: string) => ({
    from_stop_id: from,
    to_stop_id: to,
    transfer_type,
  });

  it('takes both directions and no other stops', () => {
    expect(isConnectionTransfer(row('A', 'B', '2'), connection)).toBe(true);
    expect(isConnectionTransfer(row('B', 'A'), connection)).toBe(true);
    expect(isConnectionTransfer(row('A', 'C', '2'), connection)).toBe(false);
    expect(isConnectionTransfer(row('A', 'A', '2'), connection)).toBe(false);
  });

  it('leaves out the types that join trips', () => {
    expect(isConnectionTransfer(row('A', 'B', '4'), connection)).toBe(false);
    expect(isConnectionTransfer(row('A', 'B', '5'), connection)).toBe(false);
  });

  it('takes only transfers within the stop when both ends are one', () => {
    const same = { from_stop_id: 'A', to_stop_id: 'A' };
    expect(isConnectionTransfer(row('A', 'A'), same)).toBe(true);
    expect(isConnectionTransfer(row('A', 'B'), same)).toBe(false);
  });
});
