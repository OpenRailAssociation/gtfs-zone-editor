/** Whether the diff map labels its changed elements, kept in localStorage. */

const STORAGE_KEY = 'gtfs-editor.diffLabels';

/** The stored setting; off when none is stored. */
export function getDiffLabels(): boolean {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.warn('[DiffLabels] could not read the setting:', error);
  }
  if (stored === null) {
    return false;
  }
  if (stored !== 'true' && stored !== 'false') {
    console.warn(`[DiffLabels] stored value ${stored} is unknown, using off`);
    return false;
  }
  return stored === 'true';
}

export function setDiffLabels(on: boolean): void {
  localStorage.setItem(STORAGE_KEY, String(on));
  console.log(`[DiffLabels] labels set to ${on ? 'on' : 'off'}`);
}
