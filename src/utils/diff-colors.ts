/** The colour of each diff state in the theme of the page, as a hex value. */

import { resolveThemeColor } from 'gtfs-zone-web-common/util/theme-color';
import type { DiffKind } from '../feed/feed-diff';
import type { DiffColors } from './diff-map-style';
import { DIFF_STATE_TOKENS } from './diff-state-tokens';

export const diffColors = (): DiffColors =>
  Object.fromEntries(
    Object.entries(DIFF_STATE_TOKENS).map(([state, { token, fallback }]) => [
      state,
      resolveThemeColor(token, fallback),
    ])
  ) as Record<DiffKind, string>;
