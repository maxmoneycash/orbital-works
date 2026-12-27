/** One animation loop. Park the loop in hidden tabs even when the user
 * selected an uncapped frame rate (which uses MessageChannel instead of rAF).
 * Wall time still belongs to the orbit clock. The camera only gets the
 * portions of each frame that a visitor could actually see. */
export class VisibleFrames {
  private wake: (() => void) | null = null;
  private start: number | null;
  private shown = 0;

  constructor(
    private readonly page: EventTarget & { readonly hidden: boolean },
    private readonly now: () => number = () => performance.now(),
  ) {
    this.start = page.hidden ? null : now();
    page.addEventListener('visibilitychange', this.changed);
  }

  private readonly changed = () => {
    const t = this.now();
    if (this.start !== null) this.shown += Math.max(0, t - this.start);
    this.start = this.page.hidden ? null : t;
    if (!this.page.hidden && this.wake) {
      const wake = this.wake;
      this.wake = null;
      wake();
    }
  };

  dispose() {
    this.page.removeEventListener('visibilitychange', this.changed);
    this.wake = null;
  }

  park(wake: () => void) {
    if (!this.page.hidden) return false;
    this.wake = wake;
    return true;
  }

  /** Take visible seconds once, even after multiple short pauses. */
  take() {
    const t = this.now();
    if (this.start !== null) {
      this.shown += Math.max(0, t - this.start);
      this.start = t;
    }
    const dt = Math.min(0.5, this.shown / 1000);
    this.shown = 0;
    return dt;
  }
}
