/**
 * The three layout families. The CSS in src/styles/responsive.css uses the same queries, so change
 * them together.
 */

/** Phones and portrait tablets: the inspector and the updates feed are draggable bottom sheets. */
const SHEET = '(max-width: 900px) and (min-height: 501px)';
/** Landscape phones: panels are full-height drawers over a one-row timeline. */
const SHORT = '(max-height: 500px)';
/** Phones held upright: the directory covers the screen while it is open. */
const PHONE = '(max-width: 640px)';
const TOUCH = '(pointer: coarse)';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

const matches = (query: string) => window.matchMedia(query).matches;

export const isSheetLayout = () => matches(SHEET);
export const isShortLayout = () => matches(SHORT);
/** True where an open directory hides the scene, so picking something must close it. */
export const isDirectoryModal = () => matches(PHONE) || matches(SHORT);
/** True where an open directory leaves nothing of the scene to be seen. */
export const isDirectoryFullScreen = () => matches(PHONE) && !matches(SHORT);
export const isTouch = () => matches(TOUCH);
export const prefersReducedMotion = () => matches(REDUCED_MOTION);
/** Room for the directory beside the scene without crowding it. */
export const hasRoomForDirectory = () => window.innerWidth >= 1100 && !isShortLayout();

/** Marks the page while a reader has magnified it, so that fingers on the scene can bring it back to size. */
export function watchMagnification() {
  const { visualViewport: view } = window;
  const mark = () => document.documentElement.classList.toggle('magnified', (view?.scale ?? 1) > 1.01);
  // A reload keeps the magnification.
  mark();
  view?.addEventListener('resize', mark);
}

/** Scrolls a strip of buttons sideways, and nothing around it, until this one is in the middle. */
export function centreInStrip(button: HTMLElement) {
  const strip = button.parentElement!;
  if (strip.scrollWidth <= strip.clientWidth) return;
  const { left, width } = button.getBoundingClientRect();
  const offset = left + width / 2 - strip.getBoundingClientRect().left - strip.clientWidth / 2;
  strip.scrollTo({ left: strip.scrollLeft + offset, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}
