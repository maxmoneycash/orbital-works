/** Toasts for everyone, plus short status messages for screen readers. */
export class Notifier {
  private live = document.getElementById('live');
  private toastTimer = 0;
  private liveTimer = 0;

  constructor(private node: HTMLElement) {}

  toast(message: string, ms = 3600) {
    this.node.textContent = message;
    this.node.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.hide(), ms);
  }

  /** Takes the toast back. */
  hide() {
    window.clearTimeout(this.toastTimer);
    this.node.classList.remove('show');
  }

  /** Debounced, so a burst of state changes produces one announcement. */
  announce(message: string) {
    window.clearTimeout(this.liveTimer);
    this.liveTimer = window.setTimeout(() => {
      if (this.live) this.live.textContent = message;
    }, 350);
  }
}
