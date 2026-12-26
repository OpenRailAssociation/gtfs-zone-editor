import { t } from '../i18n/messages';

/**
 * Pathway modes by name. How they are drawn comes from web-common's `marks/`.
 */

const MODE_LABELS: Record<number, string> = {
  1: t('pathway.walkway'),
  2: t('pathway.stairs'),
  3: t('pathway.movingSidewalk'),
  4: t('pathway.escalator'),
  5: t('pathway.elevator'),
  6: t('pathway.fareGate'),
  7: t('pathway.exitGate'),
};

export function pathwayModeLabel(mode: number): string {
  return MODE_LABELS[mode] ?? t('pathway.mode', { mode: String(mode) });
}
