import type { DiffKind } from '../feed/feed-diff';

/** DaisyUI tokens per state, and what to paint when one does not resolve. */
export const DIFF_STATE_TOKENS: Readonly<
  Record<DiffKind, { token: string; fallback: string }>
> = {
  added: { token: '--color-success', fallback: '#16a34a' },
  changed: { token: '--color-warning', fallback: '#d97706' },
  removed: { token: '--color-error', fallback: '#dc2626' },
};
