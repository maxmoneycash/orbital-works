<!--
  Catch: bring the booster home to the tower, and then the ship it carried. The
  flights are src/catch/flight.ts and ship.ts, in the order run.ts gives them;
  the launch site is Starship Evolution's, in the frame under this one
  (StarshipFilm.svelte), which draws whatever it is told to. On top of it: how
  high, how fast, what fuel is left, and nothing else.
-->
<script lang="ts">
  import { onMount, untrack, type Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  import { AHEAD, HELD, STEP, type Craft, type End, type Flight, type Hand, type Wreck } from '../catch/flight';
  import { SHIP, type ShipReturn } from '../catch/ship';
  import { craft, daily, sortie } from '../catch/run';
  import { HeldControls, gamepadReader } from '../voyage/hands';
  import { catchStore, today } from '../stores/catch.svelte';
  import { soundStore } from '../stores/sound.svelte';
  import CopyLink from './shared/CopyLink.svelte';
  import { ShareFeedback } from './shared/share-feedback.svelte';
  import { ICON_SOUND_OFF, ICON_SOUND_ON } from './shared/icons';

  let { frame, ready, lift = 0, leave, loading }: {
    frame: HTMLIFrameElement | undefined;
    /** The launch site is there to be drawn on. */
    ready: boolean;
    /** Leaving: how far the camera has climbed away, 0 to 1. */
    lift?: number;
    leave: () => void;
    loading: Snippet<[number]>;
  } = $props();

  interface Site { catchBegin(o: object): object | false; catchFrame(s: object, dt: number, real: number): object | null; catchCue(k: string): void; catchSound(on: boolean): void; g3: { v: { progress?: number } | null; etx: boolean; spPre: boolean } }
  // A network error page has a window but no document readable by the game.
  const site = () => (frame?.contentDocument?.defaultView as { __starship?: Site } | null | undefined)?.__starship ?? null;
  const media = (q: string) => matchMedia(q).matches, touch = media('(pointer: coarse)'), calm = media('(prefers-reduced-motion: reduce)');
  const svg = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const I = { close: svg('<path d="M4 4l8 8M12 4l-8 8"/>'), next: svg('<path d="M3 8h10M9 4l4 4-4 4"/>'), again: svg('<path d="M12.900 8.900A5 5 0 1 1 12.200 5.200M12.600 2.600v3h-3"/>'), send: svg('<path d="M8 9.800V2.200M5.200 4.800L8 2l2.800 2.800M3.200 8.200v5.600h9.600V8.200"/>'), camera: svg('<path d="M2.200 5h2.500l1.100-1.700h4.400L11.300 5h2.500v7.700H2.200z"/><circle cx="8" cy="8.600" r="2.300"/>') };
  const SAY: Record<End, string> = { caught: 'Caught', fast: 'Too fast', missed: 'Missed the tower', tower: 'Hit the tower', arms: 'Hit the arms', ground: 'Hit the ground', dry: 'Out of fuel', wreck: 'Hit a wreck', flat: 'Belly flop' };
  const LIVES = 3;

  // ── A run: flight after flight, until three are lost ──
  let stage = $state<'wait' | 'fly' | 'end'>('wait'), n = $state(1), left = $state(LIVES), got = $state(0), day = $state(''), dark = $state(true), title = $state(''), cue = $state(''), progress = $state(0);
  let end = $state<{ how: End; off: number; fast: number; pay: number } | null>(null), burning = $state(false), kept = $state(false), revealed = $state(false);
  const over = $derived(stage === 'end' && !day && left <= 0);
  let g: Craft | null = null, wrecks: Wreck[] = [], acc = 0, since = 0, bang: [number, number, number] | null = null, gone = false, sway = 0, passed: { at: number; got: boolean }[] = [], rung = 0, cut = true, lit = false, out = false, pop = 0, picture: HTMLCanvasElement | null = null;

  function begin(f: Flight) {
    // Let go of the last flight before the fade, never of a fresh press during it.
    release();
    stage = 'wait'; dark = true; end = null; revealed = false; title = ''; cue = paused ? 'Hold to resume' : ''; picture = null; clearTimeout(timer);
    timer = window.setTimeout(() => {
      const s = site(); if (!s) return; g = craft(f, day ? [] : wrecks); acc = since = sway = 0; bang = null; gone = lit = out = false; pop = 0; passed = []; rung = 0; cut = true;
      const base = f.ship ? SHIP.held : HELD, over = base + f.high - (f.ship ? 300 : 420), [x, z] = g.line(over - base); s.catchBegin({ vehicle: f.ship ? 'ship' : 'booster', preset: f.light, clouds: f.low ? 1.7 : f.light === 1 ? 0.7 : 1, thick: f.low, over: f.low ? [0, base + 215, 0] : [x, over, z], wrecks: day ? [] : wrecks }); s.catchSound(!paused && soundStore.on);
      stage = 'fly'; draw(0.016, 0.016); draw(0.016, 0.016); dark = false; if (!paused) title = day ? 'Today' : f.twist || (f.n === 1 ? '' : `Flight ${f.n}`); timer = window.setTimeout(() => (title = ''), 1900);
    }, dark && !g ? 60 : 300);
  }
  let timer = 0;
  function start() { day = ''; n = 1; left = LIVES; got = 0; wrecks = []; begin(sortie(1)); }
  function onward() {
    if (stage !== 'end' || lift || (!revealed && since < 0.7)) return; if (day || over) { start(); return; }
    if (end?.how === 'caught') n += 1; begin(sortie(n));
  }
  function todays() {
    if (stage !== 'end' || lift || (!over && !day)) return;
    catchStore.load();
    if (catchStore.flownToday) return;
    // The seed, result and message must agree even if midnight passes in flight.
    day = today();
    begin(daily(day));
  }

  function finish(r: Craft) {
    release();
    const how = r.end!; stage = 'end'; since = 0; cue = title = ''; let pay = 0; buzz(how === 'caught' ? 40 : 160);
    if (how === 'caught') { site()?.catchCue('clank'); soundStore.lap(true); if (!day) { got += 1; pay = catchStore.caught(n, got, r.ship); } }
    else { site()?.catchCue('boom'); bang = r.ship ? [r.x, Math.max(10, r.y + SHIP.mid), r.z] : [r.x + r.lx * 30, Math.max(12, r.y + 26), r.z + r.lz * 30]; gone = true; if (!day) { left -= 1; wrecks = [...wrecks, r.wreck()]; } }
    if (day) pay = catchStore.flew({ date: day, end: how, off: r.off, fast: r.fast }, r.ship);
    end = { how, off: r.off, fast: r.fast, pay };
    // Keep the invisible actions out of reach while the camera pulls back.
    clearTimeout(timer);
    if (calm) revealed = true;
    else timer = window.setTimeout(() => (revealed = true), how === 'caught' ? 500 : 900);
  }

  // ── Every frame ──
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), lerp = (a: number, b: number, k: number) => a + (b - a) * k, smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  let high: HTMLElement | undefined = $state(), speed: HTMLElement | undefined = $state(), tank: HTMLElement | undefined = $state(), cross: HTMLElement | undefined = $state();
  function loop(now: number) {
    raf = requestAnimationFrame(loop); const real = last ? Math.min(0.1, (now - last) / 1000) : 0.016; last = now; if (document.hidden) return;
    if (!ready || !g) { const s = site(), p = s?.g3?.v?.progress ?? 0; if (s) s.g3.etx = s.g3.spPre = true; progress = Math.max(progress, p); if (ready && !g && stage === 'wait' && !begun) { begun = true; start(); } return; }
    if (stage === 'wait') return; const r = g; let dt = Math.min(real, 0.05);
    if (stage === 'fly') {
      // A climb can reverse before the pad is retired. Fly the camera
      // both ways without using up a life or today's one try.
      if (lift && !paused) pause();
      const h = lift ? null : hands(real);
      if (!h || paused) {
        if (!high?.textContent) show(r);
        if (lift !== drawnLift) draw(dt, real);
        return;
      }
      acc += dt; while (acc >= STEP && !r.end) { r.step(h); acc -= STEP; } since += dt; lit ||= r.lit > 0; if (r.dead && !out) { out = true; pop = 1; site()?.catchCue('pop'); buzz(90); }
      for (let i = passed.length; i < r.rings.length && r.rings[i].got !== null; i++) { const ok = r.rings[i].got!; passed.push({ at: since, got: ok }); if (r.f.rings) { soundStore.ring(rung, !ok); if (ok) rung++; buzz(ok ? 10 : 40); } }
      const teach = !day && r.f.n < 3 && catchStore.best < 4, soon = r.h < r.brake(r.down) + (r.ship ? 90 : 210); const c = !teach ? '' : !lit && soon ? (r.ship ? 'Hold to flip' : 'Hold to burn') : !lit && since > 0.5 && since < 4.5 ? (discVisible ? 'Drag to steer' : 'Mouse to steer') : ''; if (c !== cue) cue = c;
      if (r.end) finish(r); else show(r);
    } else { since += real; dt *= end?.how === 'caught' ? 1 : lerp(0.32, 1, smooth(0.25, 1.3, since)); sway += dt; }
    draw(dt, real); if (stage === 'end' && !picture && since > (end?.how === 'caught' ? 1.1 : 1.35)) picture = still();
  }
  let raf = 0, last = 0, drawnLift = 0, begun = $state(false);
  function show(r: Craft) {
    const put = (e: HTMLElement | undefined, t: string) => { if (e && e.textContent !== t) e.textContent = t; }; put(high, Math.max(0, Math.round(r.h)).toLocaleString('en-US')); put(speed, String(Math.max(0, Math.round(r.down))));
    if (tank) tank.style.transform = `scaleX(${(r.fuel / r.f.fuel).toFixed(3)})`; const late = r.push < 4 && r.h < r.brake(r.down) * 0.94 && r.down > 24; speed?.parentElement?.classList.toggle('late', late);
  }
  /** What the site is to draw: the booster, its fire, the rings still to come, and where it is all seen from. */
  function draw(dt: number, real: number) {
    const s = site(), r = g; if (!s || !r) return; const caught = r.end === 'caught';
    drawnLift = lift;
    if (r.ship) { drawShip(s, r as ShipReturn, caught, dt, real); return; }
    // Held, she settles and swings on the arms.
    const k = caught ? Math.exp(-sway * 1.1) : 1, sag = caught ? HELD - 0.5 - Math.sin(sway * 3.1) * 1.3 * k * Math.min(1, r.fast / 8) : r.y, lx = caught ? r.lx * k * Math.cos(sway * 2.1) : r.lx, lz = caught ? r.lz * k * Math.cos(sway * 2.1) : r.lz, x = caught ? lerp(r.x, r.x * 0.4, Math.min(1, sway)) : r.x, z = caught ? lerp(r.z, r.z * 0.3, Math.min(1, sway)) : r.z;
    const l = Math.hypot(lx, 1, lz), w = Math.sqrt((1 + 1 / l) / 2), full = r.lit === 13 ? 33 : 17, on = !caught && !gone && r.push > 1.2;
    s.catchFrame({ p: [x, sag, z], q: [lz / l / (2 * w), 0, -lx / l / (2 * w), w], thr: on ? clamp((r.push / full - 0.25) / 0.75, 0.05, 1) : 0, n: on ? r.lit : 0, gimbal: [clamp(-r.lz * 0.5, -0.12, 0.12), clamp(r.lx * 0.5, -0.12, 0.12)], fins: on ? [0, 0, 0] : [r.lz * 1.4, r.lx * 1.4, -r.lx * 1.4], arms: { y: 96.5, open: caught ? Math.max(0, r.arms - sway) : r.arms, slew: 0 }, frost: 0.22, gone, boom: bang, pop, rings: hoops(r), cam: eye(r, caught, on, dt) }, dt, real); bang = null; cut = false; pop = 0;
  }
  /** Starship: on her belly with her nose to the tower, then upright, her belly still to it. Drawn from her base, flown from her middle. */
  function drawShip(s: Site, r: ShipReturn, caught: boolean, dt: number, real: number) {
    const k = caught ? Math.exp(-sway * 1.1) : 1, y = caught ? SHIP.held - 0.4 - Math.sin(sway * 3.1) * 1.1 * k * Math.min(1, r.fast / 8) : r.y, x = caught ? lerp(r.x, r.x * 0.4, Math.min(1, sway)) : r.x, z = caught ? lerp(r.z, r.z * 0.3, Math.min(1, sway)) : r.z, w = caught ? k * Math.cos(sway * 2.1) : 1, a = (r.tilt - r.lx) * w, b = r.lz * w, on = !caught && !gone && r.push > 1.2;
    const sa = Math.sin(a / 2), ca = Math.cos(a / 2), sb = Math.sin(b / 2), cb = Math.cos(b / 2), nose = [-Math.sin(a), Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b)], p = [x - nose[0] * SHIP.mid, y + SHIP.mid - nose[1] * SHIP.mid, z - nose[2] * SHIP.mid];
    s.catchFrame({ p, q: [-cb * sa, cb * ca, sb * ca, sb * sa], thr: on ? clamp((r.push / 30 - 0.15) / 0.75, 0.05, 1) : 0, n: on ? 3 : 0, gimbal: [clamp(-r.lz * 0.5, -0.12, 0.12), clamp(r.swing * 0.16 + r.lx * 0.4, -0.2, 0.2)], flaps: caught ? [1.15, 1.15, 0.04, 0.04] : r.flaps, arms: { y: 96.5, open: caught ? Math.max(0, r.arms - sway) : r.arms, slew: 0 }, frost: 0.1, gone, boom: bang, pop, rings: hoops(r), cam: eye(r, caught, on, dt) }, dt, real); bang = null; cut = false; pop = 0;
  }
  /** The rings still to come, and the one just gone through. */
  function hoops(r: Craft) {
    if (!r.f.rings || r.end === 'caught' || gone) return []; const next = r.rings.findIndex((q) => q.got === null);
    return r.rings.map((q, i) => { const p = passed[i]; if (p) { const t = (since - p.at) / 0.55; return t > 1 ? null : { x: q.x, y: q.y, z: q.z, r: q.r * (1 + t * 0.55), w: 1 - t * 0.7, a: 1 - t, c: p.got ? [2.2, 2.1, 1.9] : [2.2, 0.25, 0.1] }; } const far = i === next ? 1 : i === next + 1 ? 0.55 : 0.3; return { x: q.x, y: q.y, z: q.z, r: q.r, w: q.burn ? 1.9 : i === next ? 1.2 : 0.8, a: far * (q.burn ? 0.8 + 0.2 * Math.sin(since * 9) : 1), c: q.burn ? [2.6, 0.85, 0.1] : [1.5, 1.45, 1.35] }; }).filter(Boolean);
  }
  /** Behind and above her, looking down past her at the tower; and down beside the arms by the time she is there. */
  let shot = { p: [0, 0, 0], t: [0, 0, 0], fov: 50 };
  function eye(r: Craft, caught: boolean, on: boolean, dt: number) { return away(look(r, caught, on, dt)); }
  /** Leaving: up from wherever it was, until it looks straight down on the pad (as padShot in starship-evolution does). */
  function away<T extends { p: number[]; t: number[]; fov: number }>(c: T): T {
    if (!lift) return c; const d = c.p.map((v, i) => v - c.t[i]), r0 = Math.hypot(...d), over = smooth(0, 0.6, lift), el = lerp(Math.asin(d[1] / r0), 1.5638, over), az = Math.atan2(d[0], d[2]) * (1 - over), r = r0 * Math.pow(24000 / r0, lift), t = c.t.map((v) => v * (1 - over));
    return { ...c, t, p: [t[0] + r * Math.cos(el) * Math.sin(az), Math.max(3, t[1] + r * Math.sin(el)), t[2] + r * Math.cos(el) * Math.cos(az)], fov: lerp(c.fov, 45, over), near: Math.max(1, r * 0.02), shake: 0 };
  }
  function look(r: Craft, caught: boolean, on: boolean, dt: number) {
    const near = r.ship ? lerp(0.78, 0.6, smooth(60, 420, r.h)) : 1, tall = innerHeight > innerWidth, h = Math.max(0, r.h), /* (Starship from lower down: lying flat, and then the swing, are the sight of it.) */ E = r.ship ? lerp(0.12, 0.92, smooth(60, 980, h)) : lerp(0.13, 1.05, smooth(20, 640, h)), R = near * lerp(tall ? 196 : 162, tall ? 300 : 262, smooth(24, 330, h)), mid = r.ship ? [r.x, r.y + SHIP.mid + 5, r.z] : [r.x + r.lx * 34, r.y + 34, r.z + r.lz * 34], turn = caught ? 0.16 * smooth(0, 5, since) : 0, F = [AHEAD[0] * Math.cos(turn) - AHEAD[1] * Math.sin(turn), AHEAD[0] * Math.sin(turn) + AHEAD[1] * Math.cos(turn)];
    if (gone) { const b = shot, away = (r.ship ? 120 : 46) * smooth(0, 0.5, since) * (1 - smooth(3.5, 6, since)); return { p: [b.p[0] - F[0] * away * dt, b.p[1] + away * 0.16 * dt, b.p[2] - F[1] * away * dt], t: b.t, fov: b.fov, near: 1, shake: calm ? 0 : Math.max(0, 1.1 - since) }; }
    const RR = R * (caught ? lerp(1, 0.86, smooth(0, 4, since)) : 1), p = [mid[0] - F[0] * RR * Math.cos(E), Math.max(14, mid[1] + RR * Math.sin(E) + (caught ? 6 : 0)), mid[2] - F[1] * RR * Math.cos(E)], u = (q: number[]) => { const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], L = Math.hypot(...d) || 1; return d.map((v) => v / L); }, a = u(mid), b = u([-4, 92, 0]), m = lerp(tall ? 0.10 : 0.16, tall ? 0.40 : r.ship ? 0.33 : 0.44, smooth(30, 380, h)), t = [0, 1, 2].map((i) => p[i] + (a[i] * (1 - m) + b[i] * m) * RR);
    // Falling, the air shakes her; burning, the engines do.
    const q = calm || caught ? 0 : (on ? 0.5 * (r.push / 33) : r.ship ? 0.2 : 0.32 * (r.down / 200)) * (r.end ? 0 : 1), j = (f: number) => q * (Math.sin(r.t * f) + Math.sin(r.t * f * 1.73 + 1)) * 0.5, lag = 0.05; const best = { p: [p[0] - r.vx * lag + j(47), p[1] - r.vy * lag * 0.6 + j(53), p[2] - r.vz * lag + j(41)], t: [t[0] + j(39) * 1.4, t[1] + j(43) * 1.4, t[2]], fov: (tall ? 62 : 50) + 9 * smooth(70, 200, r.down) };
    const e = cut ? 1 : 1 - Math.exp(-dt * 14); shot = { p: shot.p.map((v, i) => lerp(v, best.p[i], i === 1 && !cut ? Math.max(e, 0.5) : e)), t: shot.t.map((v, i) => lerp(v, best.t[i], i === 1 && !cut ? Math.max(e, 0.5) : e)), fov: lerp(shot.fov, best.fov, cut ? 1 : 1 - Math.exp(-dt * 4)) }; return { ...shot, cut, shake: on ? 0.25 : 0 };
  }

  // ── Hands ──
  const input = new HeldControls(), { keys } = input;
  const readGamepad = gamepadReader(navigator);
  const canFly = () => !document.hidden && !lift && (stage === 'fly' || (begun && stage === 'wait'));
  let paused = false, waitForNeutral = false;
  let discVisible = $state(touch);
  let disc: { id: number; x: number; y: number } | null = null;
  let stick = $state<{ x: number; y: number; dx: number; dy: number } | null>(null), lead: number | null = null, aim = { x: 0, y: 0 }, held = 0;
  const WAYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1], KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, 1], KeyS: [0, -1] };
  function hands(dt: number): Hand {
    let x = 0, y = 0, burn = input.boosting; for (const k of keys) { const w = WAYS[k]; if (w) { x += w[0]; y += w[1]; } }
    const p = document.hasFocus() ? readGamepad() : null;
    if (p) {
      const d = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      const dx = d(p.axes[0]), dy = d(p.axes[1]), pressed = !!p.buttons[0]?.pressed || (p.buttons[7]?.value ?? 0) > 0.3;
      if (!dx && !dy && !pressed) waitForNeutral = false;
      else if (!waitForNeutral) {
        resume();
        if ((dx || dy) && (aim.x || aim.y)) clearAim();
        x += dx; y -= dy; burn ||= pressed;
      }
    }
    if (stick) { const r = Math.min(innerWidth, innerHeight) * 0.15; x += stick.dx / r; y -= stick.dy / r; } else if (!x && !y && !paused) { const k = Math.min(1, (held += dt) / 2); x = aim.x * k; y = aim.y * k; }
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } if (burn !== burning) burning = burn; return { x, y, burn };
  }
  function burn(e: PointerEvent) {
    if (!canFly() || e.button !== 0 || !input.capture(e)) return;
    resume();
    input.boost(e.pointerId);
    // With one thumb, drag from the disc to steer under power.
    if (e.pointerType !== 'mouse' && lead === null && !disc) {
      clearAim();
      disc = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
  }
  function down(e: PointerEvent) {
    // A touchscreen on a mouse-first device starts without a Burn disc.
    if (e.pointerType === 'mouse' || (!touch && lead !== null)) { burn(e); return; }
    if (!canFly() || e.button !== 0 || lead !== null || !input.capture(e)) return;
    resume();
    clearAim();
    discVisible = true;
    disc = null; // A separate steering thumb takes over. The burn continues.
    lead = e.pointerId;
    stick = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
  }
  function move(e: PointerEvent) {
    if (e.pointerId === lead && stick) { stick = { ...stick, dx: e.clientX - stick.x, dy: e.clientY - stick.y }; return; }
    if (disc && e.pointerId === disc.id) {
      const dx = e.clientX - disc.x, dy = e.clientY - disc.y;
      stick = Math.hypot(dx, dy) < 8 ? null : { x: disc.x, y: disc.y, dx, dy };
      return;
    }
    if (stage !== 'fly' || paused || stick || disc || e.pointerType !== 'mouse' || (e.buttons && !input.hasBoost(e.pointerId))) return;
    if (cross) { cross.hidden = false; cross.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`; }
    const f = (d: number, r: number) => { const k = d / r; return Math.abs(k) < 0.1 ? 0 : clamp(k - Math.sign(k) * 0.1, -1, 1); }; aim = { x: f(e.clientX - innerWidth / 2, innerWidth * 0.36), y: f(innerHeight / 2 - e.clientY, innerHeight * 0.4) };
  }
  function clearAim() {
    aim = { x: 0, y: 0 };
    if (cross) cross.hidden = true;
  }
  function up(e: PointerEvent) {
    if (e.type !== 'pointerup' && e.pointerType === 'mouse' && input.hasBoost(e.pointerId)) clearAim();
    input.lift(e.pointerId);
    if (e.pointerId === lead) { lead = null; stick = null; }
    if (e.pointerId === disc?.id) { disc = null; stick = null; }
  }
  function releasePointers() {
    input.clearPointers();
    disc = null;
    lead = null;
    stick = null;
    clearAim();
  }
  function release() { keys.clear(); releasePointers(); burning = false; held = 0; waitForNeutral = true; }
  function pause() {
    if (stage === 'end') return;
    release();
    paused = true;
    title = '';
    cue = 'Hold to resume';
    site()?.catchSound(false);
  }
  function resume() {
    if (!paused) return;
    paused = false;
    cue = '';
    site()?.catchSound(soundStore.on);
  }
  function visibility() {
    last = 0;
    if (document.hidden) pause();
  }
  function onKey(e: KeyboardEvent) {
    e.stopImmediatePropagation();
    if (e.type === 'keyup') { keys.delete(e.code); return; }
    if (links.manual || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); if (!e.repeat) leave(); return; }
    const button = e.target instanceof HTMLButtonElement;
    if (button && e.repeat && (e.key === 'Enter' || e.code === 'Space')) { e.preventDefault(); return; }
    if (e.code in WAYS || (e.code === 'Space' && (!button || (e.target as HTMLButtonElement).classList.contains('burn')))) {
      e.preventDefault();
      if (stage === 'end' && e.code === 'Space' && !e.repeat) onward();
      else if (canFly() && !e.repeat) {
        resume();
        if (e.code !== 'Space') clearAim();
        input.press(e);
      }
      return;
    }
    if (e.repeat) return;
    const k = e.key.toLowerCase(); if ((k === 'enter' && !button) || (k === 'r' && stage === 'end')) onward(); else if (k === 'm') sound();
  }
  const buzz = (ms: number) => { try { if (touch) navigator.vibrate?.(ms); } catch { /* not on this one */ } };
  function sound() { soundStore.toggle(); site()?.catchSound(!paused && soundStore.on); }

  // ── To keep, and to send ──
  const line = $derived(!end ? '' : end.how === 'caught' ? `${end.off < 0.15 ? 'Dead centre' : `${end.off.toFixed(1)} m off`}, ${end.fast.toFixed(0)} m/s` : `${end.fast.toFixed(0)} m/s`);
  /** The scene as it is now, on a canvas of its own. Taken in the frame it was drawn in: after that it is gone. */
  function still(): HTMLCanvasElement | null {
    const c = frame?.contentDocument?.getElementById('gl') as HTMLCanvasElement | null; if (!c || !c.width) return null; const tall = innerHeight > innerWidth, w = tall ? 1080 : 1920, h = tall ? 1350 : 1080, o = document.createElement('canvas'), k = Math.max(w / c.width, h / c.height); o.width = w; o.height = h; o.getContext('2d')!.drawImage(c, (w - c.width * k) / 2, (h - c.height * k) / 2, c.width * k, c.height * k); return o;
  }
  const words = () => (over ? (got ? `${got} caught` : "None caught") : end ? SAY[end.how] : '');
  async function snap() {
    if (!picture) return; const w = picture.width, h = picture.height, c = document.createElement('canvas'), q = c.getContext('2d')!, m = w * (h > w ? 0.055 : 0.032); c.width = w; c.height = h; q.drawImage(picture, 0, 0); const d = q.createLinearGradient(0, h, 0, h * 0.55); d.addColorStop(0, 'rgba(0,0,0,.66)'); d.addColorStop(1, 'rgba(0,0,0,0)'); q.fillStyle = d; q.fillRect(0, 0, w, h);
    q.fillStyle = '#fff'; q.font = `400 ${m * 3}px 'Instrument Serif', Georgia, serif`; q.fillText(words(), m, h - m * 2.4); q.font = `500 ${m * 0.62}px 'Geist', system-ui, sans-serif`; q.fillText(line, m, h - m * 1.35); q.fillStyle = 'rgba(255,255,255,.62)'; q.font = `400 ${m * 0.42}px 'Geist', system-ui, sans-serif`; q.fillText('orbital-works.vercel.app/catch', m, h - m * 0.62); q.textAlign = 'right'; q.fillText('Starship model: clarence365, CC BY 4.0', w - m, h - m * 0.62);
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92)); if (!b) return; const file = new File([b], 'catch-orbital-works.jpg', { type: 'image/jpeg' });
    try { if (touch && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: words() }); else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); kept = true; setTimeout(() => (kept = false), 1800); } } catch { /* they changed their mind */ }
  }
  const links = new ShareFeedback(2000);
  $effect(() => {
    if (stage === 'end' && !lift) return () => links.clear();
  });
  async function send() {
    if (stage !== 'end' || !end || lift) return;
    const url = `${location.origin}/catch`, what = g?.ship ? 'the Starship' : 'the booster', date = day && new Date(`${day}T12:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }), text = day ? (end?.how === 'caught' ? `I caught ${what} of ${date}, ${end.off < 0.15 ? 'dead centre' : `${end.off.toFixed(1)} m off the middle`}. One try each.` : `I lost ${what} of ${date}: ${SAY[end!.how].toLowerCase()} at ${end!.fast.toFixed(0)} m/s. One try each.`) : `I caught ${got} in one run. Your turn.`;
    await links.send({ title: 'Catch', text, url }, touch);
  }

  onMount(() => {
    raf = requestAnimationFrame(loop);
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__catch = { get g() { return g; }, fly: (k: number) => { day = ''; n = k; left = LIVES; begin(sortie(k)); }, get stage() { return stage; } };
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); release(); site()?.catchSound(false); };
  });
  $effect(() => { if (stage === 'end' && next) untrack(() => next?.focus({ preventScroll: true })); });
  let next: HTMLButtonElement | undefined = $state();
</script>

<svelte:document onvisibilitychange={visibility} />
<svelte:window onkeydowncapture={onKey} onkeyupcapture={onKey} onblur={pause} onpagehide={pause} onresize={releasePointers} />

{#snippet bit(label: string, html: string, press: () => void)}<button class="bit" aria-label={label} onclick={press}>{@html html}</button>{/snippet}

<div class="catch" role="dialog" aria-label="Catch">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="hands" class:fly={stage === 'fly'} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onlostpointercapture={up} oncontextmenu={(e) => e.preventDefault()}></div>
  {#if dark && begun}<div class="dark" transition:fade={{ duration: calm ? 0 : 260 }}></div>{/if}
  {#if !begun}<div out:fade={{ duration: calm ? 0 : 400 }}>{@render loading(progress)}</div>{/if}

  {#if stage === 'fly'}
    <div class="read"><b bind:this={high}></b><span><i bind:this={speed}></i> m/s</span><div class="tank"><i bind:this={tank}></i></div></div>
    {#if title}<p class="name" transition:fade={{ duration: calm ? 0 : 500 }}>{title}</p>{/if}
    {#if cue && !lift}{#key cue}<p class="tell" class:now={cue.startsWith('Hold')} in:fade={{ duration: calm ? 0 : 200 }}>{cue}</p>{/key}{/if}
    {#if !touch}<div class="cross" hidden bind:this={cross}><i></i></div>{/if}
  {/if}
  {#if begun && stage !== 'end'}
    {#if discVisible}<button class="burn" class:on={burning} aria-label="Burn" onpointerdown={burn} onpointermove={move} onpointerup={up} onpointercancel={up} onlostpointercapture={up} oncontextmenu={(e) => e.preventDefault()}></button>{/if}
    {#if stick}<div class="stick" style="left: {stick.x}px; top: {stick.y}px"><i style="transform: translate({clamp(stick.dx * 0.5, -30, 30)}px, {clamp(stick.dy * 0.5, -30, 30)}px)"></i></div>{/if}
  {/if}

  {#if stage === 'end' && end}
    <div class="shade" in:fade={{ duration: calm ? 0 : 600, delay: calm ? 0 : 500 }}></div>
  {/if}
  {#if stage === 'end' && end && revealed}
    <div class="end" role="status" in:fade={{ duration: calm ? 0 : 500 }}>
      <div><h2>{words()}</h2><p>{line}{#if end.pay}<em>+${end.pay}M</em>{/if}{#if over && catchStore.best > got}<span>Best {catchStore.best}</span>{/if}</p></div>
      <div class="act" inert={!!lift}>
        {#if over || day || end.how === 'caught'}{@render bit('Send it to someone', I.send, send)}{/if}{@render bit('Save a picture', I.camera, snap)}
        {#if (over || day) && !catchStore.flownToday}<button class="glass" onclick={todays}>Today</button>{/if}
        <button class="go" bind:this={next} onclick={onward}>{#if end.how === 'caught' && !day}Next{@html I.next}{:else}{@html I.again}{day ? 'Play' : 'Again'}{/if}</button>
      </div>
    </div>
  {/if}

  <div class="tl">{@render bit('Back', I.close, leave)}</div>
  <div class="tr">{#if !day && begun}<div class="lives" role="img" aria-label="{left} left to lose">{#each Array(LIVES) as _, i}<i class:gone={i >= left}></i>{/each}</div>{/if}{#if stage !== 'fly'}{@render bit(soundStore.on ? 'Sound off' : 'Sound on', soundStore.on ? ICON_SOUND_ON : ICON_SOUND_OFF, sound)}{/if}</div>
  {#if links.manual}<CopyLink text={links.manual} onclose={() => links.clear()} />{/if}
  {#if kept || links.copied}<p class="kept" role="status" transition:fade={{ duration: 200 }}>{kept ? 'Saved' : 'Copied'}</p>{/if}
</div>

<style>
  .catch { --edge: 40px; --low: calc(40px + env(safe-area-inset-bottom)); position: absolute; inset: 0; color: #fff; font: 400 16px/1.5 'Geist', ui-sans-serif, system-ui, sans-serif; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; -webkit-font-smoothing: antialiased; overflow: hidden; }
  h2 { margin: 0; font: 400 clamp(64px, 10.5vw, 168px)/0.88 'Instrument Serif', 'Iowan Old Style', Georgia, serif; letter-spacing: -0.026em; text-wrap: balance; }
  p { margin: 0; } i, em { font-style: normal; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; } button:focus-visible { outline: 2px solid #fff; outline-offset: 3px; border-radius: 27px; }
  .hands { position: absolute; inset: 0; touch-action: none; } .hands.fly { cursor: none; }
  .dark { position: absolute; inset: 0; background: #000; pointer-events: none; }

  .read { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); bottom: var(--low); pointer-events: none; font-variant-numeric: tabular-nums; text-shadow: 0 0 30px rgba(0, 0, 0, 0.45); }
  .read b { display: block; font-size: clamp(64px, 7.6vw, 122px); font-weight: 600; line-height: 0.84; letter-spacing: -0.055em; } .read span { display: block; margin-top: 16px; font-size: 21px; font-weight: 500; line-height: 1.2; transition: color 0.2s; } .read :global(.late) { color: #ffb35c; }
  .tank { margin-top: 14px; width: 150px; height: 2px; border-radius: 2px; background: rgba(255, 255, 255, 0.28); overflow: hidden; } .tank i { display: block; height: 100%; background: #fff; transform-origin: 0 50%; }
  .name { position: absolute; left: 0; right: 0; top: calc(7% + env(safe-area-inset-top)); text-align: center; font: 400 clamp(48px, 6vw, 92px)/0.92 'Instrument Serif', Georgia, serif; letter-spacing: -0.02em; pointer-events: none; text-shadow: 0 0 40px rgba(0, 0, 0, 0.4); }
  .tell { position: absolute; left: 0; right: 0; bottom: calc(var(--low) + 4px); text-align: center; font-size: 18px; pointer-events: none; text-shadow: 0 0 14px rgba(0, 0, 0, 0.7); } .tell.now { font-size: 26px; font-weight: 500; animation: beat 0.7s ease-in-out infinite alternate; }
  @keyframes beat { from { opacity: 0.55; } }
  .cross { position: absolute; left: 0; top: 0; pointer-events: none; } .cross i { position: absolute; left: -3px; top: -3px; width: 6px; height: 6px; border-radius: 50%; background: #fff; box-shadow: 0 0 8px rgba(0, 0, 0, 0.6); }
  .stick { position: absolute; width: 0; height: 0; pointer-events: none; } .stick::before { content: ''; position: absolute; inset: -46px; border-radius: 50%; background: radial-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.18)); } .stick i { position: absolute; left: -17px; top: -17px; width: 34px; height: 34px; border-radius: 50%; background: rgba(255, 255, 255, 0.78); }
  .burn { position: absolute; right: calc(20px + env(safe-area-inset-right)); bottom: calc(30px + env(safe-area-inset-bottom)); width: 116px; height: 116px; border-radius: 50%; background: radial-gradient(rgba(255, 255, 255, 0.42), rgba(255, 255, 255, 0.14) 62%, rgba(255, 255, 255, 0.05)); touch-action: none; transition: transform 0.15s, background 0.15s; } .burn.on { transform: scale(1.12); background: radial-gradient(#fff, rgba(255, 196, 110, 0.62) 55%, rgba(255, 120, 30, 0.10)); }

  .shade { position: absolute; inset: auto 0 0; height: 52%; background: linear-gradient(0deg, rgba(0, 0, 0, 0.6), rgba(0, 0, 0, 0.2) 50%, transparent); pointer-events: none; }
  .end { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); right: calc(var(--edge) + env(safe-area-inset-right)); bottom: var(--low); display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; pointer-events: none; } .end button { pointer-events: auto; }
  .end p { margin-top: 18px; display: flex; gap: 18px; font-size: 19px; font-weight: 500; font-variant-numeric: tabular-nums; } .end em { color: #6dffa0; } .end p span { color: rgba(255, 255, 255, 0.68); }
  .act { display: flex; align-items: center; gap: 10px; flex: none; }
  .bit { width: 48px; height: 48px; display: grid; place-items: center; opacity: 0.88; filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.6)); transition: opacity 0.2s, transform 0.2s; } .bit :global(svg) { width: 25px; height: 25px; }
  .go, .glass { height: 54px; padding: 0 26px 0 22px; display: inline-flex; align-items: center; gap: 10px; border-radius: 27px; font-size: 17px; font-weight: 500; letter-spacing: -0.01em; transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1); } .go { background: #fff; color: #000; } .go :global(svg) { width: 20px; height: 20px; } .glass { padding: 0 24px; background: rgba(255, 255, 255, 0.18); -webkit-backdrop-filter: blur(18px) saturate(1.5); backdrop-filter: blur(18px) saturate(1.5); }
  .go:active, .glass:active, .bit:active { transform: scale(0.94); } @media (hover: hover) { .bit:hover { opacity: 1; } .go:hover, .glass:hover { transform: scale(1.04); } }
  .tl, .tr { position: absolute; top: calc(18px + env(safe-area-inset-top)); display: flex; align-items: center; gap: 6px; min-height: 48px; } .tl { left: calc(var(--edge) - 14px + env(safe-area-inset-left)); } .tr { right: calc(var(--edge) - 10px + env(safe-area-inset-right)); }
  .lives { display: flex; gap: 6px; padding: 0 10px; } .lives i { width: 5px; height: 22px; border-radius: 3px 3px 1px 1px; background: #fff; box-shadow: 0 0 8px rgba(0, 0, 0, 0.4); transition: opacity 0.4s; } .lives .gone { opacity: 0.25; }
  .kept { position: absolute; left: 0; right: 0; top: 46%; text-align: center; font-size: 22px; pointer-events: none; text-shadow: 0 0 20px #000; }
  @media (max-width: 760px) {
    .catch { --edge: 22px; --low: calc(24px + env(safe-area-inset-bottom)); }
    .read b { font-size: 48px; line-height: 1; }
    .read span { margin-top: 2px; font-size: 18px; }
    .tank { margin-top: 9px; width: 110px; }
    .end { display: block; }
    .end h2 { font-size: clamp(64px, 21vw, 108px); }
    .act { margin-top: 28px; }
    .go { margin-left: auto; }
    .act .bit:first-child { margin-left: -12px; }
  }
  @media (max-width: 760px) and (min-height: 481px), (max-width: 479px) {
    .read { left: 0; right: 0; top: calc(20px + env(safe-area-inset-top)); bottom: auto; display: grid; justify-items: center; }
    .name { top: calc(max(17%, 116px) + env(safe-area-inset-top)); }
    .tell { bottom: calc(var(--low) + 150px); }
  }
  /* Make room for Today without shrinking the two icon targets. */
  @media (max-width: 389px) {
    .end { --edge: 16px; }
    .act { gap: 8px; }
    .act .bit { flex: none; width: 44px; }
    .act .bit:first-child { margin-left: -10px; }
    .go, .glass { height: 48px; padding: 0 14px; font-size: 16px; gap: 8px; }
  }
  @media (min-width: 480px) and (max-height: 480px) {
    .catch { --low: calc(16px + env(safe-area-inset-bottom)); }
    .read b { font-size: 60px; }
    .read span { margin-top: 8px; font-size: 17px; }
    .tell { left: calc(154px + env(safe-area-inset-left)); right: calc(154px + env(safe-area-inset-right)); }
    .tell.now { font-size: 22px; }
    .end h2 { font-size: min(12vw, 72px); }
    .act { margin-top: 16px; }
    .end p { margin-top: 12px; }
  }
  @media (prefers-reduced-motion: reduce) { .tell.now { animation: none; } }
</style>
