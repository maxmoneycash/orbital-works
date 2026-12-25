import { esc } from './dom';

/** Radius of the moon in the loader's 100 x 100 drawing. */
const R = 46;
/** Share of the remaining gap closed per second: steps in the real progress become a smooth sweep. */
const EASE = 5;

/**
 * Outline of the sunlit part of the disc: the limb on one side and the terminator, half an ellipse,
 * on the other. `lit` runs from 0 (new) to 1 (full).
 */
function phasePath(lit: number): string {
  const rx = Math.abs(1 - 2 * lit) * R;
  const sweep = lit > 0.5 ? 1 : 0;
  return `M50 ${50 - R}A${R} ${R} 0 0 1 50 ${50 + R}A${rx.toFixed(2)} ${R} 0 0 ${sweep} 50 ${50 - R}`;
}

/** The loading screen from index.html: a moon that waxes from new to full with the real progress. */
export class Loader {
  private root = document.getElementById('loader');
  private bar = this.root?.querySelector<HTMLElement>('[data-loader-bar]');
  private percent = this.root?.querySelector<HTMLElement>('[data-loader-pct]');
  private label = this.root?.querySelector<HTMLElement>('[data-loader-label]');
  private moon = this.root?.querySelector<SVGPathElement>('[data-loader-phase]');
  private target = 0;
  private shown = 0;
  private raf = 0;
  private last = 0;

  /** Fraction of the work that is really finished. */
  get progress() {
    return this.target;
  }

  set(fraction: number, label?: string) {
    this.target = Math.max(this.target, Math.min(1, fraction));
    if (label && this.label) this.label.textContent = label;
    this.root?.setAttribute('aria-valuenow', String(Math.round(this.target * 100)));
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame((now) => this.step(now));
    }
  }

  /** @param atOnce something else covers it, and it must not shine through when that fades */
  hide(atOnce = false) {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    // The bar trails the real progress a little: do not fade out on "81%".
    this.shown = this.target;
    this.paint();
    if (atOnce && this.root) this.root.style.transition = 'none';
    this.root?.classList.add('done');
  }

  fail(message: string) {
    if (!this.root) return;
    this.hide();
    this.root.classList.remove('done');
    this.root.removeAttribute('role');
    this.root.innerHTML = `<div class="loader-inner" role="alert"><div class="loader-title">The explorer could not start</div><div class="loader-sub">${esc(message)}</div></div>`;
  }

  private step(now: number) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.shown += (this.target - this.shown) * (1 - Math.exp(-EASE * dt));
    if (this.target - this.shown < 0.002) this.shown = this.target;
    this.paint();
    this.raf = this.shown < this.target ? requestAnimationFrame((t) => this.step(t)) : 0;
  }

  private paint() {
    if (this.bar) this.bar.style.transform = `scaleX(${this.shown.toFixed(3)})`;
    if (this.percent) this.percent.textContent = `${Math.round(this.shown * 100)}%`;
    // Start from a thin crescent, so there is something to look at from the first moment.
    this.moon?.setAttribute('d', phasePath(0.04 + 0.96 * this.shown));
  }
}
