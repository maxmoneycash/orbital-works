<!-- The same instruments follow Starship from Earth into the photographs.
     The tour runs unattended. The strip and controls return on input. -->
<script lang="ts">
  import { fade } from 'svelte/transition';
  import { worldStore as w } from '../stores/world.svelte';
  import { ANGLE_NRAD, LIGHT, LIGHT_YEAR, unsure } from '../world/heavens';
  import { LINE } from '../world/stops';
  import { delay, distance, lineDistance, speed, within } from '../world/say';
  import { PLACES } from '../voyage/places';
  import { thumb } from '../voyage/hands';
  import { ICON_CLOSE, ICON_HELP } from './shared/icons';
  import Places from './Places.svelte';

  const names: Record<string, string> = {
    earth: 'Earth', moon: 'The Moon', mars: 'Mars', jupiter: 'Jupiter',
    saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune',
  };
  const up = $derived(w.riding && ['out', 'line', 'place'].includes(w.scene));
  const out = $derived(up && w.scene === 'out');
  const picture = $derived(PLACES.find(p => p.id === (w.front ?? w.near)));
  const title = $derived(out ? names[w.by ?? ''] : w.scene === 'place' || w.front ? picture?.name : '');
  const fadeMs = w.still ? 0 : 400;

  let km = $state(0), kms = $state(0);
  const lightTime = $derived(km / LIGHT);
  const reply = $derived(delay(2 * lightTime));
  const stats = $derived([
    { label: out ? 'Tour speed' : 'From Earth', value: out ? speed(kms) : distance(km) },
    { label: 'Signal delay', value: delay(lightTime) },
    { label: 'Lateral error', value: within(unsure(km)) },
  ]);

  // Read the renderer without making every frame a reactive UI update.
  $effect(() => {
    if (!up) return;
    let raf = 0, last = -Infinity;
    function sample(now: number) {
      raf = requestAnimationFrame(sample);
      if (document.hidden || now - last < 80) return;
      last = now;
      const reading = w.out?.now;
      if (w.scene === 'out' && reading) {
        km = reading.km;
        kms = reading.speed;
      } else if (w.scene === 'line' && w.line) {
        km = lineDistance(w.line.along, reading?.km || LINE[0].ly * LIGHT_YEAR);
      } else if (w.scene === 'place') {
        const p = LINE.find(p => p.id === w.near);
        if (p) km = p.ly * LIGHT_YEAR;
      }
    }
    sample(performance.now());
    return () => cancelAnimationFrame(raf);
  });

  let stirred = $state(false), details = $state(false), steering = $state(false);
  let calm = 0;
  function stir() {
    if (!up) return;
    stirred = true;
    clearTimeout(calm);
    calm = window.setTimeout(() => stirred = false, 3600);
  }
  const controls = $derived(stirred || details || steering);
  const keys = new Set<string>();
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
    KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, 1], KeyS: [0, -1],
  };
  let hold: { id: number; x: number; y: number } | null = null;
  let stick = { x: 0, y: 0 };
  function steer() {
    let { x, y } = stick;
    for (const k of keys) {
      const d = directions[k];
      if (d) { x += d[0]; y += d[1]; }
    }
    const magnitude = Math.max(1, Math.hypot(x, y));
    const boost = keys.has('Space');
    steering = !!(x || y || boost);
    if (w.out) w.out.steer = { x: x / magnitude, y: y / magnitude, boost };
  }
  function release() {
    keys.clear();
    hold = null;
    stick = { x: 0, y: 0 };
    steer();
    w.out?.lean(0, 0);
  }
  $effect(() => {
    if (up) {
      stir();
      return () => { clearTimeout(calm); stirred = details = false; release(); };
    }
  });
  $effect(() => { if (!out) release(); });

  function down(e: PointerEvent) {
    details = false;
    if (!out || hold || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    hold = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function move(e: PointerEvent) {
    if (!out) return;
    if (hold?.id === e.pointerId) {
      stick = thumb(e.clientX - hold.x, e.clientY - hold.y, innerWidth, innerHeight);
      steer();
    } else if (!hold && e.pointerType === 'mouse') {
      w.out?.lean(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1);
    }
  }
  function end(e: PointerEvent) {
    if (hold?.id !== e.pointerId) return;
    hold = null;
    stick = { x: 0, y: 0 };
    steer();
  }
  function exit() {
    if (w.scene === 'line') w.go({ stop: 'deep', near: w.near });
    else w.go({ stop: 'earth' });
  }
  function key(e: KeyboardEvent) {
    if (!up || e.metaKey || e.altKey || e.ctrlKey) return;
    if (e.type === 'keydown') stir();
    if (e.key === 'Escape' && details) {
      e.preventDefault(); e.stopImmediatePropagation(); details = false; return;
    }
    if (w.scene === 'place') return;
    // The hidden tracker must not receive its keyboard shortcuts during flight.
    if (e.key.length === 1 && e.code !== 'Space' && !(e.code in directions)) {
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === 'Escape' && e.type === 'keydown') {
      e.preventDefault(); e.stopImmediatePropagation(); exit(); return;
    }
    if (!out || (!(e.code in directions) && e.code !== 'Space')) return;
    if (e.type === 'keyup') keys.delete(e.code);
    else if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
    else keys.add(e.code);
    e.preventDefault();
    e.stopImmediatePropagation();
    steer();
  }
</script>

<svelte:window onkeydowncapture={key} onkeyupcapture={key} onblur={release}
  onpointermove={stir} onpointerdown={stir} onfocusin={stir} />

{#if up}
  {#if w.scene !== 'place'}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="hands" class:shown={controls} data-world onpointerdown={down} onpointermove={move}
      onpointerup={end} onpointercancel={end} onlostpointercapture={end}></div>
  {/if}
  <div class="flight pl" data-world in:fade={{ duration: fadeMs }} out:fade={{ duration: w.still ? 0 : 140 }}>
    {#key title}
      {#if title}
        <h1 class:long={title.length > 9} in:fade={{ duration: fadeMs * 2 }} out:fade={{ duration: fadeMs }}>{title}</h1>
      {/if}
    {/key}
    <dl>
      {#each stats as stat}
        <div><dt>{stat.label}</dt><dd><b>{stat.value.n}</b> <span>{stat.value.u}</span></dd></div>
      {/each}
    </dl>
    <div class="tools" class:shown={controls}>
      {#if w.scene !== 'place'}
        <button aria-label="End flight" title="End flight" onclick={exit}>{@html ICON_CLOSE}</button>
        <span>{steering ? 'Steering' : 'Autopilot'}{#if out && !steering}<small>Drag to steer</small>{/if}</span>
      {/if}
      <button aria-label="Navigation details" title="Navigation details" aria-expanded={details}
        onclick={() => details = !details}>{@html ICON_HELP}</button>
    </div>
    {#if details}
      <aside transition:fade={{ duration: fadeMs / 2 }}>
        <p>At this distance, a radio message from Earth and an immediate reply would take about <strong>{reply.n} {reply.u}</strong>.</p>
        <p>Even a tiny pointing error grows with distance. The ± figure shows the sideways uncertainty for an angle of {ANGLE_NRAD} billionths of a radian, with a 1 m minimum.</p>
        <p>This tour speeds up time. The readings are estimates for the simulation.</p>
      </aside>
    {/if}
  </div>
{/if}
<Places stirred={controls && !details} />

<style>
  .hands { position: fixed; inset: 0; z-index: 3; touch-action: none; cursor: none; }
  .hands.shown { cursor: grab; }
  .hands:active { cursor: grabbing; }
  .flight {
    --side: clamp(22px, 2.8vw, 40px);
    --foot: calc(var(--side) + env(safe-area-inset-bottom, 0px));
    --left: calc(var(--side) + env(safe-area-inset-left, 0px));
    --right: calc(var(--side) + env(safe-area-inset-right, 0px));
    --top: calc(12px + env(safe-area-inset-top, 0px));
    position: fixed; inset: auto 0 0; z-index: 3001; pointer-events: none !important;
    color: #fff; -webkit-font-smoothing: antialiased; user-select: none; -webkit-user-select: none;
    padding: min(26vh, 210px) var(--right) var(--foot) var(--left);
    font: 400 16px/1.4 'Geist', ui-sans-serif, system-ui, sans-serif;
    background: linear-gradient(transparent, rgb(0 0 0 / 0.6));
    text-shadow: 0 1px 10px #0009;
  }
  .flight h1 { position: absolute; bottom: var(--foot); margin: 0; max-width: calc(100% - 550px); text-wrap: balance; }
  .flight h1.long { font-size: clamp(42px, 5.3vw, 90px); line-height: 0.98; }
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); width: min(100%, 458px); gap: 12px; margin: 0 0 4px auto; }
  dt { font-size: 13px; color: rgb(255 255 255 / 0.74); }
  dd { margin: 4px 0 0; font-variant-numeric: tabular-nums; white-space: nowrap; }
  dd b { font-size: 23px; font-weight: 600; letter-spacing: -0.03em; line-height: 1.2; }
  dd span { font-size: 13px; color: rgb(255 255 255 / 0.85); }
  .tools { position: fixed; inset: var(--top) calc(var(--right) - 12px) auto calc(var(--left) - 12px); display: flex; align-items: center; gap: 8px; opacity: 0; transition: opacity 350ms; }
  .tools.shown, .tools:has(:focus-visible) { opacity: 1; }
  .tools span { font-size: 14px; font-weight: 500; text-shadow: 0 1px 5px #000; }
  .tools small { display: block; font-size: 12px; font-weight: 400; opacity: 0.8; }
  button { display: grid; place-items: center; width: 48px; height: 48px; color: inherit; border: none; background: none; cursor: pointer; }
  .shown button, .tools:has(:focus-visible) button { pointer-events: auto; }
  button:focus-visible { outline: 2px solid white; border-radius: 50%; }
  button :global(svg) { width: 22px; height: 22px; filter: drop-shadow(0 1px 4px #000); }
  button:last-child { margin-left: auto; }
  aside { position: fixed; top: calc(var(--top) + 52px); right: var(--right); width: min(330px, calc(100vw - var(--left) - var(--right)));
    box-sizing: border-box; padding: 18px 20px; border-radius: 20px; background: rgb(12 14 19 / 0.82); backdrop-filter: blur(20px); pointer-events: auto; font-size: 14px; line-height: 1.45; }
  p { margin: 0; }
  p + p { margin-top: 12px; color: #fffc; }
  @media (max-width: 960px), (max-aspect-ratio: 1/1) {
    .flight h1, .flight h1.long { max-width: 90%; bottom: calc(var(--foot) + 74px); font-size: clamp(44px, min(14vw, 10vh), 100px); }
    .flight h1.long { font-size: clamp(36px, min(11.5vw, 8vh), 74px); }
    dl { margin: 0; }
  }
  @media (max-width: 540px) {
    .flight { --side: clamp(14px, 5vw, 22px); }
    .flight h1, .flight h1.long { bottom: calc(var(--foot) + 90px); }
    dl { gap: 8px; }
    dt, dd span { font-size: clamp(11px, 3.2vw, 13px); }
    dd b { display: block; font-size: 20px; }
  }
  @media (max-height: 500px) and (min-width: 560px) {
    .flight { --side: 16px; }
    .flight h1, .flight h1.long { bottom: var(--foot); max-width: calc(100% - 390px); font-size: clamp(30px, 5.4vw, 50px); }
    dl { width: 334px; margin-left: auto; }
    dd b { display: block; font-size: 19px; }
    dt, dd span { font-size: 12px; }
    aside { right: calc(var(--right) + 46px); max-height: calc(100dvh - var(--top) - 68px); overflow: auto; }
  }
  @media (prefers-reduced-motion: reduce) { .tools { transition: none; } }
</style>
