/**
 * Diff mode's pure pieces: its hash params, the summary totals, why a
 * reference did not load, how the banner names and offers the reference, and
 * the order a new reference is built and recorded in. Kept free of the DOM so
 * they can be tested alone.
 */

import type { DiffCounts } from '../feed/feed-diff';
import {
  MEMORY_MESSAGE,
  NO_IMPORT_MESSAGE,
  QUOTA_MESSAGE,
} from '../feed/quota';
import { t } from '../i18n/messages';
import { CHANGED_ROWS_PARAM } from './page-state-codec';

/**
 * `diff=1` turns diff mode on. It sits in the feed half of the hash, beside
 * the page params, so every navigation keeps it.
 */
const DIFF_PARAM = 'diff';

export function diffInParams(params: URLSearchParams): boolean {
  return params.get(DIFF_PARAM) === '1';
}

/** `labels=1` names the changed elements on the map. */
const LABELS_PARAM = 'labels';

/** Whether the map labels are on: only ever beside `diff=1`. */
export function labelsInParams(params: URLSearchParams): boolean {
  return diffInParams(params) && params.get(LABELS_PARAM) === '1';
}

/**
 * The params with `diff=1`, and `labels=1` beside it, set or removed, the
 * others kept. With diff mode off, Files' "Only changed rows" goes too.
 */
export function withDiffParams(
  feedParams: Record<string, string>,
  on: boolean,
  labels: boolean
): Record<string, string> {
  const next = { ...feedParams };
  delete next[DIFF_PARAM];
  delete next[LABELS_PARAM];
  if (on) {
    next[DIFF_PARAM] = '1';
    if (labels) {
      next[LABELS_PARAM] = '1';
    }
  } else {
    delete next[CHANGED_ROWS_PARAM];
  }
  return next;
}

export interface DiffTotals {
  added: number;
  removed: number;
  changed: number;
  /** How many of `changed` are formatting only. */
  formatting: number;
  /** Added, removed and changed together: the badge count. */
  total: number;
}

/**
 * The summary's counts over every table. A trip's stop_times count once per
 * trip and a shape's points once per shape, as the summary lists them.
 */
export function diffTotals(summary: Record<string, DiffCounts>): DiffTotals {
  const totals: DiffTotals = {
    added: 0,
    removed: 0,
    changed: 0,
    formatting: 0,
    total: 0,
  };
  for (const counts of Object.values(summary)) {
    totals.added += counts.added;
    totals.removed += counts.removed;
    totals.changed += counts.changed;
    totals.formatting += counts.formatting;
  }
  totals.total = totals.added + totals.removed + totals.changed;
  return totals;
}

export type DiffLoadReason = 'quota' | 'memory' | 'noImport' | 'other';

/** Why the reference did not load, and what to tell the user. */
export function diffLoadError(err: unknown): {
  reason: DiffLoadReason;
  message: string;
} {
  if (err instanceof RangeError) {
    return { reason: 'memory', message: t('diff.outOfMemory') };
  }
  const text = err instanceof Error ? err.message : String(err);
  if (text.includes(QUOTA_MESSAGE)) {
    return { reason: 'quota', message: t('parse.quotaFull') };
  }
  if (text.includes(MEMORY_MESSAGE)) {
    return { reason: 'memory', message: t('diff.outOfMemory') };
  }
  if (text.includes(NO_IMPORT_MESSAGE)) {
    return { reason: 'noImport', message: t('diff.importNotKept') };
  }
  return { reason: 'other', message: t('diff.loadFailed', { message: text }) };
}

/** What the banner calls the reference: its label, or the import. */
export function referenceDisplayLabel(label: string | null): string {
  return label ?? t('diff.referenceImport');
}

/** A feed picked to compare with, and the label it goes by. */
export interface ReferenceChoice {
  source: { url: string } | { file: File } | { stored: string };
  label: string;
}

/**
 * The banner's reference buttons: "Compare with..." always, disabled in
 * session mode or while loading; "Back to the import" only while another
 * reference is chosen and the import was kept.
 */
export function referenceActions(
  status: 'loading' | 'on',
  referenceLabel: string | null,
  session: boolean,
  hasImport: boolean
): { compareEnabled: boolean; backToImport: boolean } {
  return {
    compareEnabled: !session && status === 'on',
    backToImport: referenceLabel !== null && hasImport,
  };
}

/** A URL's host, or the URL itself when it does not parse. */
export function urlHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/**
 * Close the open reference, build the new one, then record it. Recording
 * comes straight after the build: the storage sweep on any activate deletes
 * a reference file the feed state does not name yet.
 */
export async function swapReference(
  feed: {
    closeReference(): Promise<void>;
    setReference(name: string, label: string, bytes: number): Promise<void>;
  },
  label: string,
  prepare: () => Promise<{ name: string; bytes: number }>
): Promise<void> {
  await feed.closeReference();
  const { name, bytes } = await prepare();
  await feed.setReference(name, label, bytes);
}
