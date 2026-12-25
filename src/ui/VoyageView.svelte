<!--
  Roman's pictures as places: the whole screen. Choose one of NASA's first
  seven. It opens as released, then it opens up, and from there the camera
  circles whatever is chosen inside it (src/voyage/engine.ts): drag to go
  round, scroll to go closer or further, choose anything inside the ring to go
  there, or fly Starship by hand: over the picture's clouds, through rings of
  light, against a clock (src/voyage/lap.ts). The globe rests while this is up (app.ts), as
  it does under Starship. The engine and its pictures load only when wanted.
-->
<script lang="ts">
  import { fade } from 'svelte/transition';
  import { uiStore } from '../stores/ui.svelte';
  import { soundStore } from '../stores/sound.svelte';
  import { voyageStore } from '../stores/voyage.svelte';
  import { PLACES, placeById, type Find } from '../voyage/places';
  import type { Voyage, Thing, Stage, View, Readout } from '../voyage/engine';
  import { MISSED, Rival, clock, mark, silver, timeOf, unpack, type Medal, type News } from '../voyage/lap';
  import { ICON_SOUND_ON, ICON_SOUND_OFF, ICON_NEBULA, ICON_HELP, ICON_STARSHIP } from './shared/icons';
  import { isLite } from '../lite';

  const svg = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    back: svg('<path d="M10 3L5 8l5 5"/>'), next: svg('<path d="M3 8h10M9 4l4 4-4 4"/>'), close: svg('<path d="M4 4l8 8M12 4l-8 8"/>'),
    ring: svg('<circle cx="8" cy="8" r="4.2"/><path d="M2.2 6.6A6 6 0 0 1 6.6 2.2M13.8 9.400a6 6 0 0 1-4.400 4.400"/>'), home: svg('<path d="M2.500 7.600L8 3l5.500 4.600M4.200 6.500V13h7.600V6.500"/>'),
    grid: svg('<path d="M2.500 3.500h11v9h-11zM6.200 3.500v9M9.800 3.500v9M2.500 8h11"/>'), bare: svg('<path d="M2 8s2.200-4 6-4 6 4 6 4-2.200 4-6 4-6-4-6-4z"/><path d="M3 13L13 3"/>'), camera: svg('<path d="M2.200 5h2.500l1.100-1.700h4.400L11.300 5h2.500v7.700H2.200z"/><circle cx="8" cy="8.600" r="2.300"/>'),
  };

  const media = (q: string) => typeof matchMedia !== 'undefined' && matchMedia(q).matches;
  const still = media('(prefers-reduced-motion: reduce)'), touch = media('(pointer: coarse)');
  const base = `${import.meta.env.BASE_URL}voyage/`;

  const mode = $derived(uiStore.voyage);
  const place = $derived(mode && mode !== 'pick' ? placeById(mode) ?? null : null);

  let root: HTMLDivElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let engine: Voyage | null = null;
  /** Room for words round the ring; otherwise they go on a card below it. */
  let wide = $state(true);
  let stage = $state<Stage>('loading');
  let progress = $state(0);
  let failed = $state(false);
  let again = $state(0), lostAt = -Infinity, lostTimes = 0;
  /** What the ring has arrived at. */
  let chosen = $state.raw<Thing | null>(null);
  /** Near enough to it for words. */
  let close = $state(true);
  let counts = $state({ stars: 0, galaxies: 0 });
  /** Reached on this visit; the store keeps what has ever been. */
  let here = $state<string[]>([]);
  let pay = $state(0);
  let panel = $state<'places' | 'about' | 'help' | null>(null);
  let bare = $state(false);
  let ring = $state(true);
  let frame = $state(false);
  let copied = $state(false);
  /** Said once, to someone who has never been inside one: until they have tried it, or have had time to read it. */
  let hint = $state(false);
  const HINTED = 'orbital_sky_hinted';
  let hinted = (() => { try { return !!localStorage.getItem(HINTED); } catch { return true; } })();
  $effect(() => {
    if (hinted || stage !== 'explore' || !chosen) return; hint = true; const t = setTimeout(tried, 16000); return () => clearTimeout(t);
  });
  function tried() { if (hinted) return; hinted = true; hint = false; try { localStorage.setItem(HINTED, '1'); } catch { /* private window */ } }
  /** Come upon while flying. */
  let news = $state.raw<{ find: Find; pay: number } | null>(null);
  let boosting = $state(false);
  // ── A lap ──
  /** Somebody's flight, out of the link that was opened: theirs is the one to beat for as long as this picture is up. */
  let sent = $state<string | null>(null);
  /** Loaded, and waiting for whoever was sent it to say go. */
  let held = $state(false);
  let lapping = $state(false), behind = $state(0), rings = $state(0);
  let split = $state.raw<{ id: number; text: string; good: boolean } | null>(null);
  let against = $state.raw<{ name: string; time: number } | null>(null);
  /** The lap that has just ended. */
  let won = $state.raw<{ t: number; medal: Medal; pay: number; best: boolean; say: string; next: string; code: string } | null>(null);
  /** Straight to the start of the next picture's lap, once it is there. */
  let onto = false;
  const MEDAL: Record<Medal, string> = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };
  let stick = $state<{ x: number; y: number; dx: number; dy: number } | null>(null);

  const open = $derived(stage === 'explore' || stage === 'fly');
  const following = $derived(place ? PLACES[(PLACES.indexOf(place) + 1) % PLACES.length] : null);
  const nextFind = $derived(place?.finds.find((f) => !here.includes(f.id)) ?? null);
  /** All of it seen, and never flown: that is what comes next. */
  const toFly = $derived(!nextFind && !!place?.lap && !best);
  const ever = $derived(place ? voyageStore.found[place.id] ?? [] : []);
  const best = $derived(place ? voyageStore.best[place.id] ?? null : null);
  /** What the next lap is for. */
  const aimFor = $derived.by(() => { const g = place?.lap?.gold; if (!g) return ''; const s = silver(g); return !best || best.t > s ? `Silver under ${mark(s)} · gold under ${mark(g)}` : best.t > g ? `Gold under ${mark(g)}` : `Your best: ${clock(best.t)}`; });
  /** The way round, on the little picture. */
  const track = $derived((place?.lap?.way ?? []).map(([x, y]) => `${x},${y}`).join(' '));

  const tone = ([r, g, b]: [number, number, number]) => {
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b), s = d / (max || 1); if (s < 0.1) return 'White';
    const h = ((max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60) % 360, name = h < 18 || h >= 335 ? 'red' : h < 42 ? 'orange' : h < 72 ? 'yellow' : h < 165 ? 'green' : h < 262 ? 'blue' : 'violet';
    return s < 0.34 ? (name === 'blue' ? 'Blue-white' : `Pale ${name}`) : name[0].toUpperCase() + name.slice(1);
  };
  const th = (n: number) => `${n.toLocaleString('en-US')}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
  /** What to say about it. */
  const about = $derived.by(() => {
    const c = chosen, p = place; if (!c || !p) return null;
    if (c.kind === 'find') { const i = p.finds.findIndex((f) => f.id === c.id), f = p.finds[i]; if (!f) return null; return { title: f.title, sub: `${i + 1} of ${p.finds.length}`, text: f.text, img: `${base}${p.id}/${f.id}.webp`, key: 'From Earth', value: f.far ?? p.far.replace(/ away$/, ''), swatch: '' }; }
    if (c.kind === 'star') return { title: `Star ${(c.n + 1).toLocaleString('en-US')}`, sub: c.n ? `${th(c.n + 1)} brightest of ${counts.stars.toLocaleString('en-US')} here` : 'The brightest one here', text: 'Its place in the sky and its colour are Roman’s. How deep it sits is modelled.', img: '', key: 'Colour in the picture', value: tone(c.color), swatch: `rgb(${c.color.map((x) => Math.round(x * 255)).join(',')})` };
    if (c.kind === 'galaxy') { const lean = Math.round((c.disc ?? 0) * 57.3); return { title: `Galaxy ${c.n + 1}`, sub: c.n ? `${th(c.n + 1)} largest of ${counts.galaxies.toLocaleString('en-US')} here` : 'The largest one here', text: 'Cut out of Roman’s picture, light and all. How far away it is drawn is modelled, from its size and colour.', img: '', key: 'Shape', value: c.disc ? (lean < 25 ? 'A disc, nearly face on' : lean > 65 ? 'A disc, nearly edge on' : `A disc, leaning ${lean}°`) : 'Smooth and round', swatch: '' }; }
    return null;
  });

  // ── Coming and going ──
  /** Another picture: nothing of the last one may still be on screen when it changes. */
  function to(id: string | null) { stage = 'loading'; progress = 0; chosen = null; here = []; pay = 0; news = null; panel = null; stick = null; won = null; sent = null; onto = false; uiStore.voyage = id; }
  function show(id: string) { if (id === mode) { panel = null; return; } history.pushState({ ...history.state, voyage: true }, '', id === 'pick' ? '/sky' : `/sky/${id}`); to(id); }
  function leave() { uiStore.closeVoyage(); }
  function onPop() {
    const m = location.pathname.match(/^\/sky(?:\/([a-z0-9]+))?\/?$/); if (!m) { if (uiStore.voyage) { uiStore.voyage = null; uiStore.releaseTracker(); } return; }
    const id = m[1] && placeById(m[1]) ? m[1] : 'pick'; if (id !== mode) to(id);
  }
  /** The address is the view: send it to someone and they are there. (`r`, not `d`: the array designer takes `d` for its own.) */
  function viewFrom(search: string): View | null {
    const q = new URLSearchParams(search), at = (q.get('at') ?? '').split(',').map(Number), n = (k: string, or: number, lo: number, hi: number) => { const v = Number(q.get(k)); return q.has(k) && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or; };
    if (!q.has('at') || at.length !== 3 || !at.every((x) => Number.isFinite(x) && Math.abs(x) < 6)) return null;
    return { at: [at[0], at[1], at[2]], d: n('r', 1, 0.02, 8), az: n('az', 0, -7, 7), el: n('el', 0, -1.45, 1.45), on: q.get('on') };
  }
  let saved = '', savedAt = 0;
  const address = (v: Voyage) => { const a = v.view; return `/sky/${place!.id}?at=${a.at.join(',')}&r=${a.d}&az=${a.az}&el=${a.el}${a.on ? `&on=${a.on}` : ''}`; };
  function remember(v: Voyage, now: number) { if (now - savedAt < 1200 || v.stage !== 'explore' || v.readout.travelling || v.waiting > 3) return; const s = address(v); if (s !== saved) { saved = s; savedAt = now; history.replaceState(history.state, '', s); } }
  async function share() {
    if (!engine || !place) return; const url = location.origin + (engine.stage === 'explore' ? address(engine) : `/sky/${place.id}`);
    try { if (touch && navigator.share) await navigator.share({ title: `${place.name}, from the inside`, url }); else { await navigator.clipboard.writeText(url); copied = true; setTimeout(() => (copied = false), 2200); } } catch { /* they changed their mind */ }
  }

  // ── A lap ──
  /** Who to race: whoever sent a link; a guide the first time round; after that the next medal, or your own best while that is closer. */
  function rival(v: Voyage): Rival | null {
    const L = place?.lap, w = v.way; if (!L || !w) return null; if (sent) { const r = unpack(sent, 'Theirs', w, L.v); if (r) return r; }
    const pace = (name: string, t: number) => { const r = unpack(L.pace, name, w, L.v); return r && new Rival(name, t, r.first, r.at, w); }, own = best && unpack(best.code, 'Your best', w, L.v), s = silver(L.gold);
    if (!best || !own) return pace('Guide', Math.round(L.gold * 15) / 10); return best.t > s * 1.15 ? own : best.t > s ? pace('Silver', s) : best.t > L.gold ? pace('Gold', L.gold) : own;
  }
  function line(v: Voyage) { won = null; lapping = false; split = null; news = null; const r = rival(v); v.rival = r; against = r && { name: r.name, time: r.time }; }
  let splits = 0;
  function lapped(v: Voyage, n: News) {
    if (n.what === 'off') { lapping = false; split = null; return; } if (n.what === 'start') { lapping = true; behind = 0; rings = n.of; split = null; soundStore.ring(0); buzz(12); return; }
    behind = n.n; const missed = n.what === 'missed', g = n.gap; split = missed ? { id: ++splits, text: `Missed one: +${MISSED} s`, good: false } : g == null ? null : { id: ++splits, text: `${g > 0 ? '+' : '−'}${Math.abs(g).toFixed(1)}`, good: g <= 0 };
    if (n.what !== 'done') { soundStore.ring(n.n, missed); buzz(missed ? 60 : 12); return; }
    const p = place!, L = p.lap!, code = v.lap!.code(L.v), r = voyageStore.lap(p.id, n.t, code), d = (a: number) => `${Math.abs(a).toFixed(1)} s`, first = r.was == null, better = first || n.t < r.was!;
    const say = sent && against ? (n.t < against.time ? `You beat them by ${d(against.time - n.t)}. Send it back.` : `They were ${d(n.t - against.time)} faster.`) : first ? 'Your first lap here.' : better ? `Your best yet, by ${d(r.was! - n.t)}.` : `${d(n.t - r.was!)} off your best.`;
    // One thing to do better, if there is one that stands out; or else what the next lap is for.
    const lost = v.lap!.missed, next = lost ? `${lost === 1 ? 'One ring' : `${lost} rings`} missed, ${MISSED} s each. Let go of Boost before a turn.` : n.t > silver(L.gold) && v.lap!.hard < 0.3 * n.t ? 'Hold Boost whenever the next ring is straight ahead.' : best && best.t <= L.gold ? 'Gold is yours. Now race your own best.' : aimFor;
    won = { t: n.t, medal: r.medal, pay: r.pay, best: better, say, next, code }; lapping = false; news = null; soundStore.lap(better || !!r.pay); buzz(40);
  }
  const buzz = (ms: number) => { try { if (touch) navigator.vibrate?.(ms); } catch { /* not on this one */ } };
  function restart() { const v = engine; if (!v) return; panel = null; held = false; aim = { x: 0, y: 0 }; aimed_for = 0; line(v); v.race(); }
  async function dare() {
    if (!won || !place) return; const url = `${location.origin}/sky/${place.id}?lap=${won.code}`, text = `I flew through the ${place.name.replace(/^The /, '')} in ${clock(won.t)}. My Starship is waiting for you there.`;
    try { if (touch && navigator.share) await navigator.share({ title: `Race me through the ${place.name.replace(/^The /, '')}`, text, url }); else { await navigator.clipboard.writeText(`${text} ${url}`); copied = true; setTimeout(() => (copied = false), 2200); } } catch { /* they changed their mind */ }
  }

  // ── A picture to keep ──
  let flash = $state(false), kept = $state(''), /** Something of the browser's own is in front: the flight waits. */ away = false;
  async function snap() {
    if (!engine || !place || !open || flash) return; const tall = innerHeight > innerWidth, w = tall ? 1080 : 1920, h = tall ? 1350 : 1080, p = place, c = engine.photo(w, h), g = c.getContext('2d')!, m = w * (tall ? 0.045 : 0.03); flash = true; setTimeout(() => (flash = false), 260); soundStore.shutter();
    const dark = g.createLinearGradient(0, h, 0, h - m * 5.4); dark.addColorStop(0, 'rgba(0, 0, 0, 0.72)'); dark.addColorStop(1, 'rgba(0, 0, 0, 0)'); g.fillStyle = dark; g.fillRect(0, h - m * 5.4, w, m * 5.4);
    g.textBaseline = 'alphabetic'; g.fillStyle = '#f2f1ec'; g.font = `400 ${m * 1.5}px 'Instrument Serif', Georgia, serif`; g.fillText(p.name, m, h - m * 1.75); g.font = `400 ${m * 0.42}px 'Overpass Mono', ui-monospace, monospace`; g.fillStyle = 'rgba(242, 241, 236, 0.82)';
    g.fillText('Flown on Orbital Works · orbital-works.vercel.app/sky', m, h - m); const credit = `Made from a picture by ${p.credit}`; if (tall) g.fillText(credit, m, h - m * 0.45); else { g.textAlign = 'right'; g.fillText(credit, w - m, h - m); }
    const blob = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/jpeg', 0.92)); if (!blob) return; const file = new File([blob], `${p.id}-orbital-works.jpg`, { type: 'image/jpeg' });
    try { if (touch && navigator.canShare?.({ files: [file] })) { away = true; await navigator.share({ files: [file], title: p.name }); } else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); kept = 'Picture saved'; setTimeout(() => (kept = ''), 2400); } } catch { /* they changed their mind */ } finally { away = false; }
  }

  // ── The place ──
  $effect(() => {
    const p = place, c = canvas; void again; if (!p || !c) return;
    let dead = false, raf = 0, last = 0, v: Voyage | null = null;
    stage = 'loading'; progress = 0; failed = false; chosen = null; here = []; pay = 0; news = null; stick = null; won = null; lapping = false; split = null; keys.clear(); fingers.clear(); saved = ''; const code = new URLSearchParams(location.search).get('lap'); sent = code && p.lap && timeOf(code) ? code : null; held = false;
    const fit = () => { wide = innerWidth >= 960 && innerHeight >= 560; v?.size(innerWidth, innerHeight, devicePixelRatio); };
    // A phone takes the graphics away from a page that was left for a while: start again at the same view (the address has it), and only say so if it keeps happening.
    const lost = (e: Event) => {
      e.preventDefault(); if (dead) return; const now = performance.now(); if (now - lostAt > 30_000) lostTimes = 0; lostAt = now;
      if (++lostTimes > 2) { failed = true; return; } const go = () => { if (!dead) again += 1; };
      if (document.hidden) document.addEventListener('visibilitychange', go, { once: true }); else setTimeout(go, 250);
    };
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop); const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60; last = now; if (document.hidden || !v || away || (panel && stage === 'fly')) return;
      hands(v, dt); v.frame(dt); paint(v.readout, v.stage); remember(v, now); soundStore.voyage(v.thrust);
    };
    c.addEventListener('webglcontextlost', lost); addEventListener('resize', fit); fit();
    (async () => {
      const { Voyage: V } = await import('../voyage/engine'); if (dead) return;
      v = new V(c, isLite, still); engine = v; if (import.meta.env.DEV) (window as unknown as { voy: Voyage }).voy = v; v.show.ring = ring; v.show.frame = frame; fit();
      v.onStage = (s) => { stage = s; if (s !== 'fly') { won = null; lapping = false; split = null; } }; v.onLap = (n) => lapped(v!, n); v.onArrive = (t) => { chosen = t; if (!t) pay = 0; }; v.onFind = (id) => reached(p.id, id);
      await v.enter(p, sent ? null : viewFrom(location.search), (k) => (progress = k), !!sent || onto); if (dead) return; held = !!sent; counts = v.counts; voyageStore.enter(p.id); raf = requestAnimationFrame(loop); if (onto) { onto = false; if (v.way) restart(); else v.goOn(); }
    })().catch((e) => { console.warn('voyage', e); if (!dead) failed = true; });
    return () => { dead = true; cancelAnimationFrame(raf); removeEventListener('resize', fit); c.removeEventListener('webglcontextlost', lost); soundStore.voyage(null); v?.dispose(); engine = null; };
  });
  let reading: ReturnType<typeof setTimeout> | undefined;
  function reached(pid: string, id: string) {
    const find = placeById(pid)!.finds.find((x) => x.id === id)!; here = [...here, id]; pay = voyageStore.find(pid, id); soundStore.chime();
    if (engine?.stage === 'fly' && !won) { news = { find, pay }; clearTimeout(reading); reading = setTimeout(() => (news = null), placeById(pid)!.lap ? 4500 : 11000); }
  }
  function go(id: string) { const t = engine?.byId(id); if (t) { panel = null; engine!.travel(t); } }
  /** The next picture; from the end of a lap or to begin one, straight to its first ring. */
  function forth(lap: boolean) { if (!following) return; const id = following.id; show(id); onto = lap; }
  function onward() { if (won?.medal === 'gold' && !sent) { forth(true); return; } if (won || held) { restart(); return; } if (stage === 'fly') engine?.stop(); if (nextFind) go(nextFind.id); else if (toFly) fly(); else if (following) show(following.id); }
  function home() { panel = null; engine?.home(); }
  function fly() { const v = engine; if (!v) return; panel = null; news = null; aim = { x: 0, y: 0 }; aimed_for = 0; if (stage === 'fly') v.stop(); else { line(v); v.fly(); } }
  function toggle(k: 'ring' | 'frame') { if (k === 'ring') ring = !ring; else frame = !frame; if (engine) { engine.show.ring = ring; engine.show.frame = frame; } }

  // ── What is drawn over it, every frame: moved by hand, since it moves with the camera ──
  let round: HTMLDivElement | undefined = $state();
  let names = $state<HTMLButtonElement[]>([]);
  let bar: HTMLElement | undefined = $state(), barText: HTMLElement | undefined = $state(), pin: HTMLElement | undefined = $state(), dot: HTMLElement | undefined = $state(), edge: HTMLElement | undefined = $state(), time: HTMLElement | undefined = $state(), other: HTMLElement | undefined = $state();
  let hot = $state(false), aimed = $state(false), hue = $state('#e0a368');
  const put = (e: HTMLElement | undefined, x: number, y: number) => { if (e) e.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; };
  const AU = 63241;
  function length(ly: number): string {
    if (ly < 0.02) { const au = ly * AU; return `${au >= 10 ? Math.round(au) : +au.toPrecision(1)} × Earth to Sun`; }
    if (ly >= 1e6) return `${+(ly / 1e6).toPrecision(2)} million light-years`; return `${ly >= 1 ? Math.round(ly).toLocaleString('en-US') : +ly.toPrecision(1)} light-years`;
  }
  /** Where words and buttons are: a name in the space that would run under one of them steps back. */
  let taken: DOMRect[] = [], look = 0;
  /** Whether a line of words from one x to another would be clear of the buttons and cards, and of the ring's line. */
  function free(a: number, b: number, y: number, r: Readout['ring'] | null): boolean {
    if (taken.some((t) => b > t.left && a < t.right && y + 10 > t.top && y - 10 < t.bottom)) return false; if (!r || r.alpha < 0.05) return true;
    const dy = Math.abs(y - r.y), near = Math.hypot(Math.max(a - r.x, r.x - b, 0), Math.max(dy - 9, 0)), far = Math.hypot(Math.max(Math.abs(a - r.x), Math.abs(b - r.x)), dy + 9); return near > r.r + 5 || far < r.r - 5;
  }
  function paint(o: Readout, now: Stage) {
    if (--look < 0) { look = 12; taken = root ? [...root.querySelectorAll('.co, .map, .top .icon, .where, .scale, .main > *, .icon, .card, .news')].map((e) => e.getBoundingClientRect()) : []; }
    if (round) { round.style.transform = `translate(${o.ring.x.toFixed(1)}px, ${o.ring.y.toFixed(1)}px)`; round.style.setProperty('--r', `${o.ring.r.toFixed(1)}px`); }
    if (hue !== o.hue) hue = o.hue; const c = o.d < 2.1; if (c !== close) close = c;
    for (let i = 0; i < o.labels.length; i++) {
      const l = o.labels[i], e = names[i]; if (!e) continue; const mine = now === 'explore' && chosen?.id === l.id && !o.travelling, words = e.lastElementChild as HTMLElement, wide = words.clientWidth, on = l.on && !mine && !(now === 'fly' && place?.lap && (won || l.near > 0.75)) && free(l.x - 6, l.x + 6, l.y, null); e.style.visibility = on ? 'visible' : 'hidden';
      // Its words go on the side where nothing is in the way, the ring's own line included; with neither side free only the dot stays.
      if (on) { put(e, l.x, l.y); e.style.opacity = String(Math.max(0.45, Math.min(1, 1.5 - l.near * 0.22))); const right = l.x + wide < innerWidth - 8 && free(l.x + 8, l.x + wide, l.y, o.ring), left = l.x - wide > 8 && free(l.x - wide, l.x - 8, l.y, o.ring), was = e.classList.contains('left'); if (was ? !left && right : !right && left) e.classList.toggle('left'); words.style.opacity = right || left ? '1' : '0'; }
    }
    if (bar && o.span > 0) { const unit = o.span < 0.02 ? 1 / AU : 1, want = (o.span * 0.8) / unit, p = 10 ** Math.floor(Math.log10(want)), n = want / p, nice = (n >= 5 ? 5 : n >= 2 ? 2 : 1) * p; bar.style.width = `${((nice * unit) / o.span * 200).toFixed(1)}px`; const s = length(nice * unit); if (barText && barText.textContent !== s) barText.textContent = s; }
    if (pin) { pin.style.left = `${(Math.min(1, Math.max(0, o.u)) * 100).toFixed(1)}%`; pin.style.top = `${(Math.min(1, Math.max(0, o.v)) * 100).toFixed(1)}%`; }
    if (!!o.hover !== hot) hot = !!o.hover; if (o.hover) put(dot, o.hover.x, o.hover.y);
    const t = o.target, off = !!t && !t.on; if (off !== aimed) aimed = off; if (t && edge) edge.style.transform = `rotate(${(-t.turn).toFixed(3)}rad)`;
    if (o.lap && time && !won) { const s = clock(o.lap.t); if (time.textContent !== s) time.textContent = s; } if (other) { const r = o.rival, on = !!r?.on && !won && free(r.x - 30, r.x + 30, r.y - 26, null); other.style.opacity = on ? '1' : '0'; if (r) put(other, r.x, r.y); }
  }

  // ── Hands ──
  const keys = new Set<string>(), fingers = new Map<number, { x: number; y: number }>();
  let from = { x: 0, y: 0, t: 0, far: 0, button: 0 }, lastMove = 0, lead: number | null = null, aim = { x: 0, y: 0 }, was = false, /** The mouse takes hold gently: it is usually still on the button that was pressed. */ aimed_for = 0;
  const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  const MOVES: Record<string, [number, number, number]> = { KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyE: [0, 1, 0], KeyQ: [0, -1, 0] };
  /** A game controller, where there is one: the left stick, A or the trigger to boost, Start to begin again, B to look around. */
  let pressed = 0;
  function pad(): { x: number; y: number; boost: boolean } | null {
    const g = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected && p.axes.length > 1); if (!g) return null; const d = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86), on = (i: number) => !!g.buttons[i]?.pressed, now = (on(9) ? 1 : 0) | (on(1) ? 2 : 0) | (on(0) ? 4 : 0), fresh = now & ~pressed; pressed = now;
    if (fresh & 1 || (won && fresh & 4)) restart(); else if (fresh & 2) fly(); return { x: d(g.axes[0]), y: -d(g.axes[1]), boost: !won && (on(0) || (g.buttons[7]?.value ?? 0) > 0.3) };
  }
  /** Keys held down, and the ship's stick, once a frame. */
  function hands(v: Voyage, dt: number) {
    let x = 0, y = 0; for (const k of keys) { const a = ARROWS[k]; if (a) { x += a[0]; y += a[1]; } }
    if (v.stage === 'explore') {
      const fast = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.6 : 1; if (x || y) { v.drag(-x * dt * 230 * fast, y * dt * 190 * fast, dt); was = true; } else if (was) { was = false; v.release(false); }
      const m = [0, 0, 0]; for (const k of keys) { const a = MOVES[k]; if (a) for (let i = 0; i < 3; i++) m[i] += a[i] * fast; } v.slide(m[0], m[1], m[2]);
      if (keys.has('Equal') || keys.has('NumpadAdd')) v.zoom(Math.exp(-dt * 1.5 * fast)); if (keys.has('Minus') || keys.has('NumpadSubtract')) v.zoom(Math.exp(dt * 1.5 * fast)); return;
    }
    if (v.stage !== 'fly') return; const g = pad(); if (engine?.stage !== 'fly') return;
    for (const k of keys) { const a = MOVES[k]; if (a) { x += a[0]; y += a[2]; } } if (g) { x += g.x; y += g.y; }
    if (stick) { const r = Math.min(innerWidth, innerHeight) * 0.16; x += stick.dx / r; y -= stick.dy / r; } else if (!x && !y && !g) { const k = Math.min(1, (aimed_for += dt) / 2.4); x = aim.x * k; y = aim.y * k; }
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } const boost = !!g?.boost || keys.has('Space') || keys.has('button') || fingers.size > 1 || (!touch && fingers.size > 0); if (boost !== boosting) boosting = boost;
    v.steer = { x, y, boost, active: l > 0.02 || boost };
  }
  function down(e: PointerEvent) {
    if (!engine) return; if (!open) { engine.hurry(); return; } if (panel) { panel = null; return; } (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (stage === 'fly') { if (e.pointerType !== 'mouse' && lead == null) { lead = e.pointerId; stick = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; } return; }
    from = { x: e.clientX, y: e.clientY, t: e.timeStamp, far: fingers.size > 1 ? 99 : 0, button: e.button }; lastMove = e.timeStamp; engine.point(null);
  }
  function move(e: PointerEvent) {
    if (!engine) return;
    if (stage === 'fly') { if (e.pointerId === lead && stick) stick = { ...stick, dx: e.clientX - stick.x, dy: e.clientY - stick.y }; else if (e.pointerType === 'mouse') { const f = (d: number, r: number) => { const k = d / r; return Math.abs(k) < 0.07 ? 0 : Math.max(-1, Math.min(1, k - Math.sign(k) * 0.07)); }; aim = { x: f(e.clientX - innerWidth / 2, innerWidth * 0.34), y: f(innerHeight / 2 - e.clientY, innerHeight * 0.38) }; } return; }
    const f = fingers.get(e.pointerId); if (!f) { if (e.pointerType === 'mouse') engine.point({ x: e.clientX, y: e.clientY }); return; }
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    if (fingers.size > 1) {
      const o = [...fingers].find(([id]) => id !== e.pointerId)![1], d0 = Math.hypot(f.x - o.x, f.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y); if (d0 > 8 && d1 > 8) engine.zoom(d0 / d1); engine.nudge(dx / 2, dy / 2);
    } else if (from.button === 2) engine.nudge(dx, dy);
    else { from.far += Math.hypot(dx, dy); if (from.far > 160) tried(); if (from.far > (touch ? 9 : 4)) engine.drag(dx, dy, (e.timeStamp - lastMove) / 1000); }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); lastMove = e.timeStamp;
  }
  function up(e: PointerEvent) {
    const had = fingers.delete(e.pointerId); if (e.pointerId === lead) { lead = null; stick = null; } if (!engine || !had || stage !== 'explore') return; engine.release(e.timeStamp - lastMove > 90);
    if (e.type === 'pointerup' && from.far <= (touch ? 9 : 4) && e.timeStamp - from.t < 500 && from.button === 0) { const t = engine.pick(e.clientX, e.clientY, touch ? 28 : 16); if (t && t.id !== chosen?.id) { tried(); engine.travel(t); } }
  }
  function wheel(e: WheelEvent) { e.preventDefault(); const k = e.deltaMode === 1 ? 32 : 1; engine?.zoom(Math.exp(Math.max(-260, Math.min(260, e.deltaY * k)) * (e.ctrlKey ? 0.009 : 0.0009))); }
  function onKey(e: KeyboardEvent) {
    if (!mode) return;
    // The globe's own shortcuts are under this screen, not on it.
    e.stopImmediatePropagation(); if (e.type === 'keyup') { keys.delete(e.code); return; } if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); if (panel) panel = null; else if (bare) bare = false; else if (stage === 'fly') engine?.stop(); else if (place) show('pick'); else leave(); return; }
    if (!place) return; const onButton = e.target instanceof HTMLButtonElement; if (!open && !onButton && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); engine?.hurry(); return; }
    if (e.code in ARROWS || e.code in MOVES || /^(Shift|Equal|Minus|Numpad(Add|Subtract))/.test(e.code) || (e.code === 'Space' && !onButton)) { if (!e.code.startsWith('Shift')) e.preventDefault(); keys.add(e.code); return; }
    if (e.repeat) return; const k = e.key.toLowerCase();
    if (k === 'r' && stage === 'fly') restart(); else if (k === 'n' || (k === 'enter' && !onButton)) onward(); else if (k === 'h') home(); else if (k === 'g') toggle('frame'); else if (k === 'r') toggle('ring'); else if (k === 'f') fly(); else if (k === 'u') bare = !bare; else if (k === 'p') void snap(); else if (k === '?' || k === '/') panel = panel === 'help' ? null : 'help';
  }
  function let_go() { keys.clear(); fingers.clear(); lead = null; stick = null; aim = { x: 0, y: 0 }; }

  // Nothing under a full screen can be reached by the keyboard or a screen reader.
  $effect(() => {
    if (!root) return; const mine = new Set<HTMLElement>(), top = root;
    // The tracker goes on putting itself together under this: look again now and then.
    const hush = () => { for (let up: Element = top; up.parentElement && up !== document.body; up = up.parentElement) for (const el of up.parentElement.children) if (el !== up && el instanceof HTMLElement && !el.inert) { el.inert = true; mine.add(el); } };
    hush(); const again = setInterval(hush, 1500);
    return () => { clearInterval(again); for (const el of mine) el.inert = false; delete document.documentElement.dataset.sky; };
  });
</script>

<svelte:window onkeydowncapture={onKey} onkeyupcapture={onKey} onblur={let_go} onpopstate={onPop} />

{#snippet marks(p: typeof PLACES[number])}<span class="marks" role="img" aria-label="{voyageStore.count(p.id)} of {p.finds.length} found">{#each p.finds as f (f.id)}<i class:on={voyageStore.found[p.id]?.includes(f.id)}></i>{/each}</span>{/snippet}
{#snippet icon(label: string, html: string, press: () => void, on: boolean | null = null, key = '')}<button class="icon" class:on={!!on} aria-label={label} aria-pressed={on ?? undefined} data-tip="{label}{key && !touch ? ` · ${key}` : ''}" onclick={press}>{@html html}</button>{/snippet}
{#snippet forward()}{#if nextFind}<button class="cta" onclick={onward}><span><small>Next</small>{nextFind.title}</span>{@html I.next}</button>{:else if toFly}<button class="cta" onclick={onward}><span><small>Gold under {mark(place!.lap!.gold)}</small>Now fly it</span>{@html ICON_STARSHIP}</button>{:else if following}<button class="cta" onclick={onward}><span><small>Next picture</small>{following.name}</span>{@html I.next}</button>{/if}{/snippet}

{#if mode}
  <div class="deep" class:bare class:wide bind:this={root} style:--hue={hue} role="dialog" aria-label={place ? `${place.name}, from the inside` : 'Fly into Roman’s pictures'} transition:fade={{ duration: still ? 0 : 350 }}>
    {#if !place}
      <div class="pick">
        <header>
          <h1>Fly into Roman’s pictures</h1>
          <p>NASA’s new space telescope sent home its first seven in December. Each one is a place now. Take Starship inside, see what Roman saw, and race the clock through it.</p>
        </header>
        <ul>
          {#each PLACES as p, i (p.id)}
            <li class:big={i === 0}>
              <button onclick={() => show(p.id)}>
                <img src="{base}{p.id}/card.webp" alt="" loading={i < 3 ? 'eager' : 'lazy'} />
                <span class="title">{p.name}</span>
                <span class="sub">{p.far}</span>
                {#if voyageStore.best[p.id]}<span class="medal {voyageStore.medal(p.id)}">{clock(voyageStore.best[p.id].t)}</span>{/if}
                {@render marks(p)}
              </button>
            </li>
          {/each}
        </ul>
        <p class="fine">Pictures: NASA, STScI, Caltech/IPAC. NASA does not endorse this game.</p>
      </div>
      <div class="top"><button class="icon" aria-label="Back to the tracker" onclick={leave}>{@html I.back}</button></div>
    {:else}
      {#key `${place.id}${again}`}
        <div class="behind" class:gone={stage !== 'loading' && !failed} style="background-image: url('{base}{place.id}/picture.webp')"></div>
        <canvas bind:this={canvas} class:on={stage !== 'loading' && !failed}></canvas>
      {/key}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="hands" class:hot class:fly={stage === 'fly'} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={() => { engine?.point(null); aim = { x: 0, y: 0 }; }} onwheel={wheel} oncontextmenu={(e) => e.preventDefault()}></div>

      {#if failed}
        <div class="card-title"><h1>{place.name}</h1><p>This browser could not start the 3D graphics this needs.</p><button class="plain" onclick={() => (again += 1)}>Try again</button></div>
      {:else if sent && (stage === 'loading' || stage === 'picture')}
        <div class="card-title" out:fade={{ duration: still ? 0 : 500 }}>
          <h1>{place.name}</h1>
          <p>Somebody flew it in {clock(timeOf(sent!) ?? 0)}. Their Starship is waiting for you at the first ring.</p>
          {#if held}<div class="go"><button class="cta" onclick={restart}><span>Race them</span>{@html I.next}</button><button class="plain" onclick={() => { held = false; sent = null; engine?.goOn(); }}>Look around first</button></div>
          {:else}<div class="load" role="progressbar" aria-label="Loading" aria-valuenow={Math.round(progress * 100)}><i style="transform: scaleX({0.06 + progress * 0.94})"></i></div>{/if}
        </div>
      {:else if stage === 'loading' || stage === 'picture'}
        <div class="card-title" out:fade={{ duration: still ? 0 : 1100 }}>
          <h1>{place.name}</h1>
          <p>{place.line}</p>
          <p class="mono">{place.far} · {place.wide}</p>
          <div class="load" class:done={stage !== 'loading'} role="progressbar" aria-label="Loading" aria-valuenow={Math.round(progress * 100)}><i style="transform: scaleX({0.06 + progress * 0.94})"></i></div>
        </div>
      {/if}

      {#if open && !failed}
        <div class="over" transition:fade={{ duration: still ? 0 : 500 }}>
          {#each place.finds as f, i (f.id)}
            <button class="name" class:got={ever.includes(f.id)} class:want={f.id === nextFind?.id} bind:this={names[i]} style="visibility: hidden" onclick={() => { if (stage === 'fly') engine?.stop(); go(f.id); }}><i></i><span>{f.title}</span></button>
          {/each}
          <div class="dot" class:on={hot && stage === 'explore'} bind:this={dot}><i></i></div>
          {#if stage === 'fly' && against}<div class="other" bind:this={other} style="opacity: 0"><span>{against.name === 'Theirs' ? clock(against.time) : against.name}</span></div>{/if}
          {#if stage === 'fly' && aimed && !won}<div class="edge" bind:this={edge}><i>{@html I.next}</i></div>{/if}
        </div>

        {#if wide && stage === 'explore' && about && close}
          {#key chosen?.id}
            <div class="round" bind:this={round} out:fade={{ duration: still ? 0 : 180 }}>
              <div class="co tr" style="--i: 0"><div><h2>{about.title}</h2><span class="s">{about.sub}{#if pay}<b class="pay">+${pay}M</b>{/if}</span></div></div>
              {#if about.img}<div class="co tl" style="--i: 1"><div><span class="k">As Roman saw it</span><img src={about.img} alt="{about.title}, as Roman saw it" width="148" height="148" /></div></div>{/if}
              <div class="co br" style="--i: 2"><div><p>{about.text}</p></div></div>
              <div class="co ml" style="--i: 3"><div><span class="k">{about.key}</span><span class="v">{#if about.swatch}<i class="swatch" style="background: {about.swatch}"></i>{/if}{about.value}</span></div></div>
              <div class="co bl" style="--i: 4"><div><span class="k">How real</span><button class="v" onclick={() => (panel = 'about')}>{place.real ?? 'Depth is modelled'}</button></div></div>
            </div>
          {/key}
        {/if}

        {#if stage === 'fly' && place.lap && !won}
          <div class="clock" class:on={lapping} transition:fade={{ duration: still ? 0 : 300 }}>
            {#if lapping}<b bind:this={time}>0:00.0</b><span>{behind} of {rings}</span>{#if split}{#key split.id}<em class:good={split.good}>{split.text}</em>{/key}{/if}
            {:else}<span>{sent && against ? `Theirs: ${clock(against.time)}` : aimFor}</span>{/if}
          </div>
        {/if}

        {#if stick}<div class="stick" style="left: {stick.x}px; top: {stick.y}px"><i style="transform: translate({Math.max(-34, Math.min(34, stick.dx * 0.5))}px, {Math.max(-34, Math.min(34, stick.dy * 0.5))}px)"></i></div>{/if}

        <div class="top" transition:fade={{ duration: still ? 0 : 500 }}>
          <button class="icon" aria-label="Back to the tracker" data-tip="Back to the tracker" onclick={leave}>{@html I.back}</button>
          <button class="icon" class:on={panel === 'places'} aria-label="All of Roman’s pictures" data-tip="All of Roman’s pictures" aria-expanded={panel === 'places'} onclick={() => (panel = panel === 'places' ? null : 'places')}>{@html ICON_NEBULA}</button>
          <div class="where"><h1>{place.name}</h1><p>{place.far}</p></div>
          {@render marks(place)}
        </div>

        {#if wide && !won}
          <button class="map" aria-label="Roman’s picture. Click a spot in it to go there" transition:fade={{ duration: still ? 0 : 500 }} onclick={(e) => { const r = e.currentTarget.querySelector('span')!.getBoundingClientRect(); if (e.detail && engine) { if (stage === 'fly') engine.stop(); engine.travel(engine.at(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)))); } }}>
            <span><img src="{base}{place.id}/thumb.webp" alt="" />{#if stage === 'fly' && track}<svg class="track" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><polygon points={track} /></svg>{/if}{#each place.finds as f (f.id)}<i class:on={ever.includes(f.id)} style="left: {f.x * 100}%; top: {f.y * 100}%"></i>{/each}<b bind:this={pin}></b></span>
            <small>Where you are in Roman’s picture</small>
          </button>
        {/if}

        <div class="low" transition:fade={{ duration: still ? 0 : 500 }}>
          <div class="scale"><i bind:this={bar}></i><span bind:this={barText}></span></div>
          {#if stage === 'fly' && !lapping && !won}<p class="tell" transition:fade={{ duration: still ? 0 : 300 }}>{touch ? `Drag to steer${place.lap ? ', through the rings' : ''}` : `${place.lap ? 'Fly through the rings. ' : ''}Mouse or arrow keys steer, hold the button or space to boost`}</p>{/if}
          {#if hint && stage === 'explore'}<p class="tell" transition:fade={{ duration: still ? 0 : 400 }}>{touch ? 'Drag to look around, pinch to go closer, tap a star to go there' : 'Drag to look around, scroll to go closer, click a star to go there'}</p>{/if}
          {#if !wide && stage === 'explore' && about}
            <div class="card">{#if about.img}<img src={about.img} alt="{about.title}, as Roman saw it" width="84" height="84" />{/if}<div><h2>{about.title}{#if pay}<b class="pay">+${pay}M</b>{/if}</h2><p>{about.text}</p></div></div>
          {/if}
          {#if won}
            <div class="won" role="status" in:fade={{ duration: still ? 0 : 500, delay: still ? 0 : 700 }}>
              <h2><b>{clock(won.t)}</b><span class="medal {won.medal}">{MEDAL[won.medal]}</span>{#if won.pay}<span class="pay">+${won.pay}M</span>{/if}</h2>
              <p>{won.say}</p><p class="next">{won.next}</p>
            </div>
          {/if}
          <div class="main" class:three={!!won}>
            {#if won}{#if won.medal === 'gold' && !sent && following}<button class="cta far" onclick={onward}><span><small>Next lap</small>{following.name}</span>{@html I.next}</button><button class="plain" onclick={restart}>Again</button>{:else}<button class="cta" onclick={restart}><span>Again</span>{@html I.next}</button>{/if}<button class="plain" onclick={dare}>{copied ? 'Link copied' : sent ? 'Send it back' : 'Race a friend'}</button><button class="plain" onclick={fly}>Look around</button>
            {:else if stage === 'explore'}{@render forward()}{#if toFly}{#if following}<button class="plain" onclick={() => forth(false)}><span><small>Next picture</small>{following.name}</span></button>{/if}{:else}<button class="plain" onclick={fly} data-tip={touch ? undefined : 'Take the controls · F'}>{@html ICON_STARSHIP}<span>{#if place.lap}<small>{best ? `Best lap ${clock(best.t)}` : `Gold under ${mark(place.lap.gold)}`}</small>{/if}Fly Starship</span></button>{/if}
            {:else}
              <button class="plain stop" onclick={fly}>Look around</button>
              {#if touch}<button class="boost" class:on={boosting} onpointerdown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); keys.add('button'); }} onpointerup={() => keys.delete('button')} onpointercancel={() => keys.delete('button')} oncontextmenu={(e) => e.preventDefault()}>Boost</button>{/if}
            {/if}
          </div>
          <div class="icons">
            {#if stage === 'explore'}
              {@render icon('The ring', I.ring, () => toggle('ring'), ring, 'R')}
              {@render icon('The whole picture', I.home, home, null, 'H')}
              {@render icon('Light-years, ruled', I.grid, () => toggle('frame'), frame, 'G')}
            {/if}
            {@render icon('Take a picture', I.camera, snap, null, 'P')}
            {@render icon('Sound', soundStore.on ? ICON_SOUND_ON : ICON_SOUND_OFF, () => soundStore.toggle(), soundStore.on)}
            {@render icon('Controls', ICON_HELP, () => (panel = panel === 'help' ? null : 'help'), panel === 'help', '?')}
            {@render icon('Hide all this', I.bare, () => (bare = true), null, 'U')}
          </div>
          <p class="fine">Picture: {place.credit}</p>
        </div>

        {#if news}
          <div class="news" class:brief={!!place.lap} role="status" transition:fade={{ duration: still ? 0 : 260 }}><img src="{base}{place.id}/{news.find.id}.webp" alt="" width="96" height="96" /><div><h2>{news.find.title}{#if news.pay}<b class="pay">+${news.pay}M</b>{/if}</h2><p>{news.find.text}</p></div></div>
        {/if}

        {#if panel}
          <div class="panel {panel}" transition:fade={{ duration: still ? 0 : 160 }}>
            {#if panel === 'places'}
              <ul>{#each PLACES as p (p.id)}<li><button class:on={p.id === place.id} onclick={() => (p.id === place!.id ? (panel = null) : show(p.id))}><img src="{base}{p.id}/thumb.webp" alt="" width="72" height="46" /><span><b>{p.name}</b><small>{p.kind}</small></span>{@render marks(p)}</button></li>{/each}</ul>
              <div class="more"><button onclick={share}>{copied ? 'Link copied' : 'Share this view'}</button><button onclick={() => (panel = 'about')}>What’s real here</button></div>
            {:else if panel === 'about'}
              <h2>What’s real here</h2>
              <p>{place.model}</p>
              <p>Seen from Earth’s side, all of it adds up to Roman’s picture again. Starship is drawn enormously too large, and moves faster than anything can.</p>
              <p class="fine">Picture: {place.credit}, released 7 December 2026. NASA does not endorse this game.</p>
            {:else}
              <h2>Finding your way</h2>
              <dl>
                {#if touch}
                  <dt>Drag</dt><dd>Go round what is in the ring</dd><dt>Pinch</dt><dd>Closer or further</dd><dt>Two fingers</dt><dd>Move somewhere else</dd><dt>Tap a star or a name</dt><dd>Go there</dd><dt>Fly Starship</dt><dd>Take the controls</dd>{#if place.lap}<dt>Rings of light</dt><dd>One lap through all of them. The clock starts at the first</dd>{/if}
                {:else}
                  <dt>Drag <kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd></dt><dd>Go round what is in the ring</dd><dt>Scroll <kbd>+</kbd><kbd>−</kbd></dt><dd>Closer or further</dd><dt>Click a star or a name</dt><dd>Go there</dd><dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd><kbd>Q</kbd><kbd>E</kbd></dt><dd>Move somewhere else. Shift is faster</dd><dt><kbd>N</kbd></dt><dd>The next thing to see</dd><dt><kbd>F</kbd></dt><dd>Fly Starship, or stop</dd>{#if place.lap}<dt>Rings of light</dt><dd>One lap through all of them. The clock starts at the first; <kbd>R</kbd> begins again. A game controller works too</dd>{/if}<dt><kbd>H</kbd></dt><dd>The whole picture</dd><dt><kbd>P</kbd></dt><dd>Take a picture to keep</dd><dt><kbd>R</kbd><kbd>G</kbd><kbd>U</kbd></dt><dd>The ring, the light-years, hide all this</dd><dt><kbd>Esc</kbd></dt><dd>Back</dd>
                {/if}
              </dl>
            {/if}
            <button class="shut" aria-label="Close" onclick={() => (panel = null)}>{@html I.close}</button>
          </div>
        {/if}
        {#if flash}<div class="flash" out:fade={{ duration: 500 }}></div>{/if}
        {#if kept}<p class="kept" role="status" transition:fade={{ duration: 200 }}>{kept}</p>{/if}
        {#if bare}<button class="icon unbare" aria-label="Show the controls" onclick={() => (bare = false)}>{@html I.bare}</button>{/if}
      {/if}
      {#if !open}<div class="top"><button class="icon" aria-label="Back to all the pictures" onclick={() => show('pick')}>{@html I.back}</button></div>{/if}
    {/if}
  </div>
{/if}

<style>
  .deep { --ink: #f2f1ec; --ink-2: rgba(242, 241, 236, 0.78); --ink-3: rgba(242, 241, 236, 0.56); --scrim: rgba(4, 6, 11, 0.76); --edge: 24px; position: fixed; inset: 0; z-index: 3000; background: #000; color: var(--ink); font: 400 13px/1.45 'Overpass Mono', ui-monospace, monospace; overflow: hidden; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; }
  h1, h2, p, ul, dl, dd { margin: 0; padding: 0; }
  ul { list-style: none; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
  button:focus-visible { outline: 1px solid var(--live, #44ff44); outline-offset: 3px; }
  .fine { font-size: 11px; color: var(--ink-3); }
  .marks { display: inline-flex; gap: 5px; align-items: center; }
  .marks i { width: 6px; height: 6px; border-radius: 50%; border: 1px solid var(--ink-2); }
  .marks i.on { background: var(--live, #44ff44); border-color: var(--live, #44ff44); }
  .pay { margin-left: 10px; font-weight: 500; color: var(--live, #44ff44); font-variant-numeric: tabular-nums; }

  /* ── Choosing ── */
  .pick { position: absolute; inset: 0; overflow-y: auto; overscroll-behavior: contain; padding: calc(84px + env(safe-area-inset-top)) max(24px, calc((100vw - 1240px) / 2)) calc(28px + env(safe-area-inset-bottom)); }
  .pick header { margin-bottom: 26px; }
  .pick h1, .card-title h1 { font: 400 clamp(44px, 5.4vw, 76px)/0.96 'Instrument Serif', 'Iowan Old Style', Georgia, serif; letter-spacing: -0.018em; }
  .pick header p { margin-top: 12px; max-width: 52ch; font: 400 17px/1.55 'Geist', ui-sans-serif, system-ui, sans-serif; color: var(--ink-2); text-wrap: pretty; }
  .pick ul { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .pick li.big { grid-column: span 2; }
  .pick li button { position: relative; display: block; width: 100%; height: clamp(190px, min(21vw, calc((100dvh - 330px) / 2)), 300px); text-align: left; overflow: hidden; background: #0b0d16; }
  .pick img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transition: transform 1.1s cubic-bezier(0.16, 1, 0.3, 1); }
  .pick li button::after { content: ''; position: absolute; inset: 45% 0 0; background: linear-gradient(0deg, rgba(0, 0, 0, 0.82), rgba(0, 0, 0, 0)); }
  .pick .title, .pick .sub, .pick li .marks { position: absolute; z-index: 1; left: 16px; }
  .pick .title { bottom: 36px; right: 16px; font-size: 17px; font-weight: 600; letter-spacing: -0.01em; }
  .pick .sub { bottom: 15px; font-size: 12px; color: var(--ink-2); }
  .pick li .marks { left: auto; right: 16px; bottom: 20px; }
  .pick li .medal { position: absolute; z-index: 1; right: 16px; top: 14px; font-size: 13px; text-shadow: 0 0 6px #000, 0 1px 3px #000; }
  .pick > .fine { margin-top: 18px; }
  @media (hover: hover) { .pick li button:hover img { transform: scale(1.06); } }

  /* ── The place ── */
  .behind, canvas, .hands, .over { position: absolute; inset: 0; width: 100%; height: 100%; }
  .behind { background: center / cover no-repeat; opacity: 0.5; transition: opacity 1.1s; }
  .behind.gone { opacity: 0; }
  canvas { opacity: 0; transition: opacity 0.6s; display: block; }
  canvas.on { opacity: 1; }
  .hands { touch-action: none; cursor: grab; }
  .hands:active { cursor: grabbing; }
  .hands.hot { cursor: pointer; }
  .hands.fly { cursor: crosshair; }
  .over { pointer-events: none; }
  .card-title { position: absolute; left: 0; right: 0; bottom: 0; padding: 140px max(var(--edge), 6vw) calc(52px + env(safe-area-inset-bottom)); background: linear-gradient(0deg, rgba(0, 0, 0, 0.78), rgba(0, 0, 0, 0)); pointer-events: none; }
  .card-title h1 { font-size: clamp(54px, 9vw, 120px); }
  .card-title p { margin-top: 14px; font: 400 19px/1.45 'Geist', ui-sans-serif, system-ui, sans-serif; max-width: 40ch; text-wrap: pretty; }
  .card-title .mono { font: 400 13px/1.5 'Overpass Mono', ui-monospace, monospace; max-width: none; color: var(--ink-2); }
  .card-title .plain { pointer-events: auto; margin-top: 18px; }
  .load { margin-top: 22px; width: min(260px, 60vw); height: 1px; background: rgba(242, 241, 236, 0.24); transition: opacity 0.6s; }
  .load i { display: block; height: 100%; background: var(--ink); transform-origin: 0 50%; transition: transform 0.35s; }
  .load.done { opacity: 0; }

  /* Names, where they are */
  .name { position: absolute; left: 0; top: 0; width: 0; height: 0; pointer-events: auto; will-change: transform; }
  .name i { position: absolute; left: -6px; top: -6px; width: 12px; height: 12px; border-radius: 50%; border: 1px solid var(--ink); transition: transform 0.25s, background 0.25s; }
  .name::before { content: ''; position: absolute; left: -22px; top: -22px; width: 44px; height: 44px; }
  .name.got i { background: var(--live, #44ff44); border-color: var(--live, #44ff44); transform: scale(0.55); }
  .name.want i { box-shadow: 0 0 0 5px rgba(242, 241, 236, 0.16); }
  .name span { transition: opacity 0.2s; position: absolute; left: 6px; top: -22px; height: 44px; padding: 0 12px 0 10px; display: flex; align-items: center; gap: 10px; white-space: nowrap; font-size: 12px; letter-spacing: 0.04em; text-shadow: 0 0 6px #000, 0 1px 3px #000; }
  .name.left span { left: auto; right: 6px; padding: 0 10px 0 12px; }
  .name small { font-size: 12px; color: var(--ink-2); font-variant-numeric: tabular-nums; }
  @media (hover: hover) { .name:hover i { transform: scale(1.35); } }
  .dot { position: absolute; left: 0; top: 0; opacity: 0; transition: opacity 0.15s; }
  .dot.on { opacity: 1; }
  .dot i { position: absolute; left: -9px; top: -9px; width: 18px; height: 18px; border-radius: 50%; border: 1px solid var(--ink); }
  .edge { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
  .edge i { position: absolute; left: min(38vw, 36dvh); top: -10px; width: 20px; height: 20px; filter: drop-shadow(0 0 4px #000); }

  .other { position: absolute; left: 0; top: 0; width: 0; height: 0; transition: opacity 0.25s; }
  .other span { position: absolute; bottom: 16px; left: 0; transform: translateX(-50%); font-size: 11px; white-space: nowrap; color: #bfe2ff; text-shadow: 0 0 6px #000, 0 1px 2px #000; }

  /* A lap: the clock, and what it came to */
  .clock { position: absolute; left: 50%; top: calc(var(--edge) + env(safe-area-inset-top)); transform: translateX(-50%); min-height: 44px; display: flex; align-items: center; gap: 14px; padding: 0 16px; background: var(--scrim); white-space: nowrap; pointer-events: none; font-variant-numeric: tabular-nums; font-size: 13px; color: var(--ink-2); }
  .clock b { font-size: 26px; font-weight: 600; letter-spacing: -0.02em; color: var(--ink); min-width: 6ch; }
  .clock em { position: absolute; left: 50%; top: calc(100% + 8px); transform: translateX(-50%); font-style: normal; font-size: 17px; font-weight: 600; color: #ffae4a; text-shadow: 0 0 8px #000, 0 1px 3px #000; animation: gone 1.8s ease-in forwards; }
  .clock em.good { color: var(--live, #44ff44); }
  @keyframes gone { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }
  .medal { display: inline-flex; align-items: center; gap: 7px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .medal::before { content: ''; width: 9px; height: 9px; border-radius: 50%; background: var(--m); }
  .medal.gold { --m: #ffd35c; } .medal.silver { --m: #d5dbe6; } .medal.bronze { --m: #d98f5c; }
  .won { grid-column: 1 / -1; grid-row: 1; justify-self: center; width: min(440px, 100%); padding: 16px 20px 18px; background: rgba(4, 6, 11, 0.82); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
  .won h2 { display: flex; align-items: baseline; gap: 16px; font-size: 16px; font-weight: 500; }
  .won h2 b { font-size: 40px; font-weight: 600; letter-spacing: -0.03em; line-height: 1; font-variant-numeric: tabular-nums; }
  .won h2 .pay { margin-left: auto; }
  .won p { margin-top: 10px; font: 400 15px/1.4 'Geist', ui-sans-serif, system-ui, sans-serif; }
  .won .next { margin-top: 4px; color: var(--ink-2); }
  .go { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 24px; pointer-events: auto; }
  .card-title .go .plain { margin-top: 0; }

  /* Words round the ring, each on a hairline of the thing's own colour */
  .round { position: absolute; left: 0; top: 0; width: 0; height: 0; --r: 200px; --out: 34px; --rise: 25px; pointer-events: none; }
  .co { position: absolute; width: max-content; }
  .co::before { content: ''; position: absolute; height: 1px; left: 0; right: 0; background: var(--hue); transform: scaleX(0); animation: draw 0.42s cubic-bezier(0.2, 0.8, 0.2, 1) calc(0.22s + var(--i) * 0.07s) forwards; }
  .co::after { content: ''; position: absolute; height: 1px; width: 42.2px; background: var(--hue); transform-origin: 0 50%; opacity: 0; animation: come 0.18s linear calc(0.14s + var(--i) * 0.07s) forwards; }
  .co > div { padding: 9px 12px; background: var(--scrim); opacity: 0; animation: come 0.38s ease-out calc(0.34s + var(--i) * 0.07s) forwards; }
  .tr { left: calc(var(--r) * 0.809 + var(--out)); bottom: calc(var(--r) * 0.588 + var(--rise)); min-width: 150px; }
  .tr::before { bottom: 0; transform-origin: 0 50%; }
  .tr::after { left: 0; bottom: 0; transform: rotate(143.7deg); }
  .br { left: calc(var(--r) * 0.809 + var(--out)); top: calc(var(--r) * 0.588 + var(--rise)); width: 268px; }
  .br::before { top: 0; transform-origin: 0 50%; }
  .br::after { left: 0; top: 0; transform: rotate(-143.7deg); }
  .tl { right: calc(var(--r) * 0.809 + var(--out)); bottom: calc(var(--r) * 0.588 + var(--rise)); text-align: right; }
  .tl::before { bottom: 0; transform-origin: 100% 50%; }
  .tl::after { left: 100%; bottom: 0; transform: rotate(36.3deg); }
  .bl { right: calc(var(--r) * 0.809 + var(--out)); top: calc(var(--r) * 0.588 + var(--rise)); text-align: right; }
  .bl::before { top: 0; transform-origin: 100% 50%; }
  .bl::after { left: 100%; top: 0; transform: rotate(-36.3deg); }
  .ml { right: calc(var(--r) + 46px); top: 0; text-align: right; min-width: 130px; }
  .ml::before { top: 0; transform-origin: 100% 50%; }
  .ml::after { left: 100%; top: 0; width: 46px; }
  .co h2 { font-size: 27px; font-weight: 600; line-height: 1.1; letter-spacing: -0.02em; max-width: min(370px, calc(50vw - var(--r) * 0.809 - 62px)); text-wrap: balance; }
  .co .s { display: block; margin-top: 5px; font-size: 12px; color: var(--ink-2); }
  .co .k { display: block; font-size: 11px; color: var(--ink-3); }
  .co .v { display: block; margin-top: 2px; font-size: 14px; max-width: 230px; text-align: right; margin-left: auto; }
  .co button.v { pointer-events: auto; text-decoration: underline; text-decoration-color: var(--ink-3); text-underline-offset: 4px; position: relative; }
  .co button.v::after { content: ''; position: absolute; inset: -14px -10px; }
  .co p { font: 400 14.5px/1.5 'Geist', ui-sans-serif, system-ui, sans-serif; text-wrap: pretty; }
  .co img { display: block; margin-top: 7px; margin-left: auto; width: min(148px, 14vh); height: min(148px, 14vh); object-fit: cover; }
  .swatch { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 8px; }
  @keyframes draw { to { transform: scaleX(1); } }
  @keyframes come { to { opacity: 1; } }

  /* Buttons */
  .icon { position: relative; flex: none; width: 44px; height: 44px; display: grid; place-items: center; background: var(--scrim); color: var(--ink-2); transition: color 0.15s, background 0.15s; }
  .icon :global(svg) { width: 18px; height: 18px; }
  .icon.on { color: var(--live, #44ff44); }
  .plain { min-height: 48px; padding: 0 18px; display: inline-flex; align-items: center; gap: 10px; background: var(--scrim); font-size: 14px; white-space: nowrap; }
  .plain :global(svg) { width: 18px; height: 18px; }
  .cta { min-height: 48px; padding: 6px 16px; display: inline-flex; align-items: center; gap: 16px; background: var(--live, #44ff44); color: #000; font-size: 15px; font-weight: 600; text-align: left; line-height: 1.2; }
  .cta small, .plain small { display: block; font-size: 11px; font-weight: 400; line-height: 1.3; }
  .plain small { color: var(--ink-2); font-variant-numeric: tabular-nums; text-align: left; }
  .plain { line-height: 1.2; }
  .cta :global(svg) { width: 18px; height: 18px; flex: none; }
  @media (hover: hover) {
    .icon:hover, .plain:hover { color: var(--ink); background: rgba(24, 28, 38, 0.82); }
    .icon.on:hover { color: var(--live, #44ff44); }
    [data-tip]:hover::after { content: attr(data-tip); position: absolute; left: 0; bottom: calc(100% + 8px); padding: 4px 8px; background: rgba(0, 0, 0, 0.86); color: var(--ink); font-size: 11px; font-weight: 400; white-space: nowrap; pointer-events: none; z-index: 5; }
    .top [data-tip]:hover::after { bottom: auto; top: calc(100% + 8px); }
  }
  .plain { position: relative; }

  /* Corners */
  .top { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); top: calc(var(--edge) + env(safe-area-inset-top)); display: flex; align-items: center; gap: 8px; pointer-events: none; }
  .top button { pointer-events: auto; }
  .where { margin-left: 8px; text-shadow: 0 0 8px #000, 0 1px 3px #000; }
  .where h1 { font-size: 16px; font-weight: 600; line-height: 1.25; letter-spacing: -0.01em; }
  .where p { font-size: 12px; color: var(--ink-2); }
  .top .marks { margin-left: 12px; }
  .map { position: absolute; right: calc(var(--edge) + env(safe-area-inset-right)); top: var(--edge); text-align: right; cursor: crosshair; }
  .map span { position: relative; display: block; width: max-content; margin-left: auto; outline: 1px solid rgba(242, 241, 236, 0.28); }
  .map img { display: block; width: auto; height: 104px; opacity: 0.86; transition: opacity 0.2s; }
  .map:hover img { opacity: 1; }
  .map .track { position: absolute; inset: 0; width: 100%; height: 100%; } .track polygon { fill: none; stroke: #fff; stroke-width: 1.25px; vector-effect: non-scaling-stroke; opacity: 0.8; }
  .map i { position: absolute; width: 5px; height: 5px; margin: -2.5px; border-radius: 50%; background: var(--ink); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55); }
  .map i.on { background: var(--live, #44ff44); }
  .map b { position: absolute; width: 17px; height: 17px; margin: -8.5px; border-radius: 50%; border: 1px solid var(--ink); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(0, 0, 0, 0.6); }
  .map small { display: block; margin-top: 6px; font-size: 11px; color: var(--ink-2); text-shadow: 0 0 6px #000, 0 1px 2px #000; }

  .low { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); right: calc(var(--edge) + env(safe-area-inset-right)); bottom: calc(var(--edge) + env(safe-area-inset-bottom)); display: grid; grid-template-columns: 1fr auto 1fr; align-items: end; gap: 14px 16px; pointer-events: none; }
  .low button { pointer-events: auto; }
  .scale { grid-column: 1 / -1; grid-row: 1; align-self: end; font-size: 12px; font-variant-numeric: tabular-nums; text-shadow: 0 0 6px #000, 0 1px 2px #000; }
  .scale i { display: block; height: 7px; border: 1px solid var(--ink-2); border-top: 0; margin-bottom: 6px; }
  .tell { grid-column: 1 / -1; grid-row: 1; align-self: end; justify-self: center; font: 400 15px/1.4 'Geist', ui-sans-serif, system-ui, sans-serif; text-align: center; text-wrap: balance; text-shadow: 0 0 8px #000, 0 1px 3px #000; }
  .icons { grid-column: 1; grid-row: 2; display: flex; gap: 4px; }
  .main { grid-column: 2; grid-row: 2; display: flex; align-items: center; gap: 8px; }
  .low .fine { grid-column: 3; grid-row: 2; text-align: right; text-shadow: 0 0 6px #000; }

  .panel { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); top: calc(var(--edge) + 52px + env(safe-area-inset-top)); width: 336px; max-height: calc(100dvh - 160px); overflow-y: auto; overscroll-behavior: contain; background: rgba(4, 6, 11, 0.88); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); padding: 18px 20px 20px; }
  .panel h2 { font-size: 19px; font-weight: 600; letter-spacing: -0.02em; margin-bottom: 10px; }
  .panel p { font: 400 15px/1.55 'Geist', ui-sans-serif, system-ui, sans-serif; color: var(--ink-2); text-wrap: pretty; }
  .panel p + p { margin-top: 10px; }
  .panel .fine { font: 400 11px/1.5 'Overpass Mono', ui-monospace, monospace; color: var(--ink-3); }
  .panel.places { padding: 8px; }
  .panel.places .shut { display: none; }
  .panel li button { width: 100%; min-height: 58px; padding: 6px; display: flex; align-items: center; gap: 12px; text-align: left; }
  .panel li button.on { background: rgba(242, 241, 236, 0.09); }
  .panel li img { width: 72px; height: 46px; object-fit: cover; flex: none; }
  .panel li span:nth-child(2) { flex: 1; }
  .panel li b { display: block; font-weight: 500; font-size: 13.5px; }
  .panel li small { font-size: 11.5px; color: var(--ink-3); }
  .panel .marks { margin-right: 6px; }
  .more { display: flex; margin-top: 6px; border-top: 1px solid rgba(242, 241, 236, 0.14); }
  .more button { flex: 1; min-height: 46px; font-size: 12.5px; color: var(--ink-2); }
  @media (hover: hover) { .panel li button:hover { background: rgba(242, 241, 236, 0.13); } .more button:hover { color: var(--ink); } }
  .panel.help { left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(560px, calc(100vw - 32px)); padding: 26px 28px 28px; }
  .panel.about { width: 380px; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 10px 22px; align-items: center; }
  dt { font-size: 12px; color: var(--ink-2); display: flex; align-items: center; gap: 4px; white-space: nowrap; }
  dd { font: 400 14.5px/1.4 'Geist', ui-sans-serif, system-ui, sans-serif; }
  kbd { font: inherit; font-size: 11px; min-width: 20px; padding: 1px 5px; border: 1px solid rgba(242, 241, 236, 0.4); text-align: center; color: var(--ink); }
  .shut { position: absolute; right: 6px; top: 6px; width: 44px; height: 44px; display: grid; place-items: center; color: var(--ink-2); }
  .shut :global(svg) { width: 16px; height: 16px; }

  .news { position: absolute; left: 50%; bottom: calc(var(--edge) + 76px); transform: translateX(-50%); width: min(460px, calc(100vw - 32px)); display: flex; background: rgba(4, 6, 11, 0.82); pointer-events: none; }
  .news img, .card img { flex: none; object-fit: cover; }
  .news > div { padding: 12px 16px; }
  .news h2, .card h2 { font-size: 16px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.25; }
  .news.brief img { width: 44px; height: 44px; } .news.brief p { display: none; } .news.brief { width: auto; } .news.brief > div { padding: 0 16px; display: flex; align-items: center; } .news.brief h2 { white-space: nowrap; font-size: 15px; }
  .news p, .card p { margin-top: 4px; font: 400 14px/1.45 'Geist', ui-sans-serif, system-ui, sans-serif; color: var(--ink-2); text-wrap: pretty; }
  .stick { position: absolute; width: 96px; height: 96px; margin: -48px 0 0 -48px; border-radius: 50%; border: 1px solid rgba(242, 241, 236, 0.4); pointer-events: none; }
  .stick i { position: absolute; left: 50%; top: 50%; width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%; background: rgba(242, 241, 236, 0.35); }
  .boost { width: 78px; height: 78px; border-radius: 50%; border: 1px solid rgba(242, 241, 236, 0.55); background: var(--scrim); font-size: 14px; touch-action: none; }
  .boost.on { background: var(--ink); color: #000; }
  /* A tablet: where the right thumb is. */
  .deep.wide .main .boost { position: absolute; right: 0; bottom: 46px; width: 108px; height: 108px; pointer-events: auto; }

  .flash { position: absolute; inset: 0; background: #fff; opacity: 0.85; pointer-events: none; }
  .kept { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); padding: 12px 18px; background: rgba(4, 6, 11, 0.82); font-size: 14px; pointer-events: none; }

  /* Nothing but the place */
  .top, .low, .map, .round, .over { transition: opacity 0.4s; }
  .bare .top, .bare .low, .bare .map, .bare .round, .bare .over { opacity: 0; visibility: hidden; }
  .unbare { position: absolute; left: calc(var(--edge) + env(safe-area-inset-left)); bottom: calc(var(--edge) + env(safe-area-inset-bottom)); opacity: 0.35; }
  .unbare:hover, .unbare:focus-visible { opacity: 1; }

  @media (max-width: 1240px) { .deep.wide .low .fine { display: none; } }
  @media (max-width: 900px) { .pick ul { grid-template-columns: 1fr 1fr; } }

  /* ── Narrow: words on a card, controls in rows under it ── */
  .deep:not(.wide) { --edge: 12px; }
  .deep:not(.wide) .low { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
  .deep:not(.wide) .scale { padding-left: 4px; align-self: flex-start; }
  .deep:not(.wide) .tell { font-size: 14px; padding: 0 20px 4px; }
  .deep:not(.wide) .low .fine { display: none; }
  .deep:not(.wide) .main > :global(*) { flex: 1 1 auto; justify-content: center; }
  .deep:not(.wide) .main .cta { flex: 1 1 60%; justify-content: space-between; min-width: 0; }
  .deep:not(.wide) .main .stop { flex: none; } .deep:not(.wide) .main .boost { flex: none; margin-left: auto; width: 92px; height: 92px; }
  .deep:not(.wide) .icons { justify-content: space-between; }
  .deep:not(.wide) .icons .icon { flex: 1; width: auto; }
  .card { display: flex; background: rgba(4, 6, 11, 0.74); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
  .card img { width: 92px; height: auto; min-height: 92px; }
  .card > div { padding: 11px 14px 13px; }
  .deep:not(.wide) .top { right: var(--edge); }
  .deep:not(.wide) .top .marks { margin-left: auto; margin-right: 4px; }
  .deep:not(.wide) .where h1 { font-size: 15px; }
  .deep:not(.wide) .panel { left: 12px; right: 12px; width: auto; transform: none; max-height: calc(100dvh - 90px); }
  .deep:not(.wide) .panel.help, .deep:not(.wide) .panel.about { top: auto; bottom: calc(12px + env(safe-area-inset-bottom)); padding: 20px; }
  .deep:not(.wide) .news { bottom: auto; top: calc(128px + env(safe-area-inset-top)); }
  .deep:not(.wide) .clock { top: calc(70px + env(safe-area-inset-top)); }
  .deep:not(.wide) .won { grid-row: auto; width: 100%; padding: 14px 16px 15px; }
  .deep:not(.wide) .main.three > :global(.plain) { padding: 0 12px; font-size: 13px; }
  .deep:not(.wide) .main.three > :global(.cta) { flex: 1 1 26%; }
  .deep:not(.wide) .main.three { flex-wrap: wrap; } .deep:not(.wide) .main.three > :global(.far) { flex: 1 0 100%; }
  @media (max-width: 767px) {
    .pick { padding-left: 16px; padding-right: 16px; }
    .pick header p { font-size: 16px; }
    .pick ul { grid-template-columns: 1fr; }
    .pick li.big { grid-column: auto; }
    .pick li button { height: 138px; }
    .card-title p { font-size: 17px; }
    .card-title .mono { font-size: 12.5px; }
  }
  /* A phone on its side: one slim row, so the place keeps the height. */
  @media (max-height: 480px) {
    .deep:not(.wide) .card, .deep:not(.wide) .scale { display: none; }
    .deep:not(.wide) .low { flex-flow: row wrap; align-items: center; justify-content: space-between; }
    .deep:not(.wide) .tell { flex: 1 0 100%; }
    .deep:not(.wide) .icons { order: 1; gap: 4px; }
    .deep:not(.wide) .icons .icon { flex: none; width: 44px; }
    .deep:not(.wide) .main { order: 2; }
    .deep:not(.wide) .main .cta { flex: none; }
    .deep:not(.wide) .clock { top: calc(var(--edge) + env(safe-area-inset-top)); }
    .deep:not(.wide) .news { top: calc(62px + env(safe-area-inset-top)); }
    .deep:not(.wide) .main.three { flex-wrap: nowrap; } .deep:not(.wide) .main.three > :global(.far) { flex: 1 1 auto; }
    .deep:not(.wide) .won { flex: 1 0 100%; width: auto; padding: 8px 14px; display: flex; align-items: baseline; gap: 14px; } .deep:not(.wide) .won h2 b { font-size: 26px; } .deep:not(.wide) .won p { margin: 0; }
  }
  @media (prefers-reduced-motion: reduce) { .co::before, .co::after, .co > div { animation-duration: 0.01s; animation-delay: 0s; } .pick img, canvas, .behind, .name i { transition: none; } }
</style>
