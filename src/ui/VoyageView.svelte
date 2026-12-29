<!--
  The inside of one of NASA's pictures, the far end of the world (src/stores/world.svelte.ts):
  the line outside (src/world/line.ts) comes up to the picture as it was released, and from there
  it opens. The picture, one name, one line. What can be pressed has no box round it and goes
  away when nobody moves; everything else there is to say is behind the i.
  Exploring, the camera circles whatever is chosen; flying, Starship crosses the
  picture through rings of light, against a clock (src/voyage/lap.ts). The globe
  rests while this is up (app.ts), as it does under Starship. The engine and its
  pictures load only when wanted. /found is the same screen with other things to
  see: what people have found in the pictures (src/voyage/found.ts). No laps there,
  and nothing to earn.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore, BLEND } from '../stores/world.svelte';
  import { soundStore } from '../stores/sound.svelte';
  import { voyageStore } from '../stores/voyage.svelte';
  import { SHOWN, placeById, type Find } from '../voyage/places';
  import type { Voyage, Thing, Stage, Steer, View, Readout } from '../voyage/engine';
  import { HeldControls, IdleTimer, Keys, drag, gamepadReader, lever, thumb, type Drag } from '../voyage/hands';
  import { loadDeadline } from '../voyage/deadline';
  import VoyagePhoto from './VoyagePhoto.svelte';
  import { VisibleFrames } from '../world/visible-frames';
  import FlightStick from './FlightStick.svelte';
  import { MISSED, Rival, clock, mark, medalFor, silver, timeOf, unpack, type Medal, type News } from '../voyage/lap';
  import CopyLink from './shared/CopyLink.svelte';
  import { preferences, savedFlag } from '../data/preferences';
  import { ShareFeedback } from './shared/share-feedback.svelte';
  import { ICON_SOUND_ON, ICON_SOUND_OFF, ICON_STARSHIP } from './shared/icons';
  import { isLite } from '../lite';

  let { firstVisit, isolate }: { isolate: (top: HTMLElement) => void; firstVisit: () => {
    pending: ((ready: boolean) => void) | null; seen: boolean; hurryOnArrival: boolean;
  } } = $props();

  const svg = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    back: svg('<path d="M10 3L5 8l5 5"/>'), next: svg('<path d="M3 8h10M9 4l4 4-4 4"/>'), close: svg('<path d="M4 4l8 8M12 4l-8 8"/>'), again: svg('<path d="M12.900 8.900A5 5 0 1 1 12.200 5.200M12.600 2.600v3h-3"/>'), send: svg('<path d="M8 9.800V2.200M5.200 4.800L8 2l2.800 2.800M4.800 7H3.500v6.500h9V7h-1.300"/>'),
    camera: svg('<path d="M2.200 5h2.500l1.100-1.700h4.400L11.300 5h2.500v7.700H2.200z"/><circle cx="8" cy="8.600" r="2.300"/>'), info: svg('<circle cx="8" cy="8" r="5.800"/><path d="M8 7.400v3.400M8 5.200v.1"/>'), out: svg('<path d="M5 11l6-6M6.200 5H11v4.800"/>'),
  };
  /** The pictures that people have found something in. */
  const ROMANS = ['lmc', 'abell', 'core', 'carina', 'fornax', 'orion'];

  const media = (q: string) => typeof matchMedia !== 'undefined' && matchMedia(q).matches;
  const still = media('(prefers-reduced-motion: reduce)'), touch = media('(pointer: coarse)');

  const mode = $derived(uiStore.voyage);
  let departing = $state(false);
  /** What people have found, and not what NASA pointed out. Its list comes only when it is wanted. */
  const people = $derived(uiStore.voyageFound);
  let book = $state.raw<typeof import('../voyage/found') | null>(null);
  $effect(() => {
    const id = mode;
    if (!id || !people || book || departing) return;
    failed = null;
    // The renderer's own load timer cannot start until this catalog arrives.
    const catalog = loadDeadline(document, () => { failed = 'catalog'; tell(false); });
    void import('../voyage/found').then(m => {
      if (!m?.FOUND?.some(p => p.id === id)) { catalog.fail(); return; }
      if (catalog.stop()) book = m;
    }, catalog.fail);
    return () => { catalog.stop(); };
  });
  const list = $derived(people ? book?.FOUND ?? [] : SHOWN), home = $derived(people ? '/found' : '/sky');
  const place = $derived(mode ? list.find((p) => p.id === mode) ?? null : null);

  let root: HTMLDivElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let engine: Voyage | null = null;
  let stage = $state<Stage>('loading');
  // An active camera must finish its fold. If it's still loading, leave
  // the photograph in place and release the 3D work immediately.
  const cancelled = $derived(departing && stage === 'loading');
  let progress = $state(0);
  let failed = $state<'load' | 'graphics' | 'catalog' | null>(null);
  let again = $state(0), lostAt = -Infinity, lostTimes = 0;
  /** What the ring has arrived at. */
  let chosen = $state.raw<Thing | null>(null);
  /** Near enough to it for words. */
  let close = $state(true);
  /** Reached on this visit; the store keeps what has ever been. */
  let here = $state<string[]>([]);
  let pay = $state(0);
  let sheet = $state(false);
  // A canvas can be reclaimed while its About dialog is still in use.
  let restoreView: View | null = null;
  let restoreControl: { group: string; index: number } | null = null;
  const links = new ShareFeedback();
  /** Nobody has moved for a while: only the picture is left. */
  let quiet = $state(false);
  let stirredAt = 0;
  const stir = () => { stirredAt = performance.now(); if (quiet) quiet = false; };
  function settleControls(now: number) {
    const delay = auto ? 3600 : !hinted ? 16000 : touch ? 9000 : 5500;
    const hide = !sheet && (auto || stage === 'explore') && now - stirredAt > delay;
    // Check only when a fade is due. Reading a tooltip or pausing on a
    // button shouldn't turn the next click into a tap on the picture.
    if (hide && !quiet && root?.querySelector(touch
      ? ':is(button, a):is(:active, :focus-visible)'
      : ':is(button, a):is(:active, :focus-visible, :hover)')) {
      stirredAt = now;
      return;
    }
    quiet = hide;
  }
  /** Shown to someone who has never been inside one, until they have moved. */
  const HINTED = 'orbital_sky_hinted';
  let hinted = $state(savedFlag(HINTED));
  function tried() { if (hinted) return; hinted = true; preferences.setItem(HINTED, '1'); }
  let boosting = $state(false);
  let stick = $state.raw<Drag | null>(null);
  // ── A lap ──
  /** Somebody's flight, out of the link that was opened: theirs is the one to beat for as long as this picture is up. */
  let sent = $state<string | null>(null);
  /** Loaded, and waiting for whoever was sent it to say go. */
  let held = $state(false);
  let lapping = $state(false), behind = $state(0), rings = $state(0), first = $state(0);
  let split = $state.raw<{ id: number; text: string; good: boolean } | null>(null);
  let against = $state.raw<{ name: string; time: number } | null>(null);
  /** The lap that has just ended. gap: against whoever was sent, or the best before it. */
  let won = $state.raw<{ t: number; medal: Medal; pay: number; gap: number | null; missed: number; code: string } | null>(null);
  /** Straight to the start of the next picture's lap, once it is there. */
  let onto = false;

  const open = $derived(stage === 'explore' || stage === 'fly');
  const following = $derived(place ? list[(list.indexOf(place) + 1) % list.length] : null);
  const nextFind = $derived(place?.finds.find((f) => !here.includes(f.id)) ?? null);
  const best = $derived(place ? voyageStore.best[place.id] ?? null : null);
  const about = $derived.by((): (Pick<Find, 'id' | 'title' | 'text' | 'by' | 'seen' | 'entry' | 'line'> & { name?: string | null }) | null => {
    const c = chosen, p = place; if (!c || !p) return null; if (c.kind === 'find') return p.finds.find((f) => f.id === c.id) ?? null;
    const s = c.kind === 'beat' ? engine?.star(c.id) : null; if (!s || !book) return null; const t = book.tell(s), f = p.finds.find((x) => x.id === t.of); return { id: c.id, title: t.title, text: t.text, seen: t.seen, by: f?.by, entry: f?.entry, name: s.name };
  });
  /** Which of them it is, where there are too many for a dot each. */
  const which = $derived(place && place.finds.length > 7 ? place.finds.findIndex((f) => f.id === chosen?.id) + 1 : 0);
  /** Flown past just now, where people found things: its name, for a moment. */
  let passing = $state.raw<Find | null>(null), passed = 0;
  /** The time to beat now: the next medal's, or whoever's that is. */
  const goal = $derived.by((): { t: string; medal: Medal | '' } | null => { const g = place?.lap?.gold; if (!g) return null; if (sent && against) return { t: clock(against.time), medal: '' }; const s = silver(g); return !best || best.t > s ? { t: mark(s), medal: 'silver' } : best.t > g ? { t: mark(g), medal: 'gold' } : { t: clock(best.t), medal: 'gold' }; });
  /** The way round, as a line. */
  let shape = $state(1.6);
  const track = $derived.by(() => { const w = place?.lap?.way; if (!w) return null; const p = w.map(([x, y]) => [x * shape, y]), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), l = Math.min(...xs) - 0.05, t = Math.min(...ys) - 0.05; return { line: p.map((q) => q.map((n) => n.toFixed(3)).join()).join(' '), box: `${l.toFixed(3)} ${t.toFixed(3)} ${(Math.max(...xs) + 0.05 - l).toFixed(3)} ${(Math.max(...ys) + 0.05 - t).toFixed(3)}` }; });

  // ── Coming and going ──
  // A tap can arrive before either the discovery catalog or the renderer.
  // Carry just the request to shorten the entrance, never a held control.
  let hurryOnArrival = false;
  function enteringPicture() {
    const goal = worldStore.galleryGoal;
    return !worldStore.going || (goal?.at === mode && !!goal.people === people);
  }
  function hurry() {
    if (failed || sheet || sent || onto || worldStore.riding || !enteringPicture()) return;
    if (stage === 'loading') hurryOnArrival = true;
    else engine?.hurry();
  }
  function beginVisit(v: Voyage) {
    if (auto) startPilot(v);
    else if (!sent && !onto && !worldStore.riding) {
      v.goOn();
      if (hurryOnArrival && v.stage === 'picture' && enteringPicture()) v.hurry();
    }
    hurryOnArrival = false;
  }
  /** Another picture: nothing of the last one may still be on screen when it changes. */
  function to(id: string | null) {
    departing = false;
    hurryOnArrival = false;
    restoreControl = null;
    restoreView = null; finishPassage(false); quiet = false; savedMessage = ''; auto = resume = false;
    stage = 'loading'; progress = 0; chosen = null; here = []; pay = 0; sheet = false;
    stick = null; won = null; sent = null; onto = false; uiStore.voyage = id;
  }
  function show(id: string) { if (id !== mode) worldStore.go({ stop: 'deep', at: id, people }); }
  /** The same picture with what people found in it, or back to NASA's. */
  function swap() { worldStore.go({ stop: 'deep', at: mode!, people: !people }); }
  /** Out of it, to where it hangs among the others. */
  function leave() { if (!departing) worldStore.go({ stop: 'deep', near: mode!, people }); }
  /** Who waits for the picture to be on the screen; and whether it was there before this was, brought by the line. */
  let pending: ((ready: boolean) => void) | null = null, seen = false;
  ({ pending, seen, hurryOnArrival } = untrack(() => firstVisit()));
  function tell(ready: boolean) {
    pending?.(ready);
    pending = null;
  }
  worldStore.place = {
    remember,
    open(id, found) {
      seen = worldStore.scene !== 'place';
      if (id === uiStore.voyage && found === uiStore.voyageFound) return Promise.resolve(!failed);
      tell(false);
      uiStore.voyageFound = found;
      to(id);
      return new Promise<boolean>(done => { pending = done; });
    },
    /** She flies by herself (engine.ts), and so many seconds later out of the back of it. */
    sail(forGood) {
      if (failed || !mode) return Promise.resolve(false);
      finishPassage(false);
      sheet = false; won = null; held = false; releaseControls();
      // The tour belongs to the picture. A replacement canvas can finish
      // the same passage, unless the pilot has already stopped or left.
      auto = true;
      return new Promise<boolean>((done) => {
        passage = { seconds: forGood ? Infinity : TOUR_SECONDS, done };
        if (engine && stage !== 'loading') startPilot(engine);
      });
    },
    halt() {
      // Do not wait for a stalled picture before accepting a new destination.
      tell(false);
      finishPassage(false);
      // A new request can interrupt the fade-in. During the return it
      // must not launch the ship back into an already folded picture.
      if (!departing && !held && !onto && !sent) engine?.goOn();
      if (auto) { engine?.take(); auto = resume = false; }
    },
    async fold() {
      departing = true;
      sheet = false; auto = false;
      if (stage === 'loading') return;
      engine?.take();
      if (engine && !failed) await engine.fold();
    },
    close() { tell(false); to(null); },
  };
  // ── By herself ──
  /** Seconds in a picture on the way past; and how long nobody touches anything before she goes on. */
  const TOUR_SECONDS = 26, RESUME_AFTER = 9000;
  let auto = $state(false), resume = $state(false);
  const idle = new IdleTimer();
  let passage: { seconds: number; done: (ok: boolean) => void } | null = null;
  function finishPassage(ok: boolean) {
    passage?.done(ok);
    passage = null;
  }
  function startPilot(v: Voyage) {
    v.sail(passage?.seconds);
    if (!v.auto) { auto = false; finishPassage(false); }
  }
  let secondsLeft = $state(0);
  /** A steering input borrows the controls. Explicitly switching off stays off. */
  function take(temporary = true) {
    if (!auto) return;
    resume = temporary && !still;
    secondsLeft = 0;
    auto = false;
    engine?.take(resume);
    moved = false;
    aimed_for = 0;
    idle.reset();
    if (engine && !resume) line(engine);
    worldStore.rest();
  }
  function give() {
    if (auto || !engine || failed || !open || won || worldStore.going || worldStore.scene !== 'place') return;
    remember(engine);
    tried();
    resume = false;
    releaseControls();
    if (people) { auto = true; startPilot(engine); return; }
    void worldStore.ride();
  }
  function togglePilot(event?: MouseEvent) {
    if (event?.detail && event.currentTarget instanceof HTMLButtonElement) event.currentTarget.blur();
    stir();
    if (auto) take(false); else give();
  }
  // Keep the strip available to someone watching the tour.
  $effect(() => {
    worldStore.hold('place', !!mode && worldStore.shown.place && !worldStore.going &&
      (sheet || (!auto && (stage === 'fly' || quiet))));
  });
  /** The address is the view: send it to someone and they are there. (`r`, not `d`: the array designer takes `d` for its own.) */
  function pictureSearch(id: string) {
    return location.pathname.toLowerCase().replace(/\/$/, '') === `${home}/${id}` ? location.search : null;
  }
  function viewFrom(search: string): View | null {
    // An incomplete link can end after a comma or "r=". Empty fields
    // must not turn into a zero coordinate or maximum zoom.
    const q = new URLSearchParams(search);
    const read = (s: string | null) => s?.trim() ? Number(s) : NaN;
    const at = (q.get('at') ?? '').split(',').map(read);
    if (at.length !== 3 || !at.every((x) => Number.isFinite(x) && Math.abs(x) < 6)) return null;
    const n = (k: string, or: number, lo: number, hi: number) => {
      const v = read(q.get(k));
      return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or;
    };
    return { at: [at[0], at[1], at[2]], d: n('r', 1, 0.004, 8), az: n('az', 0, -7, 7), el: n('el', 0, -1.45, 1.45), on: q.get('on') };
  }
  let savedAt = -Infinity;
  const address = (v: Voyage) => { const a = v.recoveryView; return `${home}/${place!.id}?at=${a.at.join(',')}&r=${a.d}&az=${a.az}&el=${a.el}${a.on ? `&on=${a.on}` : ''}`; };
  // Sample sparingly while moving, then save once more before a flight or
  // a new history entry. A fading picture no longer owns the address.
  function remember(v: Voyage | null = engine, now?: number) {
    if (v?.stage !== 'explore' || !v.chosen) return;
    if (now !== undefined && (v.readout.travelling || now - savedAt < 1200 || v.waiting > 3)) return;
    if (worldStore.going || worldStore.riding || worldStore.scene !== 'place' || !worldStore.shown.place) return;
    if (!place || pictureSearch(place.id) === null) return;
    savedAt = now ?? performance.now();
    const next = address(v);
    if (next !== location.pathname + location.search) {
      try { history.replaceState(history.state, '', next); } catch { /* A restricted history must not block a flight. */ }
    }
  }
  function visibilityChanged() {
    visible = !document.hidden;
    if (!visible) { remember(); releaseControls(); }
  }
  $effect(() => {
    // Leaving About or the lap result invalidates even a pending reply.
    void place; void won; void sheet; void worldStore.going;
    return () => links.clear();
  });
  async function share() {
    if (!engine || !place) return; const url = location.origin + (engine.stage === 'explore' ? address(engine) : `${home}/${place.id}`);
    await links.send({ title: `${place.name}, from the inside`, url }, touch);
  }

  // ── A lap ──
  /** Who to race: whoever sent a link; a guide the first time round; after that the next medal, or your own best while that is closer. */
  function rival(v: Voyage): Rival | null {
    const L = place?.lap, w = v.way; if (!L || !w) return null; if (sent) { const r = unpack(sent, 'Theirs', w, L.v); if (r) return r; }
    const pace = (name: string, t: number) => { const r = unpack(L.pace, name, w, L.v); return r && new Rival(name, t, r.first, r.at, w); }, own = best && unpack(best.code, 'Your best', w, L.v), s = silver(L.gold);
    if (!best || !own) return pace('Guide', Math.round(L.gold * 15) / 10); return best.t > s * 1.15 ? own : best.t > s ? pace('Silver', s) : best.t > L.gold ? pace('Gold', L.gold) : own;
  }
  function line(v: Voyage) { won = null; lapping = false; split = null; const r = rival(v); v.rival = r; against = r && { name: r.name, time: r.time }; }
  let splits = 0;
  function lapped(v: Voyage, n: News) {
    if (n.what === 'off') { lapping = false; split = null; return; } if (n.what === 'start') { lapping = true; behind = 0; rings = n.of; first = v.lap!.first; split = null; soundStore.ring(0); buzz(12); return; }
    behind = n.n; const missed = n.what === 'missed', g = n.gap; split = missed ? { id: ++splits, text: `+${MISSED}`, good: false } : g == null ? null : { id: ++splits, text: `${g > 0 ? '+' : '−'}${Math.abs(g).toFixed(1)}`, good: g <= 0 };
    if (n.what !== 'done') { soundStore.ring(n.n, missed); buzz(missed ? 60 : 12); return; }
    const p = place!, L = p.lap!, code = v.lap!.code(L.v), r = voyageStore.lap(p.id, n.t, code), from = sent && against ? against.time : r.was, better = r.was == null || n.t < r.was;
    won = { t: n.t, medal: r.medal, pay: r.pay, gap: from == null ? null : n.t - from, missed: v.lap!.missed, code }; lapping = false; split = null; soundStore.lap(better || !!r.pay); buzz(40);
  }
  const buzz = (ms: number) => { try { if (touch) navigator.vibrate?.(ms); } catch { /* not on this one */ } };
  function restart() {
    const v = engine;
    if (!v?.way) return;
    take(false);
    resume = false;
    sheet = held = false;
    releaseControls();
    line(v);
    v.race();
  }
  async function dare() {
    if (!won || !place) return; const url = `${location.origin}/sky/${place.id}?lap=${won.code}`, text = `I flew through the ${place.name.replace(/^The /, '')} in ${clock(won.t)}. My Starship is waiting for you there.`;
    await links.send({ title: `Race me through the ${place.name.replace(/^The /, '')}`, text, url }, touch);
  }

  // ── A picture to keep ──
  let flash = $state(false), savedMessage = $state('');
  let visible = $state(!document.hidden), away = $state(false);
  let saving = false, messageTimer = 0;
  function notice(message: string) {
    clearTimeout(messageTimer);
    savedMessage = message;
    messageTimer = window.setTimeout(() => savedMessage = '', 1800);
  }
  async function snap() {
    const v = engine, p = place;
    if (!v || !p || !open || flash || saving) return;
    stir();
    saving = true;
    const tall = innerHeight > innerWidth, w = tall ? 1080 : 1920, h = tall ? 1350 : 1080;
    try {
      const c = v.photo(w, h);
      let blob: Blob | null;
      try {
        const g = c.getContext('2d')!, m = w * (tall ? 0.045 : 0.03);
        flash = true;
        setTimeout(() => flash = false, 260);
        soundStore.shutter();
        const dark = g.createLinearGradient(0, h, 0, h - m * 5.4); dark.addColorStop(0, 'rgba(0, 0, 0, 0.72)'); dark.addColorStop(1, 'rgba(0, 0, 0, 0)'); g.fillStyle = dark; g.fillRect(0, h - m * 5.4, w, m * 5.4);
        g.textBaseline = 'alphabetic'; g.fillStyle = '#fff'; g.font = `400 ${m * 1.5}px 'Instrument Serif', Georgia, serif`; g.fillText(p.name, m, h - m * 1.75); g.font = `400 ${m * 0.40}px 'Geist', ui-sans-serif, system-ui, sans-serif`; g.fillStyle = 'rgba(255, 255, 255, 0.72)';
        g.fillText(`orbital-works.vercel.app${home}`, m, h - m); const credit = `Made from a picture by ${p.credit}${about?.by ? `. ${about.title}, found by ${about.by}` : ''}`; if (tall) g.fillText(credit, m, h - m * 0.45); else { g.textAlign = 'right'; g.fillText(credit, w - m, h - m); }
        blob = await new Promise<Blob | null>(done => c.toBlob(done, 'image/jpeg', 0.92));
      } finally {
        // The browser share sheet can stay up indefinitely. It only needs the file.
        c.width = c.height = 0;
      }
      if (engine !== v || place !== p || !open || worldStore.going) return;
      if (!blob) { notice('Couldn’t save the picture'); return; }
      const file = new File([blob], `${p.id}-orbital-works.jpg`, { type: 'image/jpeg' });
      if (touch && navigator.canShare?.({ files: [file] })) {
        away = true;
        await navigator.share({ files: [file], title: p.name });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        a.click();
        notice('Saved');
      }
    } catch (error) {
      if (v === engine && !(error instanceof DOMException && error.name === 'AbortError')) notice('Couldn’t save the picture');
    } finally {
      away = saving = false;
    }
  }

  // ── The place ──
  $effect(() => {
    const p = place, c = canvas; void again; if (!p || !c || cancelled) return;
    let dead = false, raf = 0, v: Voyage | null = null;
    let frames: VisibleFrames | null = null;
    // A new visit clears the finds in to(). A replacement canvas stays on this visit.
    releaseControls(); stage = 'loading'; progress = 0; failed = null; chosen = null; pay = 0; stick = null; won = null; lapping = false; split = null; savedAt = -Infinity;
    // The gallery preloads a picture before its address changes. Never
    // carry the previous picture's camera or lap across that handoff.
    const search = pictureSearch(p.id) ?? '';
    const code = new URLSearchParams(search).get('lap');
    sent = code && p.lap && timeOf(code) ? code : null;
    held = false;
    const fit = () => {
      releasePointers();
      const width = innerWidth;
      // Halfway between the label margins (12px left, 64px by the rail).
      labelMiddle = width / 2 - 26;
      v?.size(width, innerHeight, devicePixelRatio);
    };
    const load = new AbortController();
    const deadline = loadDeadline(document, () => fail('load'));
    let ready = $state(false), retry = 0, firstFrame = 0;
    const dispose = () => {
      ready = false;
      deadline.stop();
      load.abort();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(firstFrame);
      c.removeEventListener('webglcontextlost', lost);
      removeEventListener('resize', fit);
      if (import.meta.env.DEV) {
        const debug = window as unknown as { voy?: Voyage };
        if (debug.voy === v) delete debug.voy;
      }
      if (engine === v) engine = null;
      v?.dispose();
      v = null;
    };
    function fail(reason: 'load' | 'graphics') {
      if (dead || load.signal.aborted) return;
      dispose();
      stage = 'loading';
      failed = reason;
      restoreControl = null;
      hurryOnArrival = false;
      sheet = false;
      auto = resume = false;
      finishPassage(false);
      tell(false);
    }
    function advanced(k: number) {
      if (dead || load.signal.aborted) return;
      progress = k;
      deadline.reset();
    }
    // A phone can reclaim a background canvas. Keep the passage but wait
    // for the page to be visible before allocating its replacement.
    const recover = () => {
      if (dead) return;
      if (document.hidden) document.addEventListener('visibilitychange', recover, { once: true });
      else again += 1;
    };
    // The buttons remount with the canvas. Keep a position within a stable
    // group, never a detached element or a changing label such as Next.
    function focusedControl() {
      const active = document.activeElement;
      if (!active || !root?.contains(active) || sheet) return null;
      for (const group of ['.ui .act button', '.tl button', '.tr button', '.say .who', '.over .name']) {
        const index = Array.from(root.querySelectorAll(group)).indexOf(active);
        if (index >= 0) return { group, index };
      }
      return null;
    }
    function refocus() {
      const target = restoreControl;
      restoreControl = null;
      if (!target || sheet || worldStore.going || document.activeElement !== document.body) return;
      root?.querySelectorAll<HTMLElement>(target.group)[target.index]?.focus({ preventScroll: true });
    }
    const lost = (e: Event) => {
      e.preventDefault();
      if (dead || load.signal.aborted) return;
      releaseControls();
      stir();
      // A temporary takeover ends with this canvas. Its replacement
      // returns to exploration unless a real tour still owns the flight.
      resume = false;
      secondsLeft = 0;
      idle.reset();
      if (v?.stage === 'explore') {
        restoreView = v.recoveryView;
        restoreControl = focusedControl();
      }
      stage = 'loading';
      // dispose also releases anyone waiting for the last frame of a fold.
      if (v?.stage === 'leaving') { dispose(); return; }
      const now = performance.now();
      if (now - lostAt > 30_000) lostTimes = 0;
      lostAt = now;
      if (++lostTimes > 2) { fail('graphics'); return; }
      dispose();
      if (document.hidden) recover();
      else retry = window.setTimeout(recover, 250);
    };
    const loop = (now: number) => {
      if (!v || !frames || document.hidden || load.signal.aborted || v.renderer.getContext().isContextLost()) return;
      raf = requestAnimationFrame(loop);
      const dt = frames.take();
      hands(v, Math.min(dt, 0.1));
      v.frame(dt);
      if (resume && !auto && stage === 'fly' && !sheet && !sent && !won && !lapping) {
        const elapsed = idle.tick(now);
        secondsLeft = elapsed < 500 ? 0 : Math.max(0, Math.ceil((RESUME_AFTER - elapsed) / 1000));
        if (elapsed >= RESUME_AFTER) give();
      }
      paint(v.readout, v.stage);
      remember(v, now);
      settleControls(now);
      soundStore.voyage(v.thrust);
    };
    // Preload once behind the gallery. Only the front picture needs a
    // running animation, controls, and engine sound. Context recovery and
    // the ready signal remain independent of this pause.
    $effect(() => {
      if (!ready || !worldStore.shown.place || away || sheet || links.manual) return;
      // Preserve fractions of a visible frame across short tab switches.
      // A deliberate pause or a new scene gets a fresh clock.
      frames = new VisibleFrames(document);
      $effect(() => {
        if (!visible) return;
        stirredAt = performance.now();
        quiet = false;
        raf = requestAnimationFrame(loop);
        return () => { cancelAnimationFrame(raf); idle.pause(); soundStore.voyage(null); };
      });
      return () => { frames?.dispose(); frames = null; };
    });
    c.addEventListener('webglcontextlost', lost);
    addEventListener('resize', fit);
    (async () => {
      const { Voyage: V } = await import('../voyage/engine'); if (load.signal.aborted) return;
      deadline.reset();
      v = new V(c, isLite, still); engine = v; if (import.meta.env.DEV) (window as unknown as { voy: Voyage }).voy = v; fit(); stirredAt = performance.now();
      // A cold WebGL context can consume the import's entire window.
      // Give the files their own chance to make progress.
      deadline.reset();
      v.onStage = (s) => {
        // Home and a name can also leave flight, without using Stop flying.
        if (stage === 'fly' && s === 'explore') { take(false); resume = false; }
        releaseControls();
        stage = s;
        stirredAt = performance.now();
        quiet = false;
        if (s !== 'fly') { won = null; lapping = false; split = null; }
      };
      v.onLap = (n) => lapped(v!, n);
      v.onArrive = (t) => {
        chosen = t;
        // Time spent flying to a discovery isn't reading time.
        if (t) { stir(); return; }
        // The old caption clears when a trip starts. Save its destination
        // now, before Back or reload can interrupt the camera.
        pay = 0;
        remember(v);
      };
      v.onFind = (id) => reached(p.id, id);
      v.onThrough = () => { if (engine === v) finishPassage(true); };
      await v.enter(p, sent ? null : restoreView ?? viewFrom(search), advanced, !!sent || onto || worldStore.riding, seen || !!restoreView, load.signal, here);
      if (load.signal.aborted) return;
      deadline.stop();
      beginVisit(v);
      if (seen || restoreView) v.frame(1 / 60);
      restoreView = null;
      held = !!sent;
      shape = v.aspect;
      if (!p.people) voyageStore.enter(p.id);
      ready = true;
      firstFrame = requestAnimationFrame(() => {
        if (dead || load.signal.aborted) return;
        refocus();
        tell(true);
      });
      if (onto) { onto = false; if (v.way) restart(); else v.goOn(); }
    })().catch((e) => {
      if (load.signal.aborted) return;
      console.warn('voyage', e);
      fail(v ? 'load' : 'graphics');
    });
    return () => {
      dead = true;
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', recover);
      dispose();
    };
  });
  function reached(pid: string, id: string) {
    here = [...here, id]; soundStore.chime(); if (!people) { pay = voyageStore.find(pid, id); return; }
    if (stage === 'fly') { passing = place?.finds.find((f) => f.id === id) ?? null; clearTimeout(passed); passed = window.setTimeout(() => (passing = null), 4200); }
  }
  function go(id: string) {
    const v = engine, t = v?.byId(id);
    if (!v || !t) return;
    stir();
    // The engine selects immediately, the caption only on arrival. A
    // second press mid-flight must not send the camera back to time zero.
    if (!chosen && v.chosen?.id === id) return;
    v.travel(t);
  }
  /** The next picture; from the end of a lap or to begin one, straight to its first ring. */
  function forth(lap: boolean) { if (!following) return; const id = following.id; show(id); onto = lap; }
  function onward() { if (won?.medal === 'gold' && !sent) { forth(true); return; } if (won || held) { restart(); return; } if (stage === 'fly') fly(); if (nextFind) go(nextFind.id); else if (following) show(following.id); }
  function fly() {
    const v = engine;
    if (!v) return;
    sheet = false;
    stir();
    if (stage === 'fly') { take(false); resume = false; v.stop(); }
    else { remember(v); line(v); v.fly(); }
  }
  /** A star's measurements as a line this wide and this tall, pixels. */
  const WIDE = 176, TALL = 36, rise = (v: number) => TALL - 4 - (v / 100) * (TALL - 8);
  // ── What is drawn over it, every frame: moved by hand, since it moves with the camera ──
  let names = $state<HTMLButtonElement[]>([]);
  let labelMiddle = 0;
  let dot: HTMLElement | undefined = $state(), edge: HTMLElement | undefined = $state(), time: HTMLElement | undefined = $state(), pin: SVGCircleElement | undefined = $state(), cross: HTMLElement | undefined = $state(), bead: SVGCircleElement | undefined = $state();
  let hot = $state(false), aimed = $state(false);
  const put = (e: HTMLElement | undefined, x: number, y: number) => { if (e) e.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; };
  function paint(o: Readout, now: Stage) {
    const c = o.d < 2.1; if (c !== close) close = c;
    for (let i = 0; i < o.labels.length; i++) {
      const l = o.labels[i], e = names[i];
      if (!e) continue;
      const on = (now === 'explore' || (people && now === 'fly')) && l.on && (o.travelling || chosen?.id !== l.id);
      e.style.visibility = on ? 'visible' : 'hidden';
      if (!on) continue;
      put(e, l.x, l.y);
      if (now === 'explore') {
        e.classList.toggle('left', l.x > labelMiddle);
        e.style.setProperty('--star-x', Math.round(l.x) + 'px');
      }
    }
    // The star does what the line says, and a bead on the line says where it is.
    if (bead && about?.line && o.along >= 0) { const y = about.line.y, q = o.along * (y.length - 1), j = Math.min(y.length - 2, Math.floor(q)); bead.setAttribute('cx', (o.along * WIDE).toFixed(1)); bead.setAttribute('cy', rise(y[j] + (y[j + 1] - y[j]) * (q - j)).toFixed(1)); }
    if (pin) { pin.setAttribute('cx', (o.u * shape).toFixed(3)); pin.setAttribute('cy', o.v.toFixed(3)); }
    if (!!o.hover !== hot) hot = !!o.hover; if (o.hover) put(dot, o.hover.x, o.hover.y);
    const t = o.target, off = !!t && !t.on; if (off !== aimed) aimed = off; if (t && edge) edge.style.transform = `rotate(${(-t.turn).toFixed(3)}rad)`;
    if (o.lap && time && !won) { const s = clock(o.lap.t); if (time.textContent !== s) time.textContent = s; }
  }

  // ── Hands ──
  const input = new HeldControls();
  const { keys, fingers } = input;
  /** When something was last chosen by a tap: the click that comes after it may land on a name that has only just appeared there. */
  let tapped = -Infinity;
  // A tap that reveals the labels must neither pick through the canvas
  // nor activate a link that appears under the finger before click.
  let wakeTap = false;
  function beginTap(e: PointerEvent) {
    const onPicture = (e.target as Element).classList.contains('hands');
    wakeTap = (!open && onPicture) || (stage === 'explore' && (fingers.size > 0 || (quiet && onPicture)));
  }
  function guardClick(e: MouseEvent) {
    if (!wakeTap || !e.detail) return; // Keyboard and assistive activation.
    e.preventDefault();
    e.stopPropagation();
  }
  let from = { x: 0, y: 0, t: 0, far: 0, button: 0 }, lastMove = 0, /** Where the mouse is, once it has moved: she goes to what is under it. It takes hold gently, since it is usually still on the button that was pressed. */ aim: { x: number; y: number } | null = null, moved = false, was = false, aimed_for = 0; const steps = new Keys();
  const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  const MOVES: Record<string, [number, number, number]> = { KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyE: [0, 1, 0], KeyQ: [0, -1, 0] };
  /** A game controller, where there is one: the left stick, A or the trigger to boost, Start to begin again, B to look around. */
  let pressed = 0;
  const readGamepad = gamepadReader(navigator);
  function pad(): { x: number; y: number; boost: boolean } | null {
    const g = document.hasFocus() ? readGamepad() : null;
    if (!g) { pressed = 0; return null; }
    const d = (v: number) => Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86;
    const on = (i: number) => !!g.buttons[i]?.pressed;
    const now = (on(9) ? 1 : 0) | (on(1) ? 2 : 0) | (on(0) ? 4 : 0);
    const fresh = now & ~pressed;
    pressed = now;
    if (fresh & 1 || (won && fresh & 4)) restart();
    else if (fresh & 2) fly();
    return { x: d(g.axes[0]), y: -d(g.axes[1]), boost: !won && (on(0) || (g.buttons[7]?.value ?? 0) > 0.3) };
  }
  /** Keys held down, and the ship's stick, once a frame. */
  function hands(v: Voyage, dt: number) {
    let x = 0, y = 0; for (const k of keys) { const a = ARROWS[k]; if (a) { x += a[0]; y += a[1]; } }
    if (v.stage === 'explore') {
      if (fingers.size === 2) twoFingers(v);
      const fast = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.6 : 1; if (x || y) { v.drag(-x * dt * 230 * fast, y * dt * 190 * fast, dt); was = true; } else if (was) { was = false; v.release(false); }
      const m = [0, 0, 0]; for (const k of keys) { const a = MOVES[k]; if (a) for (let i = 0; i < 3; i++) m[i] += a[i] * fast; } v.slide(m[0], m[1], m[2]);
      if (keys.has('Equal') || keys.has('NumpadAdd')) v.zoom(Math.exp(-dt * 1.5 * fast)); if (keys.has('Minus') || keys.has('NumpadSubtract')) v.zoom(Math.exp(dt * 1.5 * fast)); return;
    }
    if (v.stage !== 'fly') return;
    const g = pad();
    if (engine?.stage !== 'fly') return;
    for (const k of keys) { const a = MOVES[k]; if (a) { x += a[0]; y += a[2]; } }
    const boost = !!g?.boost || input.boosting || keys.has('Enter') || keys.has('NumpadEnter');
    if (boost !== boosting) boosting = boost;
    if (auto) { if (g && (Math.hypot(g.x, g.y) > 0.3 || g.boost)) take(); else return; }
    let push: Pick<Steer, 'x' | 'y' | 'to'> = steps.press(Math.sign(x), Math.sign(y), dt); if (stick) push = thumb(stick.dx, stick.dy, innerWidth, innerHeight); else if (g && (g.x || g.y)) push = lever(g.x, g.y);
    const on = !!x || !!y || !!stick || !!(g && (g.x || g.y)); if (on || boost) idle.reset(); if (on) { moved = false; aimed_for = 0; } if (!on && moved && aim && Math.abs(push.x) < 0.02 && Math.abs(push.y) < 0.02) { v.steer = { x: 0, y: 0, to: aim, hold: Math.min(1, (aimed_for += dt) / 1.1), boost, active: true }; return; }
    v.steer = { ...push, boost, active: on || boost || Math.abs(push.x) > 0.02 || Math.abs(push.y) > 0.02 };
  }
  function startBoost(e: PointerEvent) {
    if (e.button !== 0 || !input.capture(e)) return;
    input.boost(e.pointerId);
    idle.reset();
  }
  function down(e: PointerEvent) {
    if (sheet) return;
    stir();
    if (!open) { if (e.button === 0) hurry(); return; }
    if (!engine || worldStore.going) return;
    if (stage === 'fly' && e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      startBoost(e);
      if (auto && input.hasBoost(e.pointerId)) { take(); aim = { x: e.clientX, y: e.clientY }; moved = true; }
      return;
    }
    if (!input.capture(e)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (stage === 'fly') {
      idle.reset();
      stick = drag(fingers, stick);
      if (auto && fingers.size > 1) take();
      return;
    }
    engine.point(null);
    engine.release(true);
    pulled = 0;
    if (fingers.size === 2) twoFingers(engine, true);
    from = { x: e.clientX, y: e.clientY, t: e.timeStamp, far: 0, button: e.button };
    lastMove = e.timeStamp;
  }
  // Read both contacts together before drawing. Treating each half of a
  // pinch as a pan would immediately drop the discovery and its light curve.
  let pair: { x: number; y: number; d: number; mode?: 'zoom' | 'pan' };
  function twoFingers(v: Voyage, start = false) {
    const [a, b] = fingers.values();
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y);
    if (start || d <= 8 || pair.d <= 8) { pair = { x, y, d }; return; }
    const dx = x - pair.x, dy = y - pair.y;
    if (!pair.mode) {
      const span = Math.abs(d - pair.d), shift = Math.hypot(dx, dy);
      if (span <= 5 && shift <= 5) return;
      pair.mode = span > shift ? 'zoom' : 'pan';
    }
    if (pair.mode === 'pan') {
      if (dx || dy) v.nudge(dx, dy);
    } else if (d !== pair.d) {
      const scale = pair.d / d;
      pull(Math.log(scale) * 1.6);
      v.zoom(scale);
    }
    pair.x = x; pair.y = y; pair.d = d;
  }
  function move(e: PointerEvent) {
    if (!engine || !open || sheet || worldStore.going) return;
    stir();
    if (e.pointerType === 'mouse') put(cross, e.clientX, e.clientY);
    if (stage === 'fly') {
      if (e.pointerType !== 'mouse' && fingers.has(e.pointerId)) {
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        stick = drag(fingers, stick);
        if (auto && stick && Math.hypot(stick.dx, stick.dy) > 14) take();
      }
      else if (e.pointerType === 'mouse' && (!e.buttons || input.hasBoost(e.pointerId))) { const was = aim; aim = { x: e.clientX, y: e.clientY }; if (!auto && was && Math.hypot(aim.x - was.x, aim.y - was.y) > 1.5) { moved = true; idle.reset(); } }
      return;
    }
    const f = fingers.get(e.pointerId); if (!f) { if (e.pointerType === 'mouse' && !e.buttons) engine.point({ x: e.clientX, y: e.clientY }); return; }
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    f.x = e.clientX; f.y = e.clientY;
    if (fingers.size > 1) return;
    if (from.button === 2) engine.nudge(dx, dy);
    else {
      from.far = Math.max(from.far, Math.hypot(f.x - from.x, f.y - from.y));
      if (from.far > 160) tried();
      if (from.far > (touch ? 9 : 4)) engine.drag(dx, dy, (e.timeStamp - lastMove) / 1000);
    }
    lastMove = e.timeStamp;
  }
  function clearAim() {
    aim = null;
    moved = false;
    aimed_for = 0;
  }
  // A drag or aim belongs to one viewport. Keep independent key presses.
  function releasePointers() {
    if (fingers.size && stage === 'explore') {
      engine?.release(true);
      wakeTap = true;
      pulled = 0;
    }
    input.clearPointers();
    stick = null;
    clearAim();
  }
  function up(e: PointerEvent) {
    // A cancelled mouse takeover loses both aim and thrust. Normal release
    // also sends lostpointercapture, after lift has removed that contact.
    if (e.type !== 'pointerup' && e.pointerType === 'mouse' && input.hasBoost(e.pointerId)) clearAim();
    if (stage === 'explore' && fingers.has(e.pointerId)) {
      if (e.type !== 'pointerup' || sheet || worldStore.going) { releasePointers(); return; }
      if (engine && fingers.size === 2) twoFingers(engine);
    }
    if (!input.lift(e.pointerId)) return;
    if (stick) stick = drag(fingers, stick);
    if (!engine || stage !== 'explore') return;
    pulled = 0;
    if (fingers.size === 2) twoFingers(engine, true);
    if (fingers.size > 1) return;
    if (fingers.size === 1) {
      // The remaining finger may start an orbit, never a new tap.
      from = { ...fingers.values().next().value!, t: e.timeStamp, far: 0, button: -1 };
      lastMove = e.timeStamp;
      return;
    }
    engine.release(e.timeStamp - lastMove > 90);
    const far = Math.max(from.far, Math.hypot(e.clientX - from.x, e.clientY - from.y));
    if (!wakeTap && far <= (touch ? 9 : 4) && e.timeStamp - from.t < 500 && from.button === 0) {
      const t = engine.pick(e.clientX, e.clientY, touch ? 28 : 16);
      if (t && t.id !== chosen?.id) { tried(); tapped = e.timeStamp; engine.travel(t); }
    }
  }
  /** Pulled back as far as it goes, and still pulling: out of the picture, to where it hangs. */
  let pulled = 0;
  function pull(by: number) { if (by <= 0 || stage !== 'explore' || !engine || engine.view.d < 7.3) { pulled = 0; return; } pulled += by; if (pulled > 0.5) { pulled = 0; leave(); } }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    stir();
    if (!engine || stage !== 'explore' || sheet || worldStore.going) return;
    const k = e.deltaMode === 1 ? 32 : 1;
    pull(e.deltaY * k * (e.ctrlKey ? 0.009 : 0.0016));
    engine.zoom(Math.exp(Math.max(-260, Math.min(260, e.deltaY * k)) * (e.ctrlKey ? 0.009 : 0.0009)));
  }
  function onKey(e: KeyboardEvent) {
    if (!mode || worldStore.scene !== 'place') return;
    // Release before looking at modifiers, focus or changes of destination.
    e.stopImmediatePropagation();
    if (e.type === 'keyup') { keys.delete(e.code); return; }
    if (links.manual || !enteringPicture() || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    stir();
    const k = e.key.toLowerCase();
    if (sheet) {
      // Let the browser scroll, activate links and dismiss the dialog with Escape.
      if (!e.repeat && (k === 'i' || k === '?')) sheet = false;
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!e.repeat) { if (stage === 'fly') fly(); else leave(); }
      return;
    }
    const button = e.target instanceof HTMLButtonElement;
    const link = e.target instanceof HTMLAnchorElement;
    if (!open) {
      if (!button && !link && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        if (!e.repeat) hurry();
      }
      return;
    }
    if (worldStore.going || !place) return;
    const boostButton = button && (e.target as HTMLButtonElement).classList.contains('boost');
    const boostKey = (e.code === 'Space' && !button && !link) ||
      (boostButton && (e.code === 'Space' || e.key === 'Enter'));
    if (e.code in ARROWS || e.code in MOVES || /^(Shift|Equal|Minus|Numpad(Add|Subtract))/.test(e.code) || boostKey) {
      if (!e.code.startsWith('Shift')) e.preventDefault();
      if (e.repeat) return;
      if (auto && (e.code in ARROWS || /^Key[WASD]$/.test(e.code) || boostKey)) take();
      input.press(e);
      return;
    }
    if (e.repeat) return;
    if (e.code === 'KeyZ' && !lapping && !sent) togglePilot();
    else if (k === 'r' && stage === 'fly') restart();
    else if (k === 'n' || (k === 'enter' && !button && !link)) onward();
    else if (k === 'h') engine?.home();
    else if (k === 'f') fly();
    else if (k === 'p') void snap();
    else if (k === 'm') soundStore.toggle();
    else if ((k === 'i' || k === '?') && !auto) sheet = true;
  }

  function releaseControls() {
    input.clear();
    stick = null;
    clearAim();
    was = boosting = false;
    pulled = steps.x = steps.y = 0;
    idle.pause();
    if (!engine) return;
    engine.release(true);
    engine.point(null);
    engine.slide(0, 0, 0);
    engine.steer = { x: 0, y: 0, boost: false, active: false };
  }
  function showAbout(dialog: HTMLDialogElement) {
    releaseControls();
    dialog.showModal();
    return { destroy: () => dialog.close() };
  }
</script>

<svelte:document onvisibilitychange={visibilityChanged} />
<svelte:window onkeydowncapture={onKey} onkeyupcapture={onKey} onblur={releaseControls} />

{#snippet bit(label: string, html: string, press: () => void)}<button class="bit" aria-label={label} data-tip={touch ? undefined : label} onclick={press}>{@html html}</button>{/snippet}

{#if mode}
  <div class="deep" use:isolate class:quiet inert={departing || !worldStore.shown.place} class:up={worldStore.shown.place} style="--blend: {BLEND}ms" bind:this={root}
    onpointerdowncapture={beginTap} onclickcapture={guardClick} onfocusin={stir}
    role="dialog" aria-label={place ? `${place.name}, from the inside` : 'Deep space'}>
    {#key `${home}${mode}${again}`}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="behind" class:hands={!place} class:gone={!!place && stage !== 'loading' && !failed} onpointerdown={down}>
        <VoyagePhoto id={mode} />
      </div>
      {#if place}<canvas bind:this={canvas} class:on={stage !== 'loading' && !failed}></canvas>{/if}
    {/key}
    {#if !place}
      <div class="title">
        <h2>{placeById(mode)?.name ?? 'Deep space'}</h2>
        {#if failed === 'catalog'}
          <p role="alert">The discoveries for this picture didn’t load.</p>
          <small>{placeById(mode)?.credit}</small>
          <button class="go" onclick={() => location.reload()}>Reload</button>
        {:else}
          <p role="status">Loading discoveries…</p>
        {/if}
      </div>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="hands" class:hot class:fly={stage === 'fly' && !won && !auto} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onlostpointercapture={up} onpointerleave={() => { engine?.point(null); moved = false; aimed_for = 0; }} onwheel={wheel} oncontextmenu={(e) => e.preventDefault()}></div>

      {#if failed}
        <div class="title">
          <h2>{place.name}</h2>
          <p>{failed === 'graphics' ? 'This browser could not start the 3D graphics.' : 'The 3D view didn’t finish loading.'}</p>
          <small>{place.credit}</small>
          <button class="go" onclick={() => (again += 1)}>Try again</button>
        </div>
      {:else if sent && (stage === 'loading' || stage === 'picture')}
        <div class="title" out:fade={{ duration: still ? 0 : 500 }}>
          <h2>{place.name}</h2><p class="big">{clock(timeOf(sent) ?? 0)}</p>
          {#if held}<button class="go" onclick={restart}>{@html ICON_STARSHIP}Race</button>{:else}<i class="load" role="progressbar" aria-label="Loading" aria-valuenow={Math.round(progress * 100)} style="--k: {0.06 + progress * 0.94}"></i>{/if}
        </div>
      {:else if (stage === 'loading' || stage === 'picture') && worldStore.scene === 'place' && !departing && enteringPicture() && !worldStore.riding}
        <!-- A restored camera goes straight to its caption. Only a normal
             arrival leaves time for the full title to fade away. -->
        <div class="title" out:fade={{ duration: still || open || failed ? 0 : 1100 }}><h2>{place.name}</h2>{#if people}<p class="lead">{place.line}</p>{/if}<i class="load" class:done={stage !== 'loading'} role="progressbar" aria-label="Loading" aria-valuenow={Math.round(progress * 100)} style="--k: {0.06 + progress * 0.94}"></i></div>
      {/if}

      {#if open && !failed}
        <div class="over" class:aloft={stage === 'fly'} inert={stage === 'fly'}>
          {#each place.finds as f, i (f.id)}<button class="name" class:got={here.includes(f.id)} aria-label={f.title} bind:this={names[i]} style="visibility: hidden" onclick={(e) => { if (!e.detail || e.timeStamp - tapped > 350) go(f.id); }}><i></i><span>{f.title}</span></button>{/each}
          <div class="dot" class:on={hot && stage === 'explore'} bind:this={dot}><i></i></div>
          {#if stage === 'fly' && !won && !auto}{#if aimed}<div class="edge" bind:this={edge}><i>{@html I.next}</i></div>{/if}{#if !touch}<div class="cross" bind:this={cross}><i></i></div>{/if}{/if}
        </div>
        {#if stage !== 'fly' || won}<div class="shade" transition:fade={{ duration: still ? 0 : 500 }}></div>{/if}

        {#if stage === 'explore'}
          <div class="ui" transition:fade={{ duration: still ? 0 : 400 }}>
            {#if about && close}{#key about.id}<div class="say" class:theirs={!!about.by} in:fade={{ duration: still ? 0 : 700, delay: still ? 0 : 150 }}>
              {#if about.line}<div class="line" role="img" aria-label="Its brightness, as it was measured: {about.line.span}"><svg viewBox="0 0 {WIDE} {TALL}" width={WIDE} height={TALL} aria-hidden="true"><polyline points={about.line.y.map((v, i, a) => `${((i / (a.length - 1)) * WIDE).toFixed(1)},${rise(v).toFixed(1)}`).join(' ')} />{#each about.line.dots ?? [] as [x, y]}<circle cx={x * WIDE} cy={rise(y)} r="2" />{/each}<circle class="bead" r="4" cx="-9" cy="0" bind:this={bead} /></svg><span>{about.line.span}</span></div>{/if}
              <h2>{about.title}{#if pay}<small>+${pay}M</small>{/if}</h2><p>{about.text}</p>
              {#if about.by && about.entry}<a class="who" href={book?.report(about.entry)} target="_blank" rel="noopener"><span>{about.name ? `${about.name}, found` : 'Found'} by {about.by}.</span> <span>{about.seen || (about.name ? 'The report' : 'No second check yet.')}{@html I.out}</span></a>{/if}
            </div>{/key}{/if}
            <div class="act">
              {#if place.finds.length > 7}<p class="which">{#if which}{which} of {place.finds.length}{/if}</p>{:else}<div class="dots" role="group" aria-label="What there is to see">{#each place.finds as f (f.id)}<button class:got={here.includes(f.id)} class:now={chosen?.id === f.id} aria-label={f.title} onclick={() => go(f.id)}><i></i></button>{/each}</div>{/if}
              <button class="round" aria-label={nextFind ? `Next: ${nextFind.title}` : `Next picture: ${following?.name}`} onclick={onward}>{@html I.next}</button>
              <button class="go" onclick={fly}>{@html ICON_STARSHIP}Fly</button>
            </div>
          </div>
        {/if}

        {#if stage === 'fly' && !won && !auto}
          {#if track && !resume}<svg class="track" viewBox={track.box} aria-hidden="true"><polygon points={track.line} />{#if lapping}<polygon class="done" points={track.line} pathLength="1" stroke-dasharray="{behind / rings} {1 - behind / rings}" stroke-dashoffset={-first / rings} />{/if}<circle bind:this={pin} r="0.035" /></svg>{/if}
          <div class="clock">
            {#if lapping}<b bind:this={time}>0:00.0</b>{#if split}{#key split.id}<em class:good={split.good}>{split.text}</em>{/key}{/if}
            {:else if goal && !resume}<span class={goal.medal}>{goal.t}</span>{/if}
          </div>
          {#if passing}{#key passing.id}<p class="tell past" in:fade={{ duration: 400 }} out:fade={{ duration: 300 }}><b>{passing.title}</b>Found by {passing.by}</p>{/key}
          {:else if !resume && !best && !lapping && !(people && here.length > 1)}<p class="tell" out:fade={{ duration: 300 }}>{touch ? 'Drag to steer' : 'Mouse to steer, hold to boost'}</p>{/if}
          {#if stick}<FlightStick {stick} />{/if}
          {#if touch}
            <button class="boost" class:on={boosting} aria-label="Boost" aria-keyshortcuts="Space"
              onpointerdown={startBoost} onpointerup={up} onpointercancel={up} onlostpointercapture={up}
              oncontextmenu={(e) => e.preventDefault()}></button>
          {/if}
        {/if}

        {#if won}
          <div class="won" role="status" in:fade={{ duration: still ? 0 : 600, delay: still ? 0 : 600 }}>
            <p><b class={won.medal}>{clock(won.t)}</b><span class="unseen">{won.medal}</span>{#if won.gap != null}<em class:good={won.gap <= 0}>{won.gap > 0 ? '+' : '−'}{Math.abs(won.gap).toFixed(1)}</em>{/if}{#if won.pay}<em class="good">+${won.pay}M</em>{/if}</p>
            <div class="act">
              {#if won.medal === 'gold' && !sent}{@render bit('Again', I.again, restart)}{/if}
              {@render bit(sent ? 'Send it back' : 'Race a friend', I.send, dare)}
              {@render bit('Save a picture', I.camera, snap)}
              {#if won.medal === 'gold' && !sent}<button class="go" aria-label="Next lap: {following?.name}" onclick={onward}>Next{@html I.next}</button>{:else}<button class="go" onclick={restart}>{@html I.again}Again</button>{/if}
            </div>
          </div>
        {/if}

        <div class="tl">
          {#if stage === 'fly'}{@render bit('Stop flying', I.close, fly)}{:else}{@render bit('Back out', I.back, leave)}{/if}
          {#if !won && !sheet && !sent && !lapping}
            <button class="pilot" aria-pressed={auto} onclick={togglePilot}>Autopilot{#if resume && secondsLeft}<span aria-hidden="true">in {secondsLeft}s</span>{/if}</button>
          {/if}
        </div>
        {#if flash}<div class="flash" out:fade={{ duration: 500 }}></div>{/if}
        {#if savedMessage || links.copied}<p class="kept" role="status" transition:fade={{ duration: 200 }}>{savedMessage || 'Copied'}</p>{/if}
      {/if}

      <!-- Preserve the dialog, its scroll position and its focus target
           while a replacement canvas loads for this same destination. -->
      {#if stage === 'explore' || (sheet && stage === 'loading')}<div class="tr" transition:fade={{ duration: still ? 0 : 400 }}>{@render bit('Save a picture', I.camera, snap)}{@render bit('About', I.info, () => (sheet = !sheet))}</div>{/if}

      {#if sheet}
        <dialog class="sheet" aria-label="About {place.name}" use:showAbout
          oncancel={(e) => { e.preventDefault(); sheet = false; }} onoutroend={(e) => e.currentTarget.close()}
          transition:fade={{ duration: still ? 0 : 200 }}>
          {@render bit('Close', I.close, () => (sheet = false))}
          <div>
            <h2>{place.name}</h2>
            {#if people && book}
              <p>People found all of this in the first data from NASA’s Roman telescope and posted it on <a href="https://skydex.org" target="_blank" rel="noopener">Skydex</a>. {book.checked} of their {book.entries} reports have been checked by somebody else, so take none of it for certain.</p>
              {#if place.finds.some((f) => f.line)}<p>{place.id === 'lmc' ? 'Every star keeps the beat that was measured for it, an hour to a second; where in it each begins is made up. ' : ''}The line over a name is the star’s own measurements. How far it swings is drawn larger than it is.</p>{/if}
              {#if place.finds.some((f) => f.near)}<p>Each thing is at its own place in the picture. Up close it is the finder’s own.</p>{/if}
            {:else}<p>{place.far}. {place.model}</p>{/if}
            <p>{touch ? 'Drag to look round, pinch to go closer, tap anything to go there. Flying: drag to steer, hold the disc to boost. Tap Autopilot to let Starship fly. There is no edge: it goes on in copies of itself, and a steep dive or climb goes through the clouds.' : 'Drag to look round, scroll to go closer, click anything to go there. F flies: steer with the mouse, the arrow keys or a controller, hold the button or space to boost, R starts again. Z switches autopilot on or off. There is no edge: it goes on in copies of itself, and a steep dive or climb goes through the clouds.'}</p>
            <p class="set"><button onclick={() => soundStore.toggle()}>{@html soundStore.on ? ICON_SOUND_ON : ICON_SOUND_OFF}{soundStore.on ? 'Sound on' : 'Sound off'}</button><button onclick={share}>{@html I.send}{links.copied ? 'Copied' : 'Share this view'}</button>{#if placeById(place.id) && ROMANS.includes(place.id)}<button onclick={swap}>{@html I.next}{people ? 'What NASA points out here' : 'What people found here'}</button>{/if}</p>
            <p class="small">Picture: {place.credit}, {place.when ?? 'December 2026'}. {people ? `Discoveries: Skydex contributors, CC BY 4.0, as of ${new Date(`${book?.asOf}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. How deep things are is modelled.` : ''} NASA does not endorse this game.</p>
          </div>
        </dialog>
      {/if}
    {/if}
    {#if links.manual}<CopyLink text={links.manual} onclose={() => links.clear()} />{/if}
    {#if !open}<div class="tl">{@render bit('Back out', I.back, leave)}</div>{/if}
  </div>
{/if}

<style>
  .deep { --dim: rgba(255, 255, 255, 0.68); --edge: 40px; --low: calc(40px + env(safe-area-inset-bottom)); --good: #6dffa0; position: fixed; inset: 0; z-index: 3000; background: #000; color: #fff; opacity: 0; pointer-events: none; transition: opacity var(--blend) ease-in-out; font: 400 16px/1.5 'Geist', ui-sans-serif, system-ui, sans-serif; overflow: hidden; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; -webkit-font-smoothing: antialiased; }
  .deep.up { opacity: 1; pointer-events: auto; }
  .deep:not(.up) { pointer-events: none !important; }
  h2, p { margin: 0; }
  h2 { font: 400 clamp(42px, 4.8vw, 72px)/0.98 'Instrument Serif', 'Iowan Old Style', Georgia, serif; letter-spacing: -0.02em; text-wrap: balance; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
  button:focus-visible { outline: 2px solid #fff; outline-offset: 3px; border-radius: 24px; }
  .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .gold { --m: #ffd977; } .silver { --m: #dfe6f2; } .bronze { --m: #e6a679; }

  /* ── A place ── */
  .behind, canvas, .hands, .over { position: absolute; inset: 0; width: 100%; height: 100%; }
  .behind { opacity: 0.6; transition: opacity 1.1s; }
  .behind.gone { opacity: 0; }
  canvas { opacity: 0; transition: opacity 0.6s; display: block; }
  canvas.on { opacity: 1; }
  .hands { touch-action: none; cursor: grab; }
  .hands:active { cursor: grabbing; }
  .hands.hot { cursor: pointer; }
  .hands.fly { cursor: none; }
  .over { pointer-events: none; isolation: isolate; }
  .shade { position: absolute; inset: auto 0 0; height: 48%; background: linear-gradient(0deg, rgba(0, 0, 0, 0.62), rgba(0, 0, 0, 0.22) 45%, transparent); pointer-events: none; }
  .title { position: absolute; left: 0; right: 0; bottom: 0; padding: 200px var(--edge) calc(var(--low) + 10px); background: linear-gradient(0deg, rgba(0, 0, 0, 0.7), transparent); pointer-events: none; }
  .title h2 { font-size: clamp(60px, 10.5vw, 168px); line-height: 0.9; }
  .title p { margin-top: 16px; color: var(--dim); }
  .title small { display: block; margin-top: 6px; font-size: 12px; color: var(--dim); }
  .title .big { font-size: 28px; font-weight: 500; font-variant-numeric: tabular-nums; color: #fff; }
  .title .go { pointer-events: auto; margin-top: 24px; }
  .load { display: block; margin-top: 28px; width: min(220px, 50vw); height: 2px; border-radius: 2px; background: linear-gradient(90deg, #fff calc(var(--k) * 100%), rgba(255, 255, 255, 0.22) 0); transition: opacity 0.6s; }
  .load.done { opacity: 0; }

  /* What can be pressed */
  .bit { position: relative; width: 48px; height: 48px; display: grid; place-items: center; opacity: 0.86; filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.6)); transition: opacity 0.2s, transform 0.2s; }
  .bit :global(svg) { width: 25px; height: 25px; }
  .go { height: 54px; padding: 0 26px 0 22px; display: inline-flex; align-items: center; gap: 10px; border-radius: 27px; background: #fff; color: #000; font-size: 17px; font-weight: 500; letter-spacing: -0.01em; transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1); }
  .go :global(svg) { width: 20px; height: 20px; }
  .round { width: 54px; height: 54px; border-radius: 50%; display: grid; place-items: center; background: rgba(255, 255, 255, 0.16); -webkit-backdrop-filter: blur(18px) saturate(1.5); backdrop-filter: blur(18px) saturate(1.5); transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), background 0.2s; }
  .round :global(svg) { width: 22px; height: 22px; }
  .go:active, .round:active, .bit:active { transform: scale(0.94); }
  @media (hover: hover) {
    .bit:hover { opacity: 1; } .go:hover { transform: scale(1.04); } .round:hover { background: rgba(255, 255, 255, 0.28); }
    [data-tip]:hover::after { content: attr(data-tip); position: absolute; top: 100%; left: 50%; transform: translateX(-50%); font-size: 12px; white-space: nowrap; pointer-events: none; }
    .tl [data-tip]:hover::after { left: 12px; transform: none; } .tr [data-tip]:hover::after { left: auto; right: 12px; transform: none; } .won [data-tip]:hover::after { top: auto; bottom: 100%; }
  }
  .tl, .tr { position: absolute; top: calc(18px + env(safe-area-inset-top)); display: flex; }
  .tl { left: calc(var(--edge) - 16px + env(safe-area-inset-left)); } .tr { right: calc(var(--edge) - 14px + env(safe-area-inset-right)); }

  /* Below 641px the extra destinations disappear. Above 1024px all
     nine fit below this row. In between, keep their 44px column clear. */
  @media (min-height: 641px) and (max-height: 1024px) {
    .tr { right: calc(68px + env(safe-area-inset-right)); }
  }

  /* One name, one line */
  .say { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); bottom: var(--low); max-width: min(560px, 46vw); pointer-events: none; }
  .say h2 small { margin-left: 16px; font: 500 16px/1 'Geist', sans-serif; letter-spacing: 0; color: var(--good); vertical-align: middle; }
  .say p { margin-top: 12px; font-size: 17px; line-height: 1.45; color: var(--dim); text-wrap: balance; }
  /* A star's own measurements, and where on them it is now */
  .line { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; font-size: 13px; color: var(--dim); }
  .line svg { overflow: visible; filter: drop-shadow(0 0 4px rgba(0, 0, 0, 0.6)); } .line polyline { fill: none; stroke: rgba(255, 255, 255, 0.72); stroke-width: 1.4; stroke-linejoin: round; } .line circle { fill: rgba(255, 255, 255, 0.72); } .line .bead { fill: #fff; filter: drop-shadow(0 0 5px #fff); }
  .who { display: inline-block; margin-top: 10px; padding: 4px 0; font-size: 14px; line-height: 1.45; color: rgba(255, 255, 255, 0.6); text-decoration: none; pointer-events: auto; transition: color 0.2s; } .who span { display: inline-block; text-wrap: pretty; }
  .who :global(svg) { width: 15px; height: 15px; margin-left: 3px; vertical-align: -3px; }
  .which { margin-right: 14px; font-size: 15px; font-variant-numeric: tabular-nums; color: var(--dim); }
  .title .lead { max-width: 26em; font-size: 18px; color: rgba(255, 255, 255, 0.84); }
  .tell.past { bottom: auto; top: calc(24px + env(safe-area-inset-top)); font-size: 14px; color: rgba(255, 255, 255, 0.72); }
  .tell.past b { display: block; margin-bottom: 4px; color: #fff; font: 400 34px/1.1 'Instrument Serif', Georgia, serif; letter-spacing: -0.015em; }
  .sheet a { color: #fff; text-underline-offset: 3px; }
  .ui > .act { position: absolute; right: calc(var(--edge) + env(safe-area-inset-right)); bottom: var(--low); }
  .act { display: flex; align-items: center; gap: 10px; }
  .dots { display: flex; margin-right: 8px; }
  .dots button { width: 22px; height: 54px; display: grid; place-items: center; }
  .dots i { width: 6px; height: 6px; border-radius: 50%; background: rgba(255, 255, 255, 0.36); transition: transform 0.3s, background 0.3s; }
  .dots .got i { background: #fff; } .dots .now i { transform: scale(1.7); background: #fff; }

  /* Things in the space */
  .name { position: absolute; left: 0; top: 0; width: 0; height: 0; pointer-events: auto; will-change: transform; }
  .name::before { content: ''; position: absolute; left: -22px; top: -22px; width: 44px; height: 44px; }
  .name i { position: absolute; left: -4px; top: -4px; width: 8px; height: 8px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 5px rgba(255, 255, 255, 0.2), 0 0 14px rgba(0, 0, 0, 0.5); transition: transform 0.3s; }
  .name.got i { transform: scale(0.6); opacity: 0.6; }
  /* The star and its focus ring stay at the projected point, even when
     that point drifts under the strip. Only the label takes the inset. */
  .name:is(:focus-visible, :hover) { z-index: 1; }
  .name span {
    --start: calc(12px + env(safe-area-inset-left));
    --end: calc(100vw - 64px - env(safe-area-inset-right));
    --gap: max(24px, var(--start) - var(--star-x));
    /* The lowest visible point has just 20px of space below it. */
    position: absolute; top: 0; transform: translateY(min(-50%, 20px - 100%)); left: var(--gap);
    width: max-content; max-width: calc(var(--end) - var(--star-x) - var(--gap));
    font-size: 15px; line-height: 1.25; text-align: left; text-wrap: balance; overflow-wrap: anywhere;
    text-shadow: 0 1px 3px #000, 0 0 10px rgba(0, 0, 0, 0.8); opacity: 0; pointer-events: none; transition: opacity 0.2s;
  }
  .name:global(.left) span {
    --gap: max(24px, var(--star-x) - var(--end));
    left: auto; right: var(--gap); max-width: calc(var(--star-x) - var(--gap) - var(--start)); text-align: right;
  }
  @media (hover: hover) { .name:hover i { transform: scale(1.4); opacity: 1; } .name:hover span { opacity: 1; } }
  .name:focus-visible { outline: none; }
  .name:focus-visible::before { outline: 2px solid #fff; outline-offset: -4px; border-radius: 50%; }
  .name:focus-visible span { opacity: 1; }
  .aloft .name { pointer-events: none; opacity: 0.8; }
  .dot { position: absolute; left: 0; top: 0; opacity: 0; transition: opacity 0.15s; }
  .dot.on { opacity: 1; }
  .dot i { position: absolute; left: -10px; top: -10px; width: 20px; height: 20px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px #fff; }
  .edge { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
  .edge i { position: absolute; left: min(38vw, 36dvh); top: -14px; width: 28px; height: 28px; filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.7)); }
  .cross { position: absolute; left: 0; top: 0; }
  .cross i { position: absolute; left: -3px; top: -3px; width: 6px; height: 6px; border-radius: 50%; background: #fff; box-shadow: 0 0 8px rgba(0, 0, 0, 0.6); }

  /* Flying */
  .clock { position: absolute; left: 0; right: 0; top: calc(20px + env(safe-area-inset-top)); display: grid; justify-items: center; pointer-events: none; font-variant-numeric: tabular-nums; text-shadow: 0 0 22px rgba(0, 0, 0, 0.55); }
  .clock b { font-size: 46px; font-weight: 600; line-height: 1; letter-spacing: -0.045em; }
  .clock span { font-size: 24px; font-weight: 500; line-height: 46px; color: var(--m, #fff); }
  em { font-style: normal; font-weight: 500; color: #ffb35c; font-variant-numeric: tabular-nums; }
  em.good { color: var(--good); }
  .clock em { margin-top: 6px; font-size: 19px; animation: gone 1.6s ease-in forwards; }
  @keyframes gone { 0%, 65% { opacity: 1; } 100% { opacity: 0; } }
  .track { position: absolute; right: calc(var(--edge) + env(safe-area-inset-right)); top: calc(26px + env(safe-area-inset-top)); width: 150px; height: 104px; overflow: visible; pointer-events: none; filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.5)); }
  .track polygon { fill: none; stroke: rgba(255, 255, 255, 0.36); stroke-width: 0.022; stroke-linejoin: round; }
  .track .done { stroke: #fff; } .track circle { fill: #fff; }
  .tell { position: absolute; left: 0; right: 0; bottom: calc(var(--low) + 4px); text-align: center; pointer-events: none; text-shadow: 0 0 14px rgba(0, 0, 0, 0.7); }
  .boost { position: absolute; right: calc(22px + env(safe-area-inset-right)); bottom: calc(30px + env(safe-area-inset-bottom)); width: 104px; height: 104px; border-radius: 50%; background: radial-gradient(rgba(255, 255, 255, 0.34), rgba(255, 255, 255, 0.10) 62%, rgba(255, 255, 255, 0.04)); touch-action: none; transition: transform 0.15s, background 0.15s; }
  .boost.on { transform: scale(1.12); background: radial-gradient(#fff, rgba(190, 205, 255, 0.55) 55%, rgba(150, 130, 255, 0.10)); }

  /* What it came to */
  .won { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); right: calc(var(--edge) + env(safe-area-inset-right)); bottom: var(--low); display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; pointer-events: none; }
  .won button { pointer-events: auto; }
  .won p { display: flex; flex-wrap: wrap; align-items: baseline; gap: 16px 20px; }
  .won b { font-size: clamp(84px, 11vw, 168px); font-weight: 600; line-height: 0.78; letter-spacing: -0.06em; font-variant-numeric: tabular-nums; color: var(--m); text-shadow: 0 0 60px rgba(0, 0, 0, 0.35); }
  .won em { font-size: 20px; }

  .sheet::backdrop { background: transparent; }
  .sheet[open] { display: grid; }
  /* Only the reading area scrolls. Close stays within reach on a short phone. */
  .sheet { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
    margin: 0; border: 0; color: inherit; font: inherit; place-items: center; grid-template-rows: minmax(0, 1fr);
    padding: calc(72px + env(safe-area-inset-top)) env(safe-area-inset-right) 0 env(safe-area-inset-left);
    overflow: hidden; background: rgba(0, 0, 0, 0.66); -webkit-backdrop-filter: blur(34px) saturate(1.3); backdrop-filter: blur(34px) saturate(1.3); }
  .sheet > div { max-width: 576px; max-height: 100%; padding: 6px 28px calc(72px + env(safe-area-inset-bottom)); overflow-y: auto; overscroll-behavior: contain; }
  .sheet p { margin-top: 18px; color: rgba(255, 255, 255, 0.78); text-wrap: pretty; }
  .sheet .small { font-size: 13px; color: rgba(255, 255, 255, 0.52); }
  .set { display: flex; flex-wrap: wrap; gap: 8px 28px; }
  .set button { min-height: 44px; display: inline-flex; align-items: center; gap: 10px; color: #fff; } .set :global(svg) { width: 20px; height: 20px; }
  .sheet > :global(.bit) { position: absolute; right: calc(var(--edge) - 14px + env(safe-area-inset-right)); top: calc(18px + env(safe-area-inset-top)); }
  .flash { position: absolute; inset: 0; background: #fff; opacity: 0.85; pointer-events: none; }
  .kept { position: absolute; left: 0; right: 0; top: 46%; text-align: center; font-size: 22px; pointer-events: none; text-shadow: 0 0 20px #000; }

  /* Nobody moves: nothing but the picture */
  .ui, .tl, .tr, .shade, .over { transition: opacity 0.5s; }
  .quiet .ui, .quiet .tl, .quiet .tr, .quiet .shade, .quiet .over { opacity: 0; transition-duration: 1.6s; }
  .quiet .hands { cursor: none; }
  .quiet :is(.tl, .tr, .ui, .who, .name) { pointer-events: none; }
  .quiet .over:has(:focus-visible) { opacity: 1; }
  :is(.tl, .tr, .ui, .over):has(:focus-visible) { transition-duration: 0s; }
  .quiet :is(.tl, .tr, .ui):has(:focus-visible) { opacity: 1; pointer-events: auto; }
  .pilot { min-height: 44px; padding: 0 8px; font-size: 14px; font-weight: 500; text-shadow: 0 1px 6px #000; }
  .pilot span { margin-left: 0.28em; font-variant-numeric: tabular-nums; opacity: 0.8; }
  .pilot[aria-pressed="true"]::before { content: ''; display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin: 0 7px 2px 0; background: var(--good); }

  /* ── A phone ── */
  @media (max-width: 760px) {
    .deep { --edge: 22px; --low: calc(24px + env(safe-area-inset-bottom)); }
    .which { margin-right: auto; margin-left: 8px; } .who { font-size: 13px; margin-top: 6px; } .line { margin-bottom: 8px; } .title .lead { font-size: 17px; }
    .say { right: 22px; max-width: none; bottom: calc(var(--low) + 76px); }
    .say h2 { font-size: 44px; } .say p { margin-top: 8px; font-size: 16px; }
    .ui > .act { left: 14px; right: 22px; } .dots { margin-right: auto; }
    .title h2 { font-size: min(66px, 16vw); }
    .tell.past { top: calc(76px + env(safe-area-inset-top)); padding-inline: 16px; overflow-wrap: anywhere; }
    .tell.past b { font-size: 28px; }
    .clock b { font-size: min(42px, 10vw); }
    .track { top: calc(22px + env(safe-area-inset-top)); width: 78px; height: 58px; }
    .won { display: block; } .won b { font-size: 92px; } .won .act { margin-top: 30px; } .won .go { margin-left: auto; } .won .bit { margin-left: -8px; }
  }
  @media (max-width: 760px) and (max-height: 740px) { .theirs h2 { font-size: 37px; } .theirs p { margin-top: 6px; font-size: 15px; line-height: 1.4; } .theirs .line { margin-bottom: 6px; } .theirs .line svg { height: 28px; } .theirs .who { margin-top: 3px; } }
  @media (max-width: 359px) {
    .ui .go { padding-inline: 16px 20px; }
  }
  /* A bright ring can reach the words. Let the shade follow the caption. */
  @media (max-width: 760px) and (max-height: 810px) and (orientation: portrait), (max-height: 480px) and (orientation: landscape) {
    .say { isolation: isolate; }
    .say::before { content: ''; position: absolute; z-index: -1; left: calc(-1 * (var(--edge) + env(safe-area-inset-left))); }
  }
  @media (max-width: 760px) and (max-height: 810px) and (orientation: portrait) {
    .title { padding-right: calc(58px + env(safe-area-inset-right)); }
    .say { right: calc(58px + env(safe-area-inset-right)); }
    .say::before {
      top: -56px; bottom: -38px; width: 100vw;
      background: linear-gradient(transparent, rgba(0, 0, 0, 0.62) 56px, rgba(0, 0, 0, 0.4) 65%, transparent);
    }
    .say h2 { font-size: clamp(30px, 9.5vw, 37px); }
    .line svg { width: min(55%, 176px); height: auto; }
  }
  /* Keep the discovery and its light curve beside the star. The controls
     have their own corner, clear of the strip and the report link. */
  @media (orientation: landscape) and (max-height: 480px) {
    .deep { --edge: 20px; --low: calc(12px + env(safe-area-inset-bottom)); }
    .tl, .tr { top: calc(6px + env(safe-area-inset-top)); }
    .say { bottom: var(--low); right: auto; width: calc(38vw - env(safe-area-inset-left)); max-width: 420px; }
    .say::before {
      right: -44px; bottom: calc(-1 * var(--low)); height: 100vh;
      background: linear-gradient(90deg, rgba(0, 0, 0, 0.62), rgba(0, 0, 0, 0.5) 70%, transparent);
    }
    .say h2 { font-size: clamp(27px, 5vw, 36px); }
    .say p { margin-top: 6px; font-size: 14px; line-height: 1.35; text-wrap: pretty; }
    .theirs .who { font-size: 12px; margin-top: 2px; }
    .theirs .line { gap: 8px; margin-bottom: 6px; font-size: 12px; }
    .theirs .line svg { width: min(56%, 176px); height: auto; }
    .ui > .act { left: auto; right: calc(62px + env(safe-area-inset-right)); display: grid; grid-template-columns: auto auto; gap: 2px 10px; }
    .which, .dots { grid-column: 1 / -1; justify-self: center; margin: 0; }
    .dots button { height: 44px; }
    .ui .go, .ui .round { height: 46px; }
    .ui .round { width: 46px; }
    .ui .go { padding-inline: 16px 20px; }
    .title h2 { font-size: clamp(36px, 7.5vw, 60px); }
    .title { padding-right: calc(64px + env(safe-area-inset-right)); }
    .clock b { font-size: 38px; } .track { width: 90px; height: 60px; } .won b { font-size: 84px; }
  }
  /* The time and both bonuses can be wider than a phone. */
  @media (max-width: 500px) {
    .won b { flex-basis: 100%; font-size: min(92px, 23vw); }
  }
  @media (max-width: 374px) {
    /* Center the target between Autopilot and the map. Once the lap
       starts, Autopilot leaves and the running clock stays centered. */
    .clock span { margin-left: 36px; font-size: 20px; }
    .track { width: 20vw; }
    .tell:not(.past):has(~ .boost) { right: calc(104px + env(safe-area-inset-right)); }
  }
  @media (prefers-reduced-motion: reduce) { .deep, canvas, .behind, .go, .round, .bit { transition: none; } }
</style>
