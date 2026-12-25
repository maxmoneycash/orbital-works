import { saveSetting } from '../storage';
import type { RunningFilm } from './arrival';
import { prefersReducedMotion } from './viewport';

export type IntroState =
  /** Not shown this load (already seen on this device, a slow connection, or `?intro=0`). */
  | 'skipped'
  | 'playing'
  /** The browser refused to autoplay; a "Play intro" button is offered. */
  | 'blocked'
  /** `prefers-reduced-motion`: one picture, paused, with Play / Skip. */
  | 'held'
  /** Crossfading out to the scene. */
  | 'leaving'
  | 'done';

export interface IntroEvents {
  /** True once the 3D scene can be shown. */
  isSceneReady(): boolean;
  /**
   * Render the live scene underneath from now on: it has to be in motion before the overlay fades.
   * `film` is there when the crossfade happens over the film's own last shot.
   */
  onHandOff(info: { replay: boolean; film: RunningFilm | null }): void;
  /** The visitor does not want to wait for the last seconds, with the scene already running underneath. */
  onHurry(): void;
  /** A replay was requested: pause the timeline now. */
  onReplayStart(): void;
  /** The replay overlay is fully opaque: the render loop can be stopped. */
  onReplayCovered(): void;
  /** A replay ended before showing anything, because the clip could not be loaded. */
  onReplayUnavailable(): void;
}

const FADE_IN_MS = 420;
/** The CSS transition of `.intro.leaving` takes this long. */
const FADE_OUT_MS = 900;
/** The pictures of the film end here (s). The last chord goes on for a moment longer, under the live scene. */
const PICTURE_SECONDS = 30;
/** Seconds before the end of the pictures at which the scene starts running underneath, and the fade starts. */
const PREPARE_AT = 2;
const FADE_AT = 0.85;
/** Seconds without playback progress before the intro gives up and continues to the scene. */
const STALL_SECONDS = 5;
/** Interruptions after which the connection is taken to be too slow for the clip. */
const MAX_STUTTERS = 2;
/** The picture to show while the film waits for a decision (s): Earth over the ridge, not the black start. */
const STILL_AT = 4.3;
const SEEN_KEY = 'introPlayed';

/** The intro is shown once per device; this counts as having seen it. index.html reads and writes the same entry. */
export const markIntroSeen = () => saveSetting(SEEN_KEY, 1);

const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
};

/**
 * Full-screen intro video. The inline script in index.html has already decided whether it plays
 * (see `data-intro` on <html>) and assigned the source, so the clip starts before this bundle has
 * parsed; this class takes over the controls, the fallbacks and the hand-off to the live scene.
 */
export class Intro {
  state: IntroState = 'skipped';
  error: string | null = null;
  /** Skip was pressed, or the clip dropped as too slow, before this bundle was running. */
  readonly skippedEarly: boolean;
  private root = document.getElementById('intro');
  private video = document.getElementById('intro-video') as HTMLVideoElement | null;
  private skipBtn = this.root?.querySelector<HTMLButtonElement>('[data-intro-skip]');
  private skipLabel = this.root?.querySelector<HTMLElement>('[data-intro-skip-label]');
  private playBtn = this.root?.querySelector<HTMLButtonElement>('[data-intro-play]');
  private soundBtn = this.root?.querySelector<HTMLButtonElement>('[data-intro-sound]');
  private bar = this.root?.querySelector<HTMLElement>('[data-intro-progress]');
  private isReplay = false;
  /** The scene is already running underneath. */
  private handedOff = false;
  /** The clip is over but the scene is not ready: its last frame stays up meanwhile. */
  private waiting = false;
  private stutters = 0;
  private raf = 0;
  private watchdog = 0;
  private fadeTimer = 0;

  constructor(private events: IntroEvents) {
    const mode = document.documentElement.dataset.intro ?? 'skip';
    this.skippedEarly = mode === 'skipped-early';
    const { root, video } = this;
    if (!root || !video) return;

    this.skipBtn?.addEventListener('click', () => this.skip());
    this.playBtn?.addEventListener('click', () => this.play(true));
    video.addEventListener('ended', () => this.onEnded());
    video.addEventListener('error', () => this.fail());
    video.addEventListener('waiting', () => this.onStutter());
    video.addEventListener('playing', () => {
      markIntroSeen();
      if (this.state === 'blocked' || this.state === 'held') this.setState('playing');
      this.togglePlayButton(false);
    });
    // Capture phase, so Esc and Enter skip the intro without also reaching the HUD's shortcuts.
    window.addEventListener('keydown', (e) => this.onKey(e), true);

    if (mode !== 'play' && mode !== 'hold') {
      root.hidden = true;
      return;
    }
    if (mode === 'hold') this.hold();
    else {
      this.setState('playing');
      this.play();
    }
    this.startWatchers();
    this.skipBtn?.focus({ preventScroll: true });
    // The source was assigned before this bundle loaded, so a load failure may already have fired.
    // Deferred, so the caller has finished constructing before any event reaches it.
    if (this.sourceFailed()) queueMicrotask(() => this.fail());
  }

  /** True while the overlay covers the scene and owns the keyboard. */
  get active(): boolean {
    return this.state === 'playing' || this.state === 'blocked' || this.state === 'held';
  }

  /** True until the overlay has completely faded away. */
  get visible(): boolean {
    return this.active || this.state === 'leaving';
  }

  skip() {
    if (!this.active) return;
    if (this.handedOff) this.events.onHurry();
    void this.leave(false);
  }

  /** While the last frame waits for the scene, the button tells how far along it is. */
  sceneProgress(fraction: number) {
    if (this.waiting && this.active) this.setSkipLabel(`Preparing the surface, ${Math.round(fraction * 100)}%`);
  }

  /** The scene has finished loading: offer it, and go straight to it if there is nothing better to show. */
  sceneReady() {
    if (!this.active) return;
    this.setSkipLabel('Explore now');
    const started = document.documentElement.hasAttribute('data-intro-live');
    if (this.waiting) void this.leave(true);
    // A clip without a picture by now is on a slow connection. Do not make anyone wait for it.
    else if (!started) void this.leave(false);
  }

  /** Plays the intro again over the running app. Returns false if it cannot (already showing, or no video). */
  replay(): boolean {
    const { root, video } = this;
    if (!root || !video || this.visible) return false;
    // It may have been the connection: a new source starts afresh.
    const failed = this.error !== null || video.error !== null;
    this.error = null;
    this.isReplay = true;
    this.handedOff = this.waiting = false;
    this.stutters = 0;
    this.events.onReplayStart();
    const { src = '', srcTall = src } = video.dataset;
    const wanted = matchMedia('(max-aspect-ratio: 4/5)').matches ? srcTall : src;
    if (failed || video.getAttribute('src') !== wanted) video.src = wanted;
    video.currentTime = 0;
    video.volume = 1;
    if (this.bar) this.bar.style.transform = 'scaleX(1)';
    this.setSkipLabel('Back to the explorer');
    document.documentElement.setAttribute('data-intro-live', '');
    root.classList.remove('leaving');
    root.classList.add('entering');
    root.hidden = false;
    // Force a style flush so the fade-in transition runs from opacity 0.
    void root.offsetWidth;
    root.classList.remove('entering');
    if (prefersReducedMotion()) this.hold();
    else {
      this.setState('playing');
      this.play();
    }
    this.startWatchers();
    this.skipBtn?.focus({ preventScroll: true });
    window.clearTimeout(this.fadeTimer);
    this.fadeTimer = window.setTimeout(() => {
      if (this.active) this.events.onReplayCovered();
    }, FADE_IN_MS);
    return true;
  }

  private setState(s: IntroState) {
    this.state = s;
    document.documentElement.setAttribute('data-intro-state', s);
  }

  private setSkipLabel(text: string) {
    if (this.skipLabel) this.skipLabel.textContent = text;
  }

  private togglePlayButton(show: boolean) {
    if (this.playBtn) this.playBtn.hidden = !show;
  }

  /** Reduced motion: one picture, paused, and a choice. */
  private hold() {
    this.setState('held');
    this.togglePlayButton(true);
    // Still set when index.html had decided against the film: a replay would start by itself.
    this.video!.autoplay = false;
    this.showStill();
  }

  private showStill() {
    const v = this.video!;
    const seek = () => {
      if (v.paused) v.currentTime = STILL_AT;
    };
    if (v.readyState >= 1) seek();
    else v.addEventListener('loadedmetadata', seek, { once: true });
  }

  /** True when the element has given up on its source (decode error, 404, blocked request). */
  private sourceFailed(): boolean {
    const v = this.video;
    return !!v && (v.error !== null || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE);
  }

  private fail() {
    this.error = this.video?.error?.message || 'video could not be loaded';
    if (this.active) this.giveUp();
  }

  /** Goes on to the scene without the rest of the clip. */
  private giveUp() {
    if (this.isReplay && !this.video?.currentTime) this.events.onReplayUnavailable();
    void this.leave(false);
  }

  /**
   * The clip has run dry. At start-up it competes with the scene for the line, so it gives way at once
   * when the scene is ready, and otherwise after a second interruption.
   */
  private onStutter() {
    const v = this.video!;
    const started = document.documentElement.hasAttribute('data-intro-live') && v.currentTime > 0;
    if (this.state !== 'playing' || this.isReplay || !started || v.seeking || v.ended || document.hidden) return;
    // Data is there, so a busy computer caused the pause and not the line.
    const { buffered } = v;
    if (buffered.length && buffered.end(buffered.length - 1) - v.currentTime > 0.5) return;
    if (++this.stutters < MAX_STUTTERS && !this.events.isSceneReady()) return;
    void this.leave(false, true);
  }

  /** Without a click the browser only allows a silent start; the sound button is the visitor's to press. */
  private play(fromStart = false) {
    const v = this.video!;
    if (fromStart) v.currentTime = 0;
    v.play().catch((err: unknown) => {
      if (!this.active) return;
      const name = err instanceof DOMException ? err.name : '';
      // AbortError means our own pause() or load() interrupted it.
      if (name === 'AbortError') return;
      // No playable source is not an autoplay refusal: go straight to the scene.
      if (name === 'NotSupportedError' || this.sourceFailed()) {
        this.fail();
        return;
      }
      this.setState('blocked');
      this.showStill();
      document.documentElement.setAttribute('data-intro-live', '');
      this.togglePlayButton(true);
      this.playBtn?.focus({ preventScroll: true });
    });
  }

  private startWatchers() {
    this.stopWatchers();
    const tick = () => {
      if (!this.active) return;
      this.watchPlayback();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);

    let lastTime = -1;
    let stalledFor = 0;
    this.watchdog = window.setInterval(() => {
      const now = this.video!.currentTime;
      const stuck = this.state === 'playing' && !this.waiting && !document.hidden && now === lastTime;
      stalledFor = stuck ? stalledFor + 0.5 : 0;
      lastTime = now;
      if (stalledFor >= STALL_SECONDS) this.giveUp();
    }, 500);
  }

  private stopWatchers() {
    cancelAnimationFrame(this.raf);
    window.clearInterval(this.watchdog);
  }

  /** Seconds until the last picture. */
  private picturesLeft(): number {
    const { duration, currentTime } = this.video!;
    return Math.max(0, Math.min(duration, PICTURE_SECONDS) - currentTime);
  }

  /** Updates the time line and starts the hand-off while the last shot is still moving. */
  private watchPlayback() {
    const v = this.video!;
    if (!(v.duration > 0) || this.waiting) return;
    const left = this.picturesLeft();
    // The line shows the time remaining.
    if (this.bar) this.bar.style.transform = `scaleX(${(left / Math.min(v.duration, PICTURE_SECONDS)).toFixed(4)})`;
    if (this.state !== 'playing' || !this.events.isSceneReady()) return;
    if (left < PREPARE_AT) this.handOff(true);
    if (left < FADE_AT) void this.leave(true);
  }

  private onEnded() {
    if (!this.active) return;
    if (this.events.isSceneReady()) {
      void this.leave(true);
      return;
    }
    this.waiting = true;
    this.setSkipLabel('Preparing the surface');
  }

  private handOff(matched: boolean) {
    if (this.handedOff) return;
    this.handedOff = true;
    const v = this.video!;
    const film = matched && v.videoHeight ? { aspect: v.videoWidth / v.videoHeight, left: () => (v.paused ? 0 : this.picturesLeft()) } : null;
    this.events.onHandOff({ replay: this.isReplay, film });
  }

  /** Lets the music go down with the picture instead of cutting it off. */
  private fadeSound() {
    const v = this.video!;
    const from = performance.now();
    const loud = v.volume;
    const step = () => {
      const k = Math.min(1, (performance.now() - from) / (FADE_OUT_MS * 0.9));
      if (this.state !== 'leaving') return;
      v.volume = loud * (1 - k) ** 2;
      if (k < 1) requestAnimationFrame(step);
    };
    if (!v.muted) step();
  }

  /** Fades the overlay out, onto the moving scene or, when that is not ready yet, onto the loader. */
  private async leave(matched: boolean, stopLoading = false) {
    markIntroSeen();
    this.stopWatchers();
    this.setState('leaving');
    const { root, video } = this;
    if (!root || !video) return;
    if (root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    // A film that has come to its end brings the music to an end itself.
    if (!matched) this.fadeSound();
    // A skipped film freezes, unless it can be heard: then it plays on while it fades.
    if (!matched && video.muted) video.pause();
    if (this.events.isSceneReady()) {
      const fresh = !this.handedOff;
      this.handOff(matched);
      // Never fade onto a canvas that has not drawn yet.
      if (fresh) await frames(3);
    }
    root.classList.add('leaving');
    window.clearTimeout(this.fadeTimer);
    this.fadeTimer = window.setTimeout(() => {
      root.hidden = true;
      root.classList.remove('leaving');
      if (!matched) video.pause();
      if (stopLoading) {
        // Frees the line; a replay sets the source again.
        video.removeAttribute('src');
        video.load();
      }
      this.setState('done');
    }, FADE_OUT_MS);
  }

  private onKey(e: KeyboardEvent) {
    if (!this.active) return;
    if (e.key === 'Escape' || (e.key === 'Enter' && e.target !== this.playBtn && e.target !== this.soundBtn)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.skip();
    } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.stopImmediatePropagation();
      this.soundBtn?.click();
    } else if (e.key !== 'Tab' && e.key !== 'Enter' && (e.key !== ' ' || !this.root?.contains(e.target as Node))) {
      // Nothing else should reach the HUD while the video covers it.
      e.stopImmediatePropagation();
    }
  }
}
