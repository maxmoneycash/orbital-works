/** Keeps the screen of a phone from going dark while there is something to watch without touching it. */
export class WakeLock {
  private wanted = false;
  private lock: WakeLockSentinel | null = null;

  constructor() {
    // The browser takes the lock away while the page is hidden.
    document.addEventListener('visibilitychange', () => void this.apply());
  }

  /** May be called as often as you like. */
  hold(on: boolean) {
    if (on === this.wanted) return;
    this.wanted = on;
    void this.apply();
  }

  private async apply() {
    if (!this.wanted) {
      void this.lock?.release();
      this.lock = null;
      return;
    }
    if (document.hidden || !('wakeLock' in navigator)) return;
    if (this.lock && !this.lock.released) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      // Changed its mind in the meantime, or asked twice.
      if (!this.wanted || (this.lock && !this.lock.released)) void lock.release();
      else this.lock = lock;
    } catch {
      // Refused, as with a low battery: the screen goes dark when it always does.
    }
  }
}
