/**
 * Command's sound: on until muted, and only while a mission is on screen.
 * Browsers start audio from a press, so the first press anywhere readies it.
 */
import type { MissionSynth } from '../feedback/mission-synth';
import { MissionEars, SILENT, type SoundCue } from '../game/sound-cues';
import type { Sim } from '../game/sim';
import type { RomanSim } from '../game/roman';

const KEY = 'orbital_command_sound';
/** Frames stopped this long, ms: something else has the screen. */
const STALLED = 600;

function saved() { try { return localStorage.getItem(KEY) !== 'false'; } catch { return true; } }

class SoundStore {
  on = $state(saved());
  private ears = new MissionEars();
  private ctx: AudioContext | null = null;
  private synth: MissionSynth | null = null;
  private lastFrame = 0;
  private audible = false;
  private quietTimer: ReturnType<typeof setTimeout> | null = null;

  /** Once, at startup. */
  install() {
    if (typeof AudioContext === 'undefined') return;
    // Phones accept these as a press; a pointerdown they may not.
    for (const e of ['click', 'touchend', 'keydown']) addEventListener(e, () => this.ready(), { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx?.suspend(); else if (this.audible) void this.ctx?.resume(); });
  }

  toggle() {
    this.on = !this.on;
    try {
      localStorage.setItem(KEY, String(this.on));
      // The launch keeps its own setting; asking for silence, or for sound, means all of it.
      localStorage.setItem('starship-sound', this.on ? '1' : '0');
    } catch { /* not kept */ }
    if (this.on) void this.ready(); else this.hush(true);
  }

  private async ready() {
    if (!this.on) return;
    if (!this.ctx) {
      // Play alongside the listener's own music, and keep to the phone's silent switch.
      try { const s = (navigator as unknown as { audioSession?: { type: string } }).audioSession; if (s) s.type = 'ambient'; } catch { /* not settable */ }
      try { this.ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { return; }
      const ctx = this.ctx;
      // Before anything is awaited: a phone only allows it during the press itself.
      void ctx.resume().catch(() => {});
      const { MissionSynth } = await import('../feedback/mission-synth');
      this.synth = new MissionSynth(ctx);
      // Readied ahead of a mission: rest until there is one. The next frame brings it up.
      this.hush(true);
      return;
    }
    if (this.audible && this.ctx.state !== 'running' && !document.hidden) void this.ctx.resume().catch(() => {});
  }

  /** Every frame. Pass nothing while no mission is on screen. */
  frame(sim: Sim | null, roman: RomanSim | null, jumping: boolean) {
    const now = performance.now(), flying = !!(sim || roman);
    this.lastFrame = now;
    // Listening goes on while muted, so turning it on does not play what was missed.
    const { cues, held } = this.ears.hear(sim, roman, now / 1000, jumping);
    if (!this.on || !this.synth || !this.ctx) return;
    if (flying !== this.audible) this.hush(!flying);
    if (!flying) return;
    this.synth.hold(held);
    if (this.ctx.state === 'running') for (const c of cues) this.play(c);
  }

  /** Flying through a picture: how hard the engines push, 0 to 1; null when it is over. */
  voyage(push: number | null) {
    this.lastFrame = performance.now();
    if (!this.on || !this.synth || !this.ctx) return;
    if ((push != null) !== this.audible) this.hush(push == null);
    if (push != null) this.synth.hold({ ...SILENT, bed: 1, thrust: push < 0.04 ? 0 : 0.06 + 0.54 * push });
  }
  /** Something found. */
  chime() { if (this.on && this.ctx?.state === 'running') this.play('good'); }

  /** A ring of light: each a step up the scale from the last; one that was missed, a step down. */
  ring(n: number, missed = false) { if (this.on && this.ctx?.state === 'running') this.synth?.ring(n, missed); }
  /** A picture taken. */
  shutter() { if (this.on && this.ctx?.state === 'running') this.play('shutter'); }
  /** A lap over: whether there is something to cheer. */
  lap(cheer: boolean) { if (this.on && this.ctx?.state === 'running') this.play(cheer ? 'win' : 'clear'); }

  private play(c: SoundCue) { this.synth?.play(c); }

  /** Fade to silence, then let the audio hardware rest; or come back. */
  private hush(quiet: boolean) {
    this.audible = !quiet;
    if (this.quietTimer) { clearTimeout(this.quietTimer); this.quietTimer = null; }
    if (!this.synth || !this.ctx) return;
    this.synth.level(!quiet);
    if (quiet) {
      this.synth.hold(SILENT);
      const ctx = this.ctx;
      this.quietTimer = setTimeout(() => { if (!this.audible) void ctx.suspend(); }, 1500);
    } else {
      void this.ctx.resume().catch(() => {});
      this.watch();
    }
  }

  /** Starship and the story stop the globe's frames: go quiet with them. */
  private watch() {
    const check = () => {
      if (!this.audible) return;
      if (performance.now() - this.lastFrame > STALLED) { this.hush(true); return; }
      setTimeout(check, 400);
    };
    setTimeout(check, STALLED);
  }
}

export const soundStore = new SoundStore();
