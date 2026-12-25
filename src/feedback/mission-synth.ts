/**
 * Command's sounds, made here rather than sampled, so there is nothing to
 * download. Low, short and few: telemetry tones for the radio, noise for
 * anything felt through the structure, and one interval (D and A) under all of
 * it so two at once still agree. When to play them is in game/sound-cues.ts.
 */
import type { Held, SoundCue } from '../game/sound-cues';

const LEVEL = 1.4;

export class MissionSynth {
  private out: GainNode;
  private wet: GainNode;
  private noise: AudioBuffer;
  private held: Record<keyof Held, GainNode>;

  constructor(private ctx: BaseAudioContext) {
    const press = ctx.createDynamicsCompressor();
    press.threshold.value = -14; press.ratio.value = 6; press.attack.value = 0.004; press.release.value = 0.2;
    this.out = ctx.createGain();
    this.out.gain.value = LEVEL;
    this.out.connect(press).connect(ctx.destination);
    const n = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    // A short, dark room.
    const room = ctx.createConvolver(), len = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); let lp = 0; for (let i = 0; i < len; i++) { lp += 0.25 * (Math.random() * 2 - 1 - lp); x[i] = lp * Math.pow(1 - i / len, 3); } }
    room.buffer = ir;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.35;
    this.wet.connect(room).connect(this.out);
    this.held = this.layers();
  }

  /** Master level, eased; 0 is silence. */
  level(on: boolean, ease = 0.15) { this.out.gain.setTargetAtTime(on ? LEVEL : 0, this.ctx.currentTime, ease); }

  hold(h: Held) {
    const t = this.ctx.currentTime;
    for (const k of Object.keys(this.held) as (keyof Held)[]) this.held[k].gain.setTargetAtTime(h[k], t, k === 'bed' ? 1.2 : k === 'threat' || k === 'storm' ? 0.6 : 0.09);
  }

  private to(gain: number, wet = true) { const g = this.ctx.createGain(); g.gain.value = gain; g.connect(this.out); if (wet) g.connect(this.wet); return g; }

  /** One note with a soft edge at both ends. */
  private note(at: number, f: number, dur: number, vol: number, type: OscillatorType = 'sine', f2 = f, cut = 0) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, at);
    if (f2 !== f) o.frequency.exponentialRampToValueAtTime(f2, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + Math.min(0.012, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    let last: AudioNode = o;
    if (cut) { const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cut; last = o.connect(lp); }
    last.connect(g).connect(this.to(1));
    o.start(at); o.stop(at + dur + 0.02);
  }

  /** A stretch of noise through a filter that may move. */
  private hiss(at: number, dur: number, vol: number, type: BiquadFilterType, f: number, f2 = f, q = 0.7, attack = 0.005) {
    const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; s.loop = true;
    b.type = type; b.Q.value = q;
    b.frequency.setValueAtTime(f, at);
    if (f2 !== f) b.frequency.exponentialRampToValueAtTime(f2, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(b).connect(g).connect(this.to(1));
    s.start(at, Math.random()); s.stop(at + dur + 0.02);
  }

  play(cue: SoundCue, at = this.ctx.currentTime + 0.01) {
    const D = 293.66, A = 440;
    switch (cue) {
      case 'orbit': // Let go of the ship: a clunk, then the first tones home.
        this.hiss(at, 0.35, 0.5, 'lowpass', 380, 90);
        this.note(at, 98, 0.4, 0.4, 'triangle', 55);
        [D, A, D * 2].forEach((f, i) => this.note(at + 0.45 + i * 0.16, f, 0.7, 0.16));
        break;
      case 'contact': // A carrier found.
        this.note(at, A * 2, 0.09, 0.12); this.note(at + 0.13, D * 4, 0.16, 0.12);
        break;
      case 'order':
        this.note(at, D * 3, 0.06, 0.2, 'triangle');
        break;
      case 'shutter':
        this.hiss(at, 0.035, 0.9, 'bandpass', 2600, 2600, 1.4, 0.001);
        this.hiss(at + 0.085, 0.05, 0.75, 'bandpass', 1500, 1500, 1.4, 0.001);
        break;
      case 'cover':
        this.note(at, 140, 0.45, 0.14, 'sawtooth', 190, 700); this.hiss(at + 0.42, 0.06, 0.35, 'lowpass', 900, 300, 0.7, 0.001);
        break;
      case 'downlink': // A burst of data, then what it brought.
        for (let i = 0; i < 9; i++) this.note(at + i * 0.045, [D * 4, A * 4, D * 6, A * 2][(i * 7) % 4], 0.035, 0.06, 'square', undefined, 4200);
        this.note(at + 0.46, D * 2, 0.5, 0.15); this.note(at + 0.56, A * 2, 0.7, 0.13);
        break;
      case 'burn': // Felt, not heard: thrust through the frame.
        this.hiss(at, 2.1, 0.75, 'lowpass', 160, 420, 0.9, 0.25);
        this.hiss(at, 1.6, 0.22, 'bandpass', 900, 600, 0.6, 0.2);
        this.note(at, 73, 1.9, 0.3, 'triangle', 82);
        break;
      case 'dock':
        this.hiss(at, 0.12, 0.8, 'lowpass', 700, 120, 0.8, 0.001);
        this.note(at, 120, 0.5, 0.5, 'triangle', 48);
        for (let i = 0; i < 4; i++) this.hiss(at + 0.42 + i * 0.09, 0.035, 0.3, 'bandpass', 1700, 1100, 2, 0.001);
        this.note(at + 0.9, D, 0.9, 0.16); this.note(at + 0.9, A, 0.9, 0.13);
        break;
      case 'found': // Something is there: two tones that do not belong together.
        this.note(at, 220, 0.9, 0.2, 'triangle'); this.note(at + 0.02, 233.1, 0.9, 0.18, 'triangle');
        this.note(at + 0.5, 165, 1.2, 0.2, 'triangle', 155);
        break;
      case 'arrival':
      case 'alarm':
        for (let i = 0; i < 3; i++) { this.note(at + i * 0.3, 587, 0.13, 0.17, 'square', 587, 1500); this.note(at + i * 0.3 + 0.13, 415, 0.13, 0.17, 'square', 415, 1500); }
        if (cue === 'arrival') this.note(at, 87, 1.4, 0.35, 'triangle', 73);
        break;
      case 'dazzle': // The camera overloads.
        this.hiss(at, 0.9, 0.5, 'bandpass', 5200, 700, 3, 0.004);
        this.note(at, 1900, 0.7, 0.11, 'sawtooth', 160, 3000);
        this.note(at + 0.05, 92, 0.9, 0.35, 'triangle', 61);
        break;
      case 'evade':
        this.hiss(at, 1.1, 0.35, 'lowpass', 700, 180, 0.8, 0.05);
        this.note(at, 415, 0.8, 0.15, 'triangle', 262);
        break;
      case 'clear':
        this.note(at, D, 0.5, 0.15); this.note(at + 0.16, A, 0.8, 0.15);
        break;
      case 'latch':
        this.hiss(at, 0.09, 0.7, 'lowpass', 900, 160, 0.8, 0.001); this.note(at, 130, 0.35, 0.4, 'triangle', 62);
        this.note(at + 0.35, D * 2, 0.4, 0.14); this.note(at + 0.47, A * 2, 0.6, 0.12);
        break;
      case 'good':
        this.note(at, D * 2, 0.3, 0.13); this.note(at + 0.12, A * 2, 0.5, 0.12);
        break;
      case 'win':
        [D / 2, D, A, D * 2, 739.99, A * 2].forEach((f, i) => this.note(at + i * 0.13, f, 2.4 - i * 0.13, i ? 0.13 : 0.22, i ? 'sine' : 'triangle'));
        this.hiss(at + 0.6, 1.8, 0.03, 'highpass', 5000, 7000, 0.5, 0.6);
        break;
      case 'lose':
        [A, 349.23, D, 146.83].forEach((f, i) => this.note(at + i * 0.32, f, 1.3, 0.16, 'triangle', f * 0.985));
        break;
    }
  }

  /** The rings of a lap: up a five-note scale, so that a clean lap is a tune that climbs. */
  ring(n: number, missed: boolean, at = this.ctx.currentTime + 0.005) {
    if (missed) { this.note(at, 185, 0.34, 0.2, 'triangle', 139); this.hiss(at, 0.12, 0.25, 'lowpass', 500, 160, 0.8, 0.002); return; }
    const f = 293.66 * 2 ** (Math.floor(n / 5) % 3 + [0, 2, 4, 7, 9][n % 5] / 12); this.note(at, f, 0.75, 0.15); this.note(at, f * 2, 0.4, 0.05); this.note(at + 0.055, f * 1.5, 0.6, 0.06);
    this.hiss(at, 0.42, 0.10, 'bandpass', 700, 3200, 0.9, 0.09);
  }

  /** The held sounds, always running and silent until asked for. */
  private layers(): Record<keyof Held, GainNode> {
    const c = this.ctx;
    const make = (wet = false) => { const g = c.createGain(); g.gain.value = 0; g.connect(this.to(1, wet)); return g; };
    const osc = (f: number, type: OscillatorType, vol: number, to: AudioNode) => { const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = f; g.gain.value = vol; o.connect(g).connect(to); o.start(); return { o, g }; };
    const wind = (type: BiquadFilterType, f: number, q: number, vol: number, to: AudioNode) => { const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = vol; s.connect(b).connect(g).connect(to); s.start(); return g; };
    /** Swing a level up and down. */
    const swing = (g: GainNode, hz: number, depth: number, type: OscillatorType = 'sine') => { const o = c.createOscillator(), d = c.createGain(); o.type = type; o.frequency.value = hz; d.gain.value = depth; o.connect(d).connect(g.gain); o.start(); };

    const bed = make();
    osc(146.83, 'sine', 0.009, bed); osc(220.4, 'sine', 0.006, bed); swing(osc(73.4, 'triangle', 0.016, bed).g, 0.07, 0.006);
    wind('lowpass', 420, 0.5, 0.007, bed);

    const threat = make();
    swing(osc(110, 'triangle', 0.026, threat).g, 1.1, 0.026); swing(osc(116.5, 'triangle', 0.018, threat).g, 1.1, 0.018);

    const motor = make();
    osc(188, 'triangle', 0.05, motor); osc(377, 'sawtooth', 0.008, motor); swing(wind('bandpass', 1100, 2.5, 0.05, motor), 9, 0.025);

    const thrust = make();
    wind('lowpass', 300, 0.8, 0.4, thrust); wind('bandpass', 850, 0.6, 0.09, thrust); osc(73, 'triangle', 0.1, thrust);

    // Clicks at random moments, eight seconds of them, over again.
    const storm = make(), n = c.sampleRate * 8, clicks = c.createBuffer(1, n, c.sampleRate), x = clicks.getChannelData(0), s = c.createBufferSource();
    for (let i = 0; i < 190; i++) { const p = Math.floor(Math.random() * (n - 400)), v = 0.15 + Math.random() * Math.random() * 0.6; for (let j = 0; j < 260; j++) x[p + j] += v * (Math.random() * 2 - 1) * Math.exp(-j / 45); }
    s.buffer = clicks; s.loop = true;
    const sg = c.createGain(); sg.gain.value = 0.4; s.connect(sg).connect(storm); s.start();
    wind('bandpass', 2400, 0.4, 0.03, storm);

    const data = make();
    swing(osc(1174.7, 'square', 0.006, data).g, 11, 0.006, 'square'); swing(osc(880, 'square', 0.005, data).g, 7.3, 0.005, 'square');

    return { bed, threat, motor, thrust, storm, data };
  }
}
