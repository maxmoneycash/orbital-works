import { linkText, shareLink, type SharedLink } from '../../data/share-link';

/** Keep feedback with the result or view that opened the system sheet. */
export class ShareFeedback {
  copied = $state(false);
  manual = $state('');
  private pending?: symbol;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private duration = 2200) {}

  async send(payload: SharedLink, mobile: boolean) {
    if (this.pending) return;
    this.clear();
    const attempt = Symbol();
    this.pending = attempt;
    const via = await shareLink(payload, mobile);
    if (this.pending !== attempt) return;
    this.pending = undefined;
    if (via === 'manual') this.manual = linkText(payload);
    if (via === 'clipboard') {
      this.copied = true;
      this.timer = setTimeout(() => { this.copied = false; }, this.duration);
    }
  }

  clear() {
    this.pending = undefined;
    clearTimeout(this.timer);
    this.manual = '';
    this.copied = false;
  }
}
