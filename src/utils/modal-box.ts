/**
 * Box classes for the modals that are working screens rather than dialogs.
 * Both sizes share a height, and widths that can animate into each other.
 */
const SCREEN = 'w-[98vw] h-[95vh] max-h-none';
const FULL_WIDTH = 'max-w-[98vw]';
const READING_WIDTH = 'max-w-4xl';

/** For a wide grid, a table or a drawing. */
export const FULL_SCREEN_MODAL_BOX = `${FULL_WIDTH} ${SCREEN}`;

/**
 * For a modal without actions, whose only close button is the X: its rows run
 * down to the edge, into the height of the bottom bar.
 */
export const EDGE_TO_EDGE_MODAL_BOX = `${FULL_SCREEN_MODAL_BOX} pb-0`;

/** For lists and prose, which are hard to follow across a wide screen. */
export const READING_MODAL_BOX = `${READING_WIDTH} ${SCREEN}`;

/** For a modal that goes between the two with `setModalWidth`. */
export const RESIZING_MODAL_BOX =
  'transition-[max-width] duration-200 motion-reduce:transition-none';

/** Give the modal around `inside` one of the two widths. */
export function setModalWidth(
  inside: Element | null,
  width: 'full' | 'reading'
): void {
  const box = inside?.closest('.modal-box');
  box?.classList.toggle(FULL_WIDTH, width === 'full');
  box?.classList.toggle(READING_WIDTH, width === 'reading');
}
