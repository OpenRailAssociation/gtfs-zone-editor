/**
 * Diff mode: on or off, and the summary of what changed against the
 * reference feed (ADR 0001). Owns the navbar's Diff button, `diff=1` in the
 * hash and the banner at the top of the sidebar. Turning it on opens the
 * reference in the feed worker, turning it off closes it; the map layers and
 * the Changes list follow through `onChange`. The banner's "Compare with..."
 * swaps the reference for another feed, "Back to the import" swaps it back.
 * Its "Labels" toggle (`labels=1`) names the changed elements on the map.
 * Loading another feed turns diff mode off.
 */

import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import { setNavbarBadge } from 'gtfs-zone-web-common/ui/navbar-actions';
import { LoadCancelledError } from 'gtfs-zone-web-common/gtfs/feed-download';
import type { EditorFeed } from '../feed/editor-feed';
import type { DiffCounts } from '../feed/feed-diff';
import { buildReference } from '../feed/feed-loader';
import { t } from '../i18n/messages';
import {
  diffInParams,
  diffLoadError,
  diffTotals,
  labelsInParams,
  referenceActions,
  referenceDisplayLabel,
  swapReference,
  withDiffParams,
  type DiffTotals,
  type ReferenceChoice,
} from '../utils/diff-mode';
import { withoutChangedRows } from '../types/page-state';
import { CHANGED_ROWS_PARAM } from '../utils/page-state-codec';
import type { PageStateManager } from './page-state-manager';

/**
 * `loading` covers waiting for a feed to open as well as the reference
 * loading; `on` means `summary` describes the open feed.
 */
export type DiffStatus = 'off' | 'loading' | 'on';

export interface DiffView {
  status: DiffStatus;
  /** Per table counts, store table names; null unless `on`. */
  summary: Readonly<Record<string, DiffCounts>> | null;
  /** Totals over `summary`; null unless `on`. */
  totals: DiffTotals | null;
}

export class DiffController {
  private status: DiffStatus = 'off';
  private summary: Record<string, DiffCounts> | null = null;
  private totals: DiffTotals | null = null;
  /** What the user asked for; `status` catches up in `reconcile`. */
  private desired: boolean;
  /** The feed generation the reference is open for; null when closed. */
  private openGeneration: number | null = null;
  private running: Promise<void> | null = null;
  private refreshing = false;
  private refreshAgain = false;
  private listeners = new Set<(view: DiffView) => void>();
  private showLabels: boolean;
  /** The feed diff mode was last in; null until one opens. */
  private feedId: string | null = null;
  private labelListeners = new Set<(on: boolean) => void>();
  private button: HTMLButtonElement | null = null;
  private buttonWrap: HTMLElement | null = null;
  private banner: HTMLElement | null = null;

  constructor(
    private feed: EditorFeed,
    private pageStateManager: PageStateManager,
    /** Asks the user for a feed to compare with; null when they cancel. */
    private pickReference: () => Promise<ReferenceChoice | null>
  ) {
    // Read before anything rewrites the hash, so a boot URL's `diff=1` is
    // kept through the restore.
    const params = new URLSearchParams(window.location.hash.slice(1));
    this.desired = diffInParams(params);
    this.showLabels = labelsInParams(params);
    this.pageStateManager.setFeedParams(
      withDiffParams(
        this.pageStateManager.getFeedParams(),
        this.desired,
        this.showLabels
      ),
      false
    );
    if (this.desired) {
      console.log('[DiffController] diff=1 in the boot hash');
    }
  }

  /** Bind the button and banner, and follow edits and feed swaps. */
  initialize(): void {
    this.button = document.getElementById(
      'diff-btn'
    ) as HTMLButtonElement | null;
    this.buttonWrap = document.getElementById('diff-btn-wrap');
    this.button?.addEventListener('click', () => void this.toggle());

    this.banner = document.createElement('div');
    this.banner.id = 'diff-banner';
    this.banner.className =
      'hidden flex-shrink-0 flex flex-wrap items-center gap-2 border-b border-base-300 bg-base-100 px-4 py-2 text-sm';
    const panelContent = document.getElementById('panel-content');
    panelContent?.parentElement?.insertBefore(this.banner, panelContent);

    this.feed.onEdit(() => {
      if (this.status === 'on') {
        void this.refreshSummary();
      }
    });
    // The old worker took its reference with it.
    this.feed.onFeedReplaced(() => {
      this.openGeneration = null;
      this.summary = null;
      this.totals = null;
      const previous = this.feedId;
      this.feedId = this.feed.feedId;
      if (this.desired && previous !== null && previous !== this.feedId) {
        console.log('[DiffController] another feed loaded, turning diff off');
        this.desired = false;
        this.applyLabels(false);
        this.writeHash();
        // Nothing to close: the new worker has no reference open.
        this.setStatus('off');
        return;
      }
      if (this.desired) {
        console.log('[DiffController] feed replaced, reopening the reference');
        this.setStatus('loading');
        void this.reconcile();
      } else {
        this.render();
      }
    });
    // A hand-edited address bar; diff mode's own writes replace the entry
    // and fire no hashchange.
    window.addEventListener('hashchange', () => {
      const params = new URLSearchParams(window.location.hash.slice(1));
      const wanted = diffInParams(params);
      const labels = labelsInParams(params);
      if (wanted !== this.desired) {
        console.log(
          `[DiffController] hash asks for diff ${wanted ? 'on' : 'off'}`
        );
        void this.setEnabled(wanted, labels);
      } else {
        this.setLabels(labels);
        this.writeHash();
      }
    });

    this.writeHash();
    this.render();
    if (this.desired) {
      this.setStatus('loading');
      void this.reconcile();
    }
  }

  get enabled(): boolean {
    return this.status === 'on';
  }

  /** The current state, as `onChange` listeners receive it. */
  get view(): DiffView {
    return {
      status: this.status,
      summary: this.summary,
      totals: this.totals,
    };
  }

  /** What the reference is, for display ("Comparing with ..."). */
  get referenceLabel(): string {
    return referenceDisplayLabel(this.feed.referenceLabel);
  }

  /**
   * Called on every status change and after each summary refresh, a failed one
   * included (an edit, undo or redo while on). No unsubscribe: listeners are long-lived modules.
   */
  onChange(listener: (view: DiffView) => void): void {
    this.listeners.add(listener);
  }

  /** Whether the map labels the changed elements. */
  get labels(): boolean {
    return this.showLabels;
  }

  /** Called when the labels toggle changes; no unsubscribe, as `onChange`. */
  onLabelsChange(listener: (on: boolean) => void): void {
    this.labelListeners.add(listener);
  }

  setLabels(on: boolean): void {
    if (this.applyLabels(on)) {
      this.writeHash();
    }
  }

  /** Set the labels and tell the listeners; false when nothing changed. */
  private applyLabels(on: boolean): boolean {
    if (on === this.showLabels) {
      return false;
    }
    console.log(`[DiffController] labels ${on ? 'on' : 'off'}`);
    this.showLabels = on;
    const toggle =
      this.banner?.querySelector<HTMLInputElement>('[data-diff-labels]');
    if (toggle) {
      toggle.checked = on;
    }
    for (const listener of this.labelListeners) {
      try {
        listener(on);
      } catch (err) {
        console.error('[DiffController] labels listener threw:', err);
      }
    }
    return true;
  }

  toggle(): Promise<void> {
    return this.setEnabled(!this.desired);
  }

  /**
   * Turn diff mode on or off. Resolves once the reference is open (or failed
   * to open, with diff mode back off) or closed. The map labels start as
   * `labels` says, and are off with diff mode off.
   */
  setEnabled(on: boolean, labels = false): Promise<void> {
    if (on !== this.desired) {
      console.log(`[DiffController] turning diff ${on ? 'on' : 'off'}`);
      this.desired = on;
      this.applyLabels(on && labels);
      this.writeHash();
    }
    return this.reconcile();
  }

  /** Ask for a feed to compare with, then compare with it. */
  async pickAndCompare(): Promise<void> {
    const choice = await this.pickReference();
    if (choice) {
      await this.chooseReference(choice);
    }
  }

  /** Ask for a feed to compare with, then turn diff mode on against it. */
  private async pickAndTurnOn(): Promise<void> {
    const choice = await this.pickReference();
    if (!choice) {
      return;
    }
    this.desired = true;
    this.writeHash();
    await this.chooseReference(choice);
  }

  /**
   * Compare with `choice` instead of the current reference. Edits, undo and
   * compaction are untouched. On a failure the reference still recorded is
   * reopened; a cancel says nothing.
   */
  chooseReference(choice: ReferenceChoice): Promise<void> {
    const { label } = choice;
    return this.swap(`compare with ${label}`, () => {
      const generation = this.feed.feedGeneration;
      return swapReference(
        {
          closeReference: () => this.feed.closeReference(),
          setReference: (name, refLabel, bytes) => {
            // The storage sweep of the new feed's activate removes the
            // unrecorded file.
            if (generation !== this.feed.feedGeneration) {
              throw new Error('the feed was replaced while building');
            }
            return this.feed.setReference(name, refLabel, bytes);
          },
        },
        label,
        () => buildReference(choice.source, label)
      );
    });
  }

  /** Compare with the import again. */
  backToImport(): Promise<void> {
    return this.swap('back to the import', async () => {
      await this.feed.closeReference();
      await this.feed.clearReference();
    });
  }

  /**
   * Run `change` (which leaves the reference closed) between reconciles, so
   * no open or close interleaves with it, then reopen whatever reference is
   * recorded.
   */
  private async swap(what: string, change: () => Promise<void>): Promise<void> {
    while (this.running) {
      await this.running;
    }
    if (this.feed.persistence === 'session' || !this.feed.isOpen) {
      console.warn(`[DiffController] cannot ${what}: no stored feed open`);
      return;
    }
    console.log(`[DiffController] ${what}`);
    const run = async () => {
      this.openGeneration = null;
      this.summary = null;
      this.totals = null;
      this.setStatus('loading');
      try {
        await change();
        console.log(`[DiffController] ${what}: reference recorded`);
      } catch (err) {
        if (err instanceof LoadCancelledError) {
          console.log(`[DiffController] ${what}: cancelled`);
        } else {
          console.error(`[DiffController] ${what} failed`, err);
          const { reason, message } = diffLoadError(err);
          if (reason !== 'quota') {
            notify.error(message);
          }
        }
      }
      this.render();
      await this.runReconcile();
    };
    this.running = run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Runs one open or close at a time until the status matches `desired`. */
  private reconcile(): Promise<void> {
    this.running ??= this.runReconcile().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runReconcile(): Promise<void> {
    for (;;) {
      if (this.desired && this.openGeneration !== this.feed.feedGeneration) {
        if (!this.feed.isOpen) {
          console.log('[DiffController] waiting for a feed to open');
          this.setStatus('loading');
          return;
        }
        await this.open();
      } else if (!this.desired && this.status !== 'off') {
        await this.close();
      } else {
        return;
      }
    }
  }

  private async open(): Promise<void> {
    const generation = this.feed.feedGeneration;
    if (this.feed.persistence === 'session') {
      console.warn('[DiffController] session mode has no reference');
      this.fail(t('diff.sessionDisabled'));
      return;
    }
    this.setStatus('loading');
    let summary: Record<string, DiffCounts>;
    try {
      await this.feed.openReference();
      summary = await this.feed.diffSummary();
    } catch (err) {
      if (generation !== this.feed.feedGeneration) {
        console.log('[DiffController] feed replaced while opening; retrying');
        return;
      }
      console.error('[DiffController] reference did not load', err);
      const { reason, message } = diffLoadError(err);
      // EditorFeed already shows the sticky storage-full error.
      this.fail(
        reason === 'quota' ? null : message,
        reason === 'noImport' || reason === 'other'
      );
      return;
    }
    if (generation !== this.feed.feedGeneration) {
      console.log('[DiffController] feed replaced while opening; retrying');
      return;
    }
    this.openGeneration = generation;
    this.setSummary(summary);
    console.log(
      `[DiffController] on: ${this.totals?.total ?? 0} differences against ${this.referenceLabel}`
    );
    this.setStatus('on');
  }

  private async close(): Promise<void> {
    try {
      await this.feed.closeReference();
    } catch (err) {
      console.error('[DiffController] closing the reference failed', err);
    }
    this.openGeneration = null;
    this.summary = null;
    this.totals = null;
    console.log('[DiffController] off');
    this.setStatus('off');
  }

  /**
   * Back off after a failed open, saying why unless already said. With
   * `offerCompare` the notice has its own "Compare with..." button, since the
   * banner that holds the other one goes away with diff mode.
   */
  private fail(message: string | null, offerCompare = false): void {
    this.desired = false;
    this.applyLabels(false);
    this.openGeneration = null;
    this.summary = null;
    this.totals = null;
    this.writeHash();
    this.setStatus('off');
    if (message) {
      notify.error(
        message,
        offerCompare
          ? {
              duration: 20000,
              actions: [
                {
                  id: 'compare',
                  label: t('diff.compareWith'),
                  primary: true,
                  handler: () => void this.pickAndTurnOn(),
                },
              ],
            }
          : {}
      );
    }
  }

  /** Refetch the counts after an edit; edits made meanwhile coalesce. */
  private async refreshSummary(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true;
      return;
    }
    this.refreshing = true;
    try {
      do {
        this.refreshAgain = false;
        const generation = this.openGeneration;
        const summary = await this.feed.diffSummary();
        if (
          this.status === 'on' &&
          generation === this.openGeneration &&
          generation === this.feed.feedGeneration
        ) {
          this.setSummary(summary);
          this.emit();
        }
      } while (this.refreshAgain && this.status === 'on');
    } catch (err) {
      console.error('[DiffController] summary refresh failed', err);
      // Views that wait for the refresh to show an edit still have to.
      if (this.status === 'on') {
        this.emit();
      }
    } finally {
      this.refreshing = false;
    }
  }

  private setSummary(summary: Record<string, DiffCounts>): void {
    this.summary = summary;
    this.totals = diffTotals(summary);
  }

  private setStatus(status: DiffStatus): void {
    if (status === this.status) {
      return;
    }
    this.status = status;
    this.emit();
  }

  private emit(): void {
    this.render();
    const view = this.view;
    for (const listener of this.listeners) {
      try {
        listener(view);
      } catch (err) {
        console.error('[DiffController] change listener threw:', err);
      }
    }
  }

  /**
   * Replaces the entry: diff mode is a view setting, not a navigation. Only
   * diff mode's own params are touched, since during boot the page state manager
   * does not yet hold the page the hash names.
   */
  private writeHash(): void {
    this.pageStateManager.setFeedParams(
      withDiffParams(
        this.pageStateManager.getFeedParams(),
        this.desired,
        this.showLabels
      ),
      false
    );
    if (!this.desired) {
      this.pageStateManager.rewrite(withoutChangedRows);
    }
    const params = new URLSearchParams(window.location.hash.slice(1));
    if (
      diffInParams(params) === this.desired &&
      labelsInParams(params) === this.showLabels &&
      (this.desired || !params.has(CHANGED_ROWS_PARAM))
    ) {
      return;
    }
    const hash = new URLSearchParams(
      withDiffParams(Object.fromEntries(params), this.desired, this.showLabels)
    ).toString();
    window.history.replaceState(
      window.history.state,
      '',
      hash === ''
        ? window.location.pathname + window.location.search
        : `#${hash}`
    );
  }

  private render(): void {
    this.renderButton();
    this.renderBanner();
  }

  private renderButton(): void {
    if (!this.button) {
      return;
    }
    const session = this.feed.persistence === 'session';
    const on = this.status === 'on';
    this.button.disabled = session || this.status === 'loading';
    this.button.classList.toggle('btn-primary', on);
    // A ghost button paints no background, primary or not.
    this.button.classList.toggle('btn-ghost', !on);
    this.button.setAttribute('aria-pressed', String(on));
    if (this.buttonWrap) {
      this.buttonWrap.title = session
        ? t('diff.sessionDisabled')
        : t(on ? 'diff.buttonTitleOn' : 'diff.buttonTitle');
    }
    setNavbarBadge('diff-badge', on ? (this.totals?.total ?? 0) : 0);
  }

  private renderBanner(): void {
    const banner = this.banner;
    if (!banner) {
      return;
    }
    banner.classList.toggle('hidden', this.status === 'off');
    banner.replaceChildren();
    if (this.status === 'off') {
      return;
    }
    if (this.status === 'loading') {
      const spinner = document.createElement('span');
      spinner.className = 'loading loading-spinner loading-xs';
      const text = document.createElement('span');
      text.textContent = t('diff.loading');
      banner.append(spinner, text);
      return;
    }
    const title = document.createElement('span');
    title.className = 'font-medium';
    title.textContent = t('diff.comparingWith', { name: this.referenceLabel });
    banner.append(title);

    const totals = this.totals;
    if (!totals || totals.total === 0) {
      banner.append(badge(t('diff.noChanges'), 'badge-ghost'));
    } else {
      if (totals.added > 0) {
        banner.append(
          badge(t('diff.added', { count: totals.added }), 'badge-success')
        );
      }
      if (totals.changed > 0) {
        banner.append(
          badge(t('diff.changed', { count: totals.changed }), 'badge-warning')
        );
      }
      if (totals.removed > 0) {
        banner.append(
          badge(t('diff.removed', { count: totals.removed }), 'badge-error')
        );
      }
      if (totals.formatting > 0) {
        banner.append(
          badge(
            t('diff.formatting', { count: totals.formatting }),
            'badge-ghost'
          )
        );
      }
    }

    const actions = referenceActions(
      this.status,
      this.feed.referenceLabel,
      this.feed.persistence === 'session',
      this.feed.hasImportReference
    );
    const labels = document.createElement('label');
    labels.className = 'ml-auto flex cursor-pointer items-center gap-1 text-xs';
    labels.title = t('diff.labelsTitle');
    const labelsToggle = document.createElement('input');
    labelsToggle.type = 'checkbox';
    labelsToggle.className = 'toggle toggle-xs';
    labelsToggle.dataset.diffLabels = '';
    labelsToggle.checked = this.showLabels;
    labelsToggle.addEventListener('change', () =>
      this.setLabels(labelsToggle.checked)
    );
    const labelsText = document.createElement('span');
    labelsText.textContent = t('diff.labels');
    labels.append(labelsToggle, labelsText);
    banner.append(labels);

    const compare = document.createElement('button');
    compare.className = 'btn btn-xs btn-ghost';
    compare.textContent = t('diff.compareWith');
    compare.title = t('diff.compareWithTitle');
    compare.disabled = !actions.compareEnabled;
    compare.addEventListener('click', () => void this.pickAndCompare());
    banner.append(compare);
    if (actions.backToImport) {
      const back = document.createElement('button');
      back.className = 'btn btn-xs btn-ghost';
      back.textContent = t('diff.backToImport');
      back.addEventListener('click', () => void this.backToImport());
      banner.append(back);
    }

    const exit = document.createElement('button');
    exit.className = 'btn btn-xs btn-ghost';
    exit.textContent = t('diff.exit');
    exit.addEventListener('click', () => void this.setEnabled(false));
    banner.append(exit);
  }
}

function badge(text: string, color: string): HTMLElement {
  const el = document.createElement('span');
  el.className = `badge badge-sm ${color}`;
  el.textContent = text;
  return el;
}
