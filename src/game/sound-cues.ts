/**
 * What a mission sounds like, decided from the running sims. No audio here and
 * no imports but types, so a script can check it: call `hear` every frame and
 * it returns the one-off sounds to play and how loud the held ones are.
 */
import type { Sim } from './sim';
import type { RomanSim } from './roman';

export type SoundCue =
  | 'orbit' | 'contact' | 'order' | 'shutter' | 'cover' | 'downlink' | 'burn' | 'dock'
  | 'found' | 'arrival' | 'dazzle' | 'evade' | 'clear'
  | 'latch' | 'alarm' | 'good' | 'win' | 'lose';

/** The sounds held for as long as something goes on, 0 to 1 each. */
export interface Held {
  /** The quiet of the room, whenever a mission is flying. */
  bed: number;
  /** A pulse that comes up as the inspector closes. */
  threat: number;
  /** Roman's hinges turning. */
  motor: number;
  /** An engine, heard through the structure. */
  thrust: number;
  /** Particles on the detectors in the storm. */
  storm: number;
  /** The picture coming down. */
  data: number;
}
export const SILENT: Held = { bed: 0, threat: 0, motor: 0, thrust: 0, storm: 0, data: 0 };

/** The inspector is heard from this far out, km. */
const HEARD_KM = 6000;
/** Real seconds between two of the same sound; a fast clock crosses a contact every few seconds. */
const GAP: Partial<Record<SoundCue, number>> = { contact: 5, order: 0.08, shutter: 0.6, good: 1 };

const clamp = (x: number) => Math.min(1, Math.max(0, x));

export class MissionEars {
  private sim: Sim | null = null;
  private was = { contact: '', hits: 0, shots: 0, home: 0, dv: 0, mode: '', rv: 0, evades: 0, open: true, orders: 0, over: false };
  private roman: RomanSim | null = null;
  private rwas = { line: 0, moving: false, shooting: false, over: false };
  private last = new Map<SoundCue, number>();

  /** `wall`: real seconds. `jumping`: the clock is crossing hours, so passing contacts are not worth a sound each. */
  hear(sim: Sim | null, roman: RomanSim | null, wall: number, jumping: boolean): { cues: SoundCue[]; held: Held } {
    const cues: SoundCue[] = [], held = { ...SILENT };
    if (sim) this.lookout(sim, jumping, cues, held); else this.sim = null;
    if (roman) this.flagship(roman, cues, held); else this.roman = null;
    return { cues: cues.filter((c) => this.due(c, wall)), held };
  }

  private due(c: SoundCue, wall: number) {
    const last = this.last.get(c);
    if (last != null && wall - last < (GAP[c] ?? 0)) return false;
    this.last.set(c, wall);
    return true;
  }

  private lookout(sim: Sim, jumping: boolean, cues: SoundCue[], held: Held) {
    const ins = sim.inspector, w = this.was;
    const now = {
      contact: sim.contact?.id ?? '', hits: sim.hits, shots: sim.shots, home: sim.home, dv: sim.dv, mode: ins.mode as string,
      rv: sim.rv?.idx ?? 0, evades: sim.rv?.evades ?? 0, open: sim.shutterOpen, orders: sim.orders.length, over: !!sim.outcome,
    };
    this.was = now;
    if (this.sim !== sim) {
      this.sim = sim;
      // One already flying, picked up again, has nothing new to say.
      if (sim.t - sim.t0 < 5) cues.push('orbit');
    } else if (now.over && !w.over) cues.push(sim.outcome === 'won' ? 'win' : sim.outcome === 'lost-sensor' ? 'dazzle' : 'lose', ...(sim.outcome === 'lost-sensor' ? ['lose' as const] : []));
    else if (!now.over) {
      if (now.hits > w.hits) cues.push('dazzle');
      if (now.rv > w.rv) cues.push('dock');
      if (now.evades < w.evades) cues.push('evade');
      if (now.mode !== w.mode) {
        if (w.mode === 'dormant') cues.push('found');
        else if (now.mode === 'shadow') cues.push('arrival');
        else if (now.mode === 'dry') cues.push('clear');
      }
      if (now.dv < w.dv - 0.01) cues.push('burn');
      if (now.home > w.home) cues.push('downlink');
      else if (now.contact && now.contact !== w.contact && !jumping) cues.push('contact');
      if (now.shots > w.shots) cues.push('shutter');
      if (now.open !== w.open) cues.push('cover');
      if (now.orders > w.orders) cues.push('order');
    }
    if (now.over) return;
    held.bed = 1;
    if ((ins.mode === 'chase' || ins.mode === 'shadow') && !ins.retask) held.threat = clamp(1 - ins.rangeKm / HEARD_KM);
  }

  private flagship(sim: RomanSim, cues: SoundCue[], held: Held) {
    const w = this.rwas, log = sim.log, line = log.length ? log[log.length - 1].n + 1 : 0;
    const now = { line, moving: !!sim.deploy?.moving, shooting: sim.shooting, over: !!sim.outcome };
    this.rwas = now;
    if (this.roman !== sim) {
      this.roman = sim;
      if (line <= 1) cues.push('orbit');
    } else if (now.over && !w.over) cues.push(sim.outcome === 'won' ? 'win' : 'lose');
    else if (!now.over) {
      const said = log.filter((l) => l.n >= w.line);
      if (w.moving && !now.moving) cues.push('latch');
      else if (said.some((l) => l.tone === 'bad')) cues.push('alarm');
      else if (said.some((l) => l.tone === 'good')) cues.push('good');
      else if (said.length) cues.push('contact');
      if (now.shooting && !w.shooting) cues.push('shutter');
    }
    if (now.over) return;
    held.bed = 1;
    held.motor = now.moving ? 1 : 0;
    held.thrust = sim.insertion?.on || (sim.burn && sim.burn.turn <= 0) ? 1 : 0;
    held.storm = sim.safe ? clamp(0.15 + sim.radiation / 100) : 0;
    held.data = sim.home > 0 && sim.home < 1 ? 1 : 0;
  }
}
