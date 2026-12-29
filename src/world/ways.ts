/**
 * How to get from anywhere in the world to anywhere else: out of the scene
 * that is on screen, across space, and into the next, one leg at a time. Whoever
 * changes their mind on the way goes on from wherever they have got to. The
 * scenes know how to climb out and come down; this knows the order. What is on
 * screen while it happens is src/stores/world.svelte.ts, and scripts/world/check.ts
 * sends impatient travellers through it.
 */
import { addressOf, closest, LINE, type Spot, type StopId } from './stops';

export type SceneId = 'pad' | 'space' | 'line' | 'base' | 'place' | 'out';

/** Every scene: from its own view up to the one it hands over at, and back down. False: it cannot be shown here. */
interface Guest {
  /** Bring it in, under whatever is on screen: only what does not disturb that. */
  load(): void;
  /** Make it ready, now: drawn, and waiting at the top. No, if it cannot be, or was let go again before it was. */
  ready(): Promise<boolean>;
  up(): Promise<void>;
  down(): Promise<void>;
  /** Nobody is there any more: give back what it holds. */
  off(): void;
  /** What is open there. */
  open(at?: string): void | Promise<void>;
}
export interface SpaceScene {
  /** Everything of it has loaded. */
  ready: Promise<void>;
  /** Place the camera at the handover, or at the Moon if the landing failed. */
  put(where: 'pad' | 'moon' | 'pole' | 'far' | 'orbit'): void;
  /** Over the coast, or in front of the Moon, it is there before it has quite stopped, and goes on drifting closer until the next leg. */
  fly(to: 'earth' | 'moon' | 'roman' | 'coast' | 'pad' | 'pole' | 'far'): Promise<void>;
  /** Stop where it is: it is wanted somewhere else. */
  halt(): void;
  /** The photographs of the ground under a way down. */
  prepare(where: 'pad' | 'pole'): Promise<void>;
}
/** The way out past the planets (out.ts), Starship ahead all along it. */
export interface OutScene {
  ready: Promise<void>;
  readonly atHome: boolean;
  readonly now: { km: number; speed: number };
  readonly next: { id: string; km: number } | null;
  steer: { x: number; y: number; boost: boolean };
  lean(x: number, y: number): void;
  /** Low over the Earth, or by whatever else she sets out from. */
  enter(from?: string): void;
  /** Past every one of them, to where the pictures begin. No, if it was stopped on the way. */
  sail(): Promise<boolean>;
  /** The same in a few seconds. */
  rush(): Promise<boolean>;
  halt(): void;
  /** Round, and back to where space sees the Earth from far out. */
  home(): Promise<void>;
  leave(): void;
}
export interface LineScene {
  ready: Promise<void>;
  readonly along: number;
  readonly nearestId: string;
  /** Out of the planets, with Starship ahead and the first of the pictures in the distance. */
  arrive(): void;
  /** She flies up to a picture. No, if it was stopped on the way. */
  sail(id: string): Promise<boolean>;
  /** Out of the back of a picture that she has flown through, with the next one ahead. */
  through(id: string): void;
  /** Only the pictures in which people have found something. */
  people: boolean;
  /** Get the folded photograph ready before it takes over from the viewer. */
  prepareExit(id: string): void;
  /** Looking back at Earth from the tracker ('space') or the returning
   * planet flight ('home'), or with a named picture filling the screen. */
  enter(from: 'space' | string): void;
  go(id: string): Promise<void>;
  halt(): void;
  /** Back to where Earth is a dot, and space takes over. */
  back(): Promise<void>;
  /** On, until the picture fills the screen as it was released. */
  into(id: string): Promise<void>;
  /** And from there back to where it hangs. */
  outOf(id: string): Promise<void>;
  leave(): void;
}
export interface PlaceScene {
  /** Save any final movement before pushing a new history entry. */
  remember?(): void;
  /** Resolves false if the 3D scene failed or a new destination interrupted it.
   * Direct visits still show the picture and let the visitor retry. */
  open(id: string, people: boolean): Promise<boolean>;
  /** She flies in it by herself for a while, and then through it, out of its back: yes, once she is. No, if somebody has her, or goes elsewhere. For good: she stays in it. */
  sail(forGood: boolean): Promise<boolean>;
  halt(): void;
  /** Flat again, filling the screen. */
  fold(): Promise<void>;
  close(): void;
}

/** What the ways need of the page round them. */
export interface Host {
  /** The address, as it is now, and changed: a step to go back through, or not. */
  address(): string;
  setAddress(next: string, push: boolean): void;
  /** The tracker may load now: until then it leaves the network and the graphics to the scene that was asked for. */
  release(): void;
  /** There is something to be drawn with, and nothing more, yet. */
  wake(): void;
  /** Roman's story, over the tracker. */
  storyOn(): boolean;
  openStory(from: number): void;
  closeStory(): void;
}
/** Where in its story Roman is when it has been flown to, screens of scroll. */
export const ROMAN_AT = 3.95;
export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** True if it is there already. */
const soon = (p: Promise<boolean>) => Promise.race([p, wait(60).then(() => false)]);
type Over = 'pad' | 'base' | 'place';

export abstract class Ways {
  /** Where you are, or on the way to. */
  abstract stop: StopId;
  /** What is on screen. The tracker draws space and the line; the others are over it. */
  abstract scene: SceneId;
  /** Between two places. */
  abstract going: boolean;
  /** Going, and what is ahead is still loading. */
  abstract slow: boolean;
  /** The picture in front, in deep space. */
  abstract near: string;
  /** Deep space, with what people have found in it. */
  abstract people: boolean;
  /** Which of the frames over the tracker can be seen. */
  abstract shown: Record<Over, boolean>;
  /** The Moon could not be shown here. */
  abstract baseless: boolean;
  /** She flies by herself, on and on, and nobody has gone anywhere. */
  abstract riding: boolean;

  /** Somebody has got somewhere (set by the app). */
  onArrive: ((at: Spot) => void) | null = null;
  /** Bring in the line through the pictures (set by the app). */
  wantLine: (() => void) | null = null;
  /** And the way out past the planets. */
  wantOut: (() => void) | null = null;
  pad: Guest | null = null;
  base: Guest | null = null;
  // Space, the planets and the picture line share one renderer. A user can
  // choose any of them while it is still starting, even on a device where
  // WebGL never starts. Waiting here must not spin a retry timer forever.
  private signal!: () => void;
  private readonly attached = new Promise<void>((resolve) => { this.signal = resolve; });
  private tracker: SpaceScene | null = null;
  get space() { return this.tracker; }
  attach(space: SpaceScene) {
    this.tracker = space;
    this.signal();
  }
  line: LineScene | null = null;
  out: OutScene | null = null;
  place: PlaceScene | null = null;
  protected goal: Spot | null = null;
  /** A second key press steps from the requested picture, even before the gallery loads. */
  get galleryGoal(): Readonly<Spot> | null { return this.goal?.stop === 'deep' ? this.goal : null; }
  private running = false;
  /** A scene may keep loading for later. A change of course should release
   * the flight that's waiting to enter it immediately. */
  private cancelTransfer: (() => void) | null = null;
  private async waitForScene<T>(ready: Promise<T>, abandon = () => true) {
    const cancelled = new Promise<void>(done => {
      this.cancelTransfer = () => { if (abandon()) done(); };
    });
    try { return await Promise.race([ready, cancelled]); }
    finally { this.cancelTransfer = null; }
  }
  /** Start when this particular trip to Earth finishes. A newer choice supersedes it. */
  private flyAt: Spot | null = null;

  constructor(protected readonly host: Host, /** Where the page opened. */ readonly start: Spot, /** How long one scene takes to come up over another, ms. */ protected readonly blend: number, public at: Spot = start) {}

  /** Go somewhere. */
  go(to: Spot, push = true) {
    if (push && this.scene === 'place' && !this.going) this.place?.remember?.();
    // A failed frame lasts for one visit. An explicit return can try again.
    if (to.stop === 'moon') this.baseless = false;
    if (to.stop === 'deep') { const near = closest(to.at ?? to.near ?? this.near, to.people); to = { ...to, near, at: to.at && near === to.at ? to.at : undefined }; this.people = !!to.people; }
    // Along the pictures the address stays the same: nothing to go back through.
    if (push && addressOf(to) !== this.host.address()) this.host.setAddress(addressOf(to), true);
    this.goal = to;
    this.stop = to.stop;
    // Back can leave deep space while a picture is still folding, waiting
    // for its preview or fading out. Start Earth now, under that same exit.
    if (to.stop !== 'deep' && (this.scene === 'place' || this.scene === 'line')) this.host.release();
    if (this.running) this.halt();
    void this.run();
  }
  /** The page has opened: to where its address says, unless something else has been chosen since. */
  begin(chosen: Spot | null = null) {
    if (this.scene === 'space') this.at = { stop: 'earth' };
    this.goal ??= this.start.stop === 'deep' ? { ...this.start, near: this.near } : this.start;
    void this.run();
    if (chosen) this.go(chosen);
  }
  /** Whatever is on its way stops where it is: something else is wanted. */
  private halt() {
    this.riding = false;
    this.cancelTransfer?.();
    this.space?.halt(); this.line?.halt(); this.out?.halt(); this.place?.halt();
  }

  // ── By herself ──
  /** The last picture she has flown through. */
  private behind: string | null = null;
  /** Starship goes on by herself from wherever this is, outward: off the Earth, past the planets, and through one picture after another. Until somebody goes anywhere. */
  async ride() {
    if (this.riding) return;
    if (this.running) {
      // The dock is live while the camera is still settling over Earth.
      if (this.scene === 'space' && this.goal?.stop === 'earth') {
        this.flyAt = this.goal;
        this.space?.halt();
      }
      return;
    }
    this.running = this.riding = true;
    this.behind = null;
    // A pad launch already pushed a visit. Starting among the pictures
    // keeps one way back to the pilot's view, not a step per flyby.
    let keepStart = this.scene === 'place' || this.scene === 'line';
    const settle = (at: Spot) => {
      this.at = at;
      this.stop = at.stop;
      this.near = at.near ?? at.at ?? this.near;
      const url = addressOf(at);
      if (url === this.host.address()) return;
      this.host.setAddress(url, keepStart);
      keepStart = false;
    };
    try { for (let n = 0; this.riding && !this.goal && n < 400; n++) if (!(await this.stretch(settle))) break; } catch (e) { console.warn('world', e); }
    this.running = this.riding = false;
    this.tidy();
    if (this.goal) void this.run();
  }
  /** Somebody has taken her, or the next stretch is not to begin: she stays where she is. */
  rest() { if (this.riding) this.halt(); }
  /** One stretch of it. False: it is over. */
  private async stretch(settle: (at: Spot) => void): Promise<boolean> {
    const s = this.scene, on = () => this.riding && !this.goal;
    if (s === 'pad' || s === 'base' || s === 'space') {
      const from = s === 'space' ? this.at.stop : s === 'pad' ? 'earth' : 'moon';
      this.host.wake();
      if (s === 'base') await this.base!.up();
      if (on()) await this.patient(this.waitForScene(this.outUp()));
      if (!on()) { if (s === 'base') await this.base!.down(); return false; }
      this.out!.enter(from);
      this.scene = 'out';
      settle({ stop: from === 'moon' || from === 'roman' ? from : 'earth' });
      if (s !== 'space') void this.fade(s, false);
      return on();
    }
    if (s === 'out') {
      if (!(await this.out!.sail()) || !on()) return false;
      await this.waitForScene(this.lineUp());
      if (!on()) return false;
      this.line!.people = this.people = false;
      this.line!.arrive();
      this.out!.leave();
      this.scene = 'line';
      settle({ stop: 'deep', near: LINE[0].id });
      return on();
    }
    if (s === 'line') {
      const i = this.behind ? LINE.findIndex((p) => p.id === this.behind) + 1 : Math.max(0, LINE.findIndex((p) => p.id === this.near)), id = LINE[i]?.id;
      if (!id) return false;
      this.line!.people = this.people = false;
      const came = this.place!.open(id, false);
      if (!(await this.line!.sail(id)) || !on()) { this.place!.close(); return false; }
      settle({ stop: 'deep', near: id });
      await this.line!.into(id);
      const ready = on() && await this.patient(came);
      if (!ready || !on()) {
        // The photograph is already in view. Keep flying past it if its
        // terrain never arrived. A destination the pilot chose wins here.
        this.place!.close();
        await this.line!.outOf(id);
        if (!on()) return false;
        this.behind = id;
        if (i + 1 < LINE.length) return true;
        this.line!.halt();
        return false;
      }
      await this.fade('place', true);
      if (on()) settle({ stop: 'deep', at: id });
      else this.at = { stop: 'deep', at: id };
      this.line!.leave();
      return on();
    }
    const id = this.at.at!, last = id === LINE[LINE.length - 1].id;
    if (this.people || !(await this.place!.sail(last)) || !on()) return false;
    this.host.wake();
    await this.waitForScene(this.lineUp());
    if (!on()) return false;
    this.line!.through(id);
    this.behind = id;
    this.scene = 'line';
    settle({ stop: 'deep', near: id });
    await this.fade('place', false);
    this.place!.close();
    return on();
  }

  /** Starship has reached orbit: out of the film, and there is the globe. */
  async orbit() {
    if (this.scene !== 'pad' || this.running) return;
    this.running = true;
    try {
      this.host.release();
      await this.waitForScene(this.spaceUp());
      // Back can reopen the pad while the tracker is still starting.
      if (this.goal) return;
      this.space!.put('orbit');
      this.stop = 'earth';
      this.at = { stop: 'earth' };
      this.scene = 'space';
    } finally {
      this.running = false;
      if (this.goal) void this.run();
    }
    await this.fade('pad', false);
  }
  /** It is somewhere else now, by a way of its own (a story's end): only the address is behind. */
  settle(at: Spot) {
    this.at = at;
    this.goal = null;
    this.stop = at.stop;
    if (addressOf(at) !== this.host.address()) this.host.setAddress(addressOf(at), false);
  }

  private async run() {
    if (this.running || !this.goal) return;
    this.running = true;
    try {
      for (let n = 0; this.goal && n < 200; n++) {
        const g: Spot = this.goal;
        this.going = true;
        let there = false;
        try { there = await this.leg(g); } catch (e) { console.warn('world', e); await wait(400); if (this.goal === g && n > 3) { this.goal = null; break; } }
        if (there && this.goal === g) { this.at = g; this.goal = null; this.onArrive?.(g); }
      }
    } finally { this.running = false; this.going = this.slow = false; this.tidy(); }
    const launch = this.at === this.flyAt;
    this.flyAt = null;
    if (this.goal) void this.run();
    else if (launch) void this.ride();
  }

  /** Says so when it takes long. */
  private async patient<T>(p: Promise<T>): Promise<T> {
    const t = setTimeout(() => (this.slow = true), 700);
    try { return await p; } finally { clearTimeout(t); this.slow = false; }
  }
  /** One of the frames over the tracker, up or away. The tracker draws underneath meanwhile: it is told first when one goes, and last when one comes. */
  private async fade(which: Over, on: boolean) {
    const n = ++this.veil[which], mine = () => this.veil[which] === n;
    if (!on) await wait(150);
    // (Somebody may be back there before it has gone.)
    if (!mine()) return;
    this.shown = { ...this.shown, [which]: on };
    await wait(this.blend);
    if (on) this.scene = which; else if (mine()) this.tidy();
  }
  private veil: Record<Over, number> = { pad: 0, base: 0, place: 0 };
  /** What nobody is at, or on the way to, gives back what it holds. */
  private tidy() {
    if (this.scene !== 'pad' && this.goal?.stop !== 'pad' && !this.shown.pad) this.pad?.off();
    if (this.scene !== 'base' && this.goal?.stop !== 'moon' && !this.shown.base) this.base?.off();
  }

  /** One leg of the way there. True once there. */
  private async leg(g: Spot): Promise<boolean> {
    const s = this.scene, a = this.at, there = () => this.goal === g;
    // ── Out of wherever this is ──
    if (s === 'out') {
      const out = this.out!;
      if (g.stop === 'deep') {
        if (!out.atHome && (!(await out.rush()) || !there())) return false;
        await this.patient(this.waitForScene(this.lineUp()));
        if (!there()) return false;
        if (out.atHome) this.line!.enter('home');
        else this.line!.arrive();
        out.leave();
        this.scene = 'line';
        this.at = { stop: 'deep', people: g.people };
        return false;
      }
      this.host.release();
      await Promise.all([out.home(), this.patient(this.waitForScene(this.spaceUp()))]);
      if (!there()) return false;
      this.space!.put('far');
      out.leave();
      this.scene = 'space';
      this.at = { stop: 'earth' };
      return false;
    }
    if ((s === 'pad' && g.stop !== 'pad') || (s === 'base' && g.stop !== 'moon')) {
      const pad = s === 'pad', from = pad ? this.pad! : this.base!;
      const home = pad ? 'pad' : 'moon', edge = pad ? 'pad' : 'pole';
      this.host.release();
      await from.up();
      // Every onward destination shares this climb. Only a return to the
      // surface needs to abandon the transfer while the tracker loads.
      const returning = () => this.goal?.stop === home;
      const ready = !returning() && await this.patient(this.waitForScene(this.spaceUp().then(async () => {
        if (this.scene !== s || returning()) return false;
        await this.space!.prepare(edge);
        return true;
      }), returning));
      if (returning()) { await from.down(); return false; }
      if (!ready) return false;
      this.space!.put(edge);
      this.scene = 'space';
      this.at = { stop: home };
      void this.fade(s, false);
      return false;
    }
    if (s === 'place' && (g.stop !== 'deep' || g.at !== a.at || !!g.people !== !!a.people)) {
      const id = a.at!;
      // From one picture straight into the next, and between NASA's and people's of the same one.
      if (g.stop === 'deep' && g.at) {
        // The viewer changes immediately. Keep the ring and a quick trip
        // back to the gallery on this picture while its 3D scene loads.
        const came = this.place!.open(g.at, !!g.people);
        this.near = g.at;
        this.at = g;
        await came;
        return there();
      }
      if (g.stop === 'deep') this.host.wake();
      await this.place!.fold();
      await this.patient(this.lineUp(id));
      this.line!.enter(id);
      this.scene = 'line';
      this.at = { stop: 'deep', near: id, people: a.people };
      await this.fade('place', false);
      this.place!.close();
      await this.line!.outOf(id);
      return false;
    }
    if (s === 'line' && g.stop !== 'deep') {
      // Back can precede the first preview, even the renderer attaching.
      await Promise.all([this.line?.back(), this.patient(this.waitForScene(this.spaceUp()))]);
      if (!there()) return false;
      this.space!.put('far');
      this.line?.leave();
      this.scene = 'space';
      this.at = { stop: 'earth' };
      return false;
    }
    if (s === 'space') {
      await this.patient(this.spaceUp());
      return there() ? this.across(g, a) : false;
    }
    // ── Among the pictures, and into one ──
    if (s === 'line') {
      await this.patient(this.waitForScene(this.lineUp()));
      if (!there()) return false;
      this.line!.people = !!g.people;
      await this.line!.go(g.near!);
      if (!there()) return false;
      this.near = g.near!;
      this.at = { stop: 'deep', near: g.near, people: g.people };
      if (!g.at) return true;
      const id = g.at, came = this.place!.open(id, !!g.people);
      await this.line!.into(id);
      if (there()) await this.patient(came);
      if (!there()) { this.place!.close(); await this.line!.outOf(id); return false; }
      await this.fade('place', true);
      this.at = { stop: 'deep', at: id, people: g.people };
      this.line!.leave();
      return there();
    }
    // ── There already, for something else ──
    if (s === 'pad') { await this.pad!.open(g.at); return there(); }
    if (s === 'base') {
      // Straight here, from a link: it comes up out of the dark, and the view down to it.
      this.base!.load();
      const ready = await this.patient(this.waitForScene(this.base!.ready()));
      if (!there()) return false;
      if (ready) {
        await this.base!.down();
        if (there()) await this.base!.open(g.at);
        return there();
      }
      this.baseless = true;
      this.host.release();
      await this.patient(this.spaceUp());
      // The close-up at the pole requires terrain that may be offline too.
      this.space!.put('moon');
      this.scene = 'space';
      this.at = { stop: 'moon' };
      await this.fade('base', false);
      return false;
    }
    this.near = g.at!;
    return there();
  }

  /** From space to wherever it is. */
  private async across(g: Spot, a: Spot): Promise<boolean> {
    const there = () => this.goal === g, space = this.space!;
    if (g.stop === 'earth' || g.stop === 'roman') {
      // Its story, from the beginning, when that is what the address asks for; from here on, once there.
      const story = g.at === 'story' || g.at === 'path';
      const from = g.at === 'path' ? 1.3 : a.stop === 'roman' && !a.at ? ROMAN_AT : 0;
      if (story && this.host.storyOn()) {
        if (g.at !== a.at) this.host.openStory(from);
        return there();
      }
      if (this.host.storyOn()) this.host.closeStory();
      // Turned back halfway, it is nowhere in particular: as good as at Earth.
      if (!story) {
        this.at = { stop: 'earth' };
        if (g !== this.flyAt) await space.fly(g.stop);
        return there();
      }
      if (a.stop !== 'roman' && a.stop !== 'earth') { this.at = { stop: 'earth' }; await space.fly('earth'); }
      if (there()) this.host.openStory(from);
      return there();
    }
    if (this.host.storyOn()) this.host.closeStory();
    if (g.stop === 'pad') {
      // Not there yet: over the coast first, and it is made ready there. Doing that takes the whole machine for a moment, which nobody should notice on the way.
      this.at = { stop: 'earth' };
      const ready = await soon(this.pad!.ready());
      if (!there()) return false;
      if (!ready) { await space.fly('coast'); if (!there()) return false; }
      this.pad!.load();
      const ok = await this.patient(this.waitForScene(this.pad!.ready()));
      if (!there()) return false;
      await space.fly('pad');
      if (!there()) return false;
      await Promise.all([this.fade('pad', true), ok ? this.pad!.down() : null]);
      await this.pad!.open(this.goal?.stop === 'pad' ? this.goal.at : undefined);
      this.at = { stop: 'pad' };
      return there();
    }
    if (g.stop === 'moon') {
      if (!this.baseless) this.base!.load();
      if (a.stop !== 'moon') { this.at = { stop: 'earth' }; await space.fly('moon'); }
      if (!there()) return false;
      this.at = { stop: 'moon' };
      if (this.baseless) return true;
      const ok = await this.patient(this.waitForScene(this.base!.ready()));
      if (!there()) return false;
      if (!ok) { this.baseless = true; this.base!.off(); return true; }
      await space.fly('pole');
      if (!there()) return false;
      await Promise.all([this.fade('base', true), this.base!.down()]);
      if (there()) await this.base!.open(g.at);
      return there();
    }
    void this.lineUp();
    this.at = { stop: 'earth' };
    await space.fly('far');
    if (!there()) return false;
    await this.patient(this.waitForScene(this.lineUp()));
    if (!there()) return false;
    this.line!.enter('space');
    this.scene = 'line';
    this.at = { stop: 'deep', people: g.people };
    return false;
  }
  /** The tracker, once it is there at all. */
  private async spaceUp() { if (!this.space) await this.attached; await this.space!.ready; }
  private async lineUp(folded?: string) {
    if (!this.wantLine) await this.attached;
    this.wantLine!();
    if (folded) this.line!.prepareExit(folded);
    await this.line!.ready;
  }
  private async outUp() { if (!this.wantOut) await this.attached; this.wantOut!(); await this.out!.ready; }
}
