import { isTouch } from './viewport';

/** The part of the browser's CloseWatcher used here, which TypeScript does not know yet. */
interface Watcher {
  onclose: (() => void) | null;
  destroy(): void;
}

declare global {
  interface Window {
    CloseWatcher?: new () => Watcher;
  }
}

/** Only touch devices have a Back gesture. Elsewhere the Esc key does this work (keyboard.ts). */
const CloseWatcher = isTouch() ? window.CloseWatcher : undefined;

/**
 * Android's Back gesture closes what is open instead of leaving the page. Meant for things that are no entry of the
 * browser's history: a visitor's Back goes to one or the other. Browsers without CloseWatcher keep their own behaviour.
 */
export class CloseRequest {
  private watcher: Watcher | null = null;

  /** @param close closes one thing; whatever is still open afterwards waits for the next Back */
  constructor(
    private readonly isOpen: () => boolean,
    private readonly close: () => void,
  ) {}

  /** Call when something may have opened or closed. Costs nothing when that is not so. */
  update() {
    if (!CloseWatcher || this.isOpen() === (this.watcher !== null)) return;
    if (this.watcher) {
      this.watcher.destroy();
      this.watcher = null;
      return;
    }
    this.watcher = new CloseWatcher();
    this.watcher.onclose = () => {
      this.watcher = null;
      this.close();
      this.update();
    };
  }
}
