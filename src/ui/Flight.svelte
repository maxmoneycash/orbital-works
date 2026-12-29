<!-- The same instruments follow Starship from Earth into the photographs.
     The tour runs unattended. The strip and controls return on input. -->
<script lang="ts">
  import { file } from '../voyage/load';
  import { fade } from 'svelte/transition';
  import { worldStore as w } from '../stores/world.svelte';
  import { ANGLE_NRAD, LIGHT, LIGHT_YEAR, unsure } from '../world/heavens';
  import { LINE } from '../world/stops';
  import { delay, distance, lineDistance, speed, within } from '../world/say';
  import { PLACES } from '../voyage/places';
  import { HeldControls, drag, thumb, type Drag } from '../voyage/hands';
  import FlightStick from './FlightStick.svelte';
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
  let target = $state(''), remaining = $state(0);
  const ahead = $derived(distance(remaining));
  const nextName = $derived(names[target] ?? PLACES.find(p => p.id === target)?.name);
  const thumbnail = $derived(names[target] ? `/textures/${target}/thumb.webp` : file(target + '/card.webp'));
  let angle = $state(ANGLE_NRAD);
  const reach = $derived(distance(km));
  const lateral = $derived(within(unsure(km, angle)));
  const lightTime = $derived(km / LIGHT);
  const reply = $derived(delay(2 * lightTime));
  const stats = $derived([
    { label: out ? 'Tour speed' : 'From Earth', value: out ? speed(kms) : reach },
    { label: 'Signal delay', value: delay(lightTime) },
    { label: 'Lateral error', value: lateral },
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
        const next = w.out?.next;
        target = next?.id ?? LINE[0].id;
        remaining = next?.km ?? LINE[0].ly * LIGHT_YEAR;
      } else if (w.scene === 'line' && w.line) {
        const along = w.line.along;
        km = lineDistance(along, reading?.km || LINE[0].ly * LIGHT_YEAR);
        const next = LINE[Math.floor(along) + 1];
        target = next?.id ?? '';
        // The photos are ordered by distance from Earth, not aligned in space.
        remaining = next ? next.ly * LIGHT_YEAR : 0;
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
    if (!document.hidden) calm = window.setTimeout(() => stirred = false, 3600);
  }
  const controls = $derived(stirred || details || steering);
  const input = new HeldControls();
  const { keys, fingers } = input;
  let detailButton = $state<HTMLButtonElement>();
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
    KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, 1], KeyS: [0, -1],
  };
  let stick = $state.raw<Drag | null>(null);
  let boosted = $state(false), touch = $state(false);
  function steer() {
    let { x, y } = stick ? thumb(stick.dx, stick.dy, innerWidth, innerHeight) : { x: 0, y: 0 };
    for (const k of keys) {
      const d = directions[k];
      if (d) { x += d[0]; y += d[1]; }
    }
    const magnitude = Math.max(1, Math.hypot(x, y));
    const boost = input.boosting;
    boosted = boost;
    steering = !!(x || y || boost);
    if (w.out) w.out.steer = { x: x / magnitude, y: y / magnitude, boost };
  }
  function release() {
    if (fingers.size || keys.size) stir();
    input.clear();
    stick = null;
    steer();
    w.out?.lean(0, 0);
  }
  function resize() {
    // A thumb's origin belongs to the previous viewport. Keys still work.
    if (!fingers.size) return;
    input.clearPointers();
    stick = null;
    steer();
    stir();
  }
  function visibility() {
    if (document.hidden) { release(); clearTimeout(calm); }
    else if (stirred) stir();
  }
  $effect(() => {
    if (up) {
      stir();
      return () => { release(); clearTimeout(calm); stirred = details = false; angle = ANGLE_NRAD; };
    }
  });
  // Fly Starship can spend a few seconds preparing over the tracker.
  // Out.enter centres the ship before handing it the keys still held.
  const preparing = $derived(w.riding && w.scene === 'space');
  $effect(() => {
    if (w.graphicsLost || (!out && !preparing)) release();
    else if (out && keys.size) steer();
  });

  function down(e: PointerEvent) {
    details = false;
    if (!out || w.graphicsLost || e.button !== 0 || !input.capture(e)) return;
    touch = e.pointerType !== 'mouse';
    w.out?.lean(0, 0);
    track(e);
  }
  function track(e: PointerEvent) {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stick = drag(fingers, stick);
    steer();
  }
  function move(e: PointerEvent) {
    if (!out || w.graphicsLost) return;
    if (fingers.has(e.pointerId)) track(e);
    else if (!fingers.size && e.pointerType === 'mouse' && !e.buttons) {
      w.out?.lean(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1);
    }
  }
  function end(e: PointerEvent) {
    if (!input.lift(e.pointerId)) return;
    stick = drag(fingers, stick);
    steer();
    // A steady turn can outlast the timer. Leave time to choose a stop.
    stir();
  }
  function toggleDetails(e: MouseEvent) {
    details = !details;
    if (details) release();
    // A pointer click leaves focus on a button even after the controls fade.
    // Keep keyboard activation accessible and give Space back to the pilot.
    if (e.detail > 0 && e.currentTarget instanceof HTMLButtonElement) e.currentTarget.blur();
  }
  function exit() {
    if (preparing) w.rest();
    else if (w.scene === 'line') w.go({ stop: 'deep', near: w.line?.nearestId ?? w.near });
    else w.go({ stop: 'earth' });
  }
  function key(e: KeyboardEvent) {
    if (!up && !preparing) return;
    // Releasing a direction while a modifier is held must still centre the ship.
    if (e.type === 'keyup' && keys.delete(e.code)) {
      if (out) steer();
      stir();
      e.stopImmediatePropagation();
      return;
    }
    if (e.type !== 'keydown' || (w.graphicsLost && w.scene !== 'place')) return;
    // The tracker is still visible. Leave its focused controls alone.
    if (preparing && (e.target !== document.body || e.defaultPrevented)) return;
    stir();
    if (e.key === 'Escape' && details) {
      e.preventDefault();
      e.stopImmediatePropagation();
      details = false;
      detailButton?.focus({ preventScroll: true });
      return;
    }
    if (details && e.target instanceof HTMLInputElement) {
      // Native slider keys must not turn the ship or change the destination.
      e.stopImmediatePropagation();
      return;
    }
    if (w.scene === 'place') return;
    // During a tour the underlying tracker must not see even modified
    // shortcuts or Space between photographs. Keep native button activation.
    e.stopImmediatePropagation();
    if (e.metaKey || e.altKey || e.ctrlKey || e.isComposing) return;
    if (e.key === 'Escape' || (w.scene === 'line' && e.code === 'KeyZ')) {
      e.preventDefault();
      if (!e.repeat) exit();
      return;
    }
    if ((!out && !preparing) || (!(e.code in directions) && e.code !== 'Space')) return;
    if (e.code === 'Space' && (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)) return;
    e.preventDefault();
    input.press(e);
    if (out) steer();
  }
</script>

<svelte:document onvisibilitychange={visibility} />
<svelte:window onkeydowncapture={key} onkeyupcapture={key} onblur={release} onpagehide={release} onresize={resize}
  onpointermove={stir} onpointerdown={stir} onfocusin={stir} />

{#if up}
  {#if w.scene !== 'place'}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="hands" class:shown={controls} data-world onwheel={stir} onpointerdown={down} onpointermove={move}
      onpointerup={end} onpointercancel={end} onlostpointercapture={end}>
      {#if stick}<FlightStick {stick} />{/if}
    </div>
  {/if}
  <div class="flight pl" data-world in:fade={{ duration: fadeMs }} out:fade={{ duration: w.still ? 0 : 140 }}>
    <div class="where">
      {#key title}
        {#if title}
          <h1 class:long={title.length > 9} in:fade={{ duration: fadeMs, delay: fadeMs / 2 }} out:fade={{ duration: fadeMs / 2 }}>{title}</h1>
        {:else if nextName && remaining > 0}
          <div class="ahead" in:fade={{ duration: fadeMs, delay: fadeMs / 2 }} out:fade={{ duration: fadeMs / 2 }}>
            <img src={thumbnail} alt="" width="40" height="40" />
            <div>{nextName}<small>{ahead.n} {ahead.u} {names[target] ? 'ahead' : 'from Earth'}</small></div>
          </div>
        {/if}
      {/key}
    </div>
    <dl>
      {#each stats as stat}
        <div><dt>{stat.label}</dt><dd><b>{stat.value.n}</b> <span>{stat.value.u}</span></dd></div>
      {/each}
    </dl>
    <div class="tools" class:shown={controls} class:deep={w.stop === 'deep'}>
      {#if w.scene !== 'place'}
        <button aria-label="End flight" title="End flight" onclick={exit}>{@html ICON_CLOSE}</button>
        <span>{boosted ? 'Boost' : steering ? 'Steering' : 'Autopilot'}
          {#if out && !boosted}
            <small>{!steering ? 'Drag to steer' : touch && stick ? 'Second finger to boost' : 'Hold Space to boost'}</small>
          {/if}
        </span>
      {/if}
      <button bind:this={detailButton} aria-label="Navigation details" title="Navigation details" aria-expanded={details}
        onclick={toggleDetails}>{@html ICON_HELP}</button>
    </div>
    {#if details}
      {@const span = angle * 2.7}
      <aside aria-label="Navigation details" transition:fade={{ duration: fadeMs / 2 }}>
        <p>Send your position to Earth, <strong>{reach.n} {reach.u}</strong> away. A reply would take about <strong>{reply.n} {reply.u}</strong>.</p>
        <div class="diagram">
          <img src="/textures/earth/thumb.webp" alt="" width="30" height="30" />
          <svg viewBox="0 0 150 64" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="beam">
                <stop stop-color="white" stop-opacity=".03"/>
                <stop offset="1" stop-color="white" stop-opacity=".21"/>
              </linearGradient>
            </defs>
            <path d={`M0 32L144 ${32 - span}V${32 + span}Z`} fill="url(#beam)" />
            <path d="M0 32H144" stroke="white" stroke-opacity=".56" stroke-dasharray="2 3"/>
            <path d={`M140 ${32 - span}h8m-4 0v${span * 2}m-4 0h8`} stroke="white" stroke-opacity=".85" fill="none"/>
            <circle cx="144" cy="32" r="2" fill="white"/>
          </svg>
          <div>Lateral error<strong>{lateral.n} {lateral.u}</strong></div>
        </div>
        <label for="pointing">Pointing error <strong>{angle} nrad</strong></label>
        <input id="pointing" aria-label="Pointing error" type="range" min="1" max="10" step="1" bind:value={angle}
          aria-valuetext={`${angle} ${angle === 1 ? 'nanoradian' : 'nanoradians'}, ${lateral.n} ${lateral.u} lateral error`} />
        <p class="note">1 nrad is a billionth of a radian. The angle is magnified and time is compressed. The smallest error shown is 1 m.</p>
      </aside>
    {/if}
  </div>
{/if}
<Places stirred={controls && !details && !steering} />

<style>
  .hands { position: fixed; inset: 0; z-index: 3; overflow: hidden; touch-action: none; cursor: none; }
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
  .where { position: absolute; bottom: var(--foot); left: var(--left); width: calc(100% - 550px); }
  .where > * { position: absolute; bottom: 0; margin: 0; }
  .flight h1 { text-wrap: balance; }
  .ahead { display: flex; align-items: center; gap: 13px; font-weight: 500; font-size: 18px; line-height: 1.25; }
  .ahead img { object-fit: cover; border-radius: 50%; }
  .ahead small { display: block; margin-top: 3px; font-size: 13px; font-weight: 400; color: #fffc; font-variant-numeric: tabular-nums; }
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
  aside { max-height: calc(100dvh - var(--top) - 166px); overflow: auto; overscroll-behavior: contain; }
  .diagram { display: flex; align-items: center; gap: 10px; margin: 10px 0 14px; }
  .diagram img { width: 30px; height: 30px; object-fit: cover; border-radius: 50%; }
  .diagram svg { flex: 1; height: 64px; min-width: 0; }
  .diagram div, .note { font-size: 12.5px; color: #fffc; }
  .diagram strong { display: block; color: white; font-size: 15px; }
  aside strong { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  aside label { display: flex; justify-content: space-between; }
  aside input { display: block; width: 100%; height: 44px; margin: 0 0 3px; accent-color: white; cursor: pointer; touch-action: pan-y; }
  aside input:focus-visible { outline: 2px solid white; outline-offset: -5px; border-radius: 12px; }
  @media (max-width: 960px), (max-aspect-ratio: 1/1) {
    .where { width: calc(100% - var(--left) - var(--right)); bottom: calc(var(--foot) + 74px); }
    .flight h1, .flight h1.long { font-size: clamp(44px, min(14vw, 10vh), 100px); }
    .flight h1.long { font-size: clamp(36px, min(11.5vw, 8vh), 74px); }
    dl { margin: 0; }
  }
  @media (max-width: 540px) {
    .flight { --side: clamp(14px, 5vw, 22px); }
    .where { bottom: calc(var(--foot) + 90px); }
    dl { gap: 8px; }
    dt, dd span { font-size: clamp(11px, 3.2vw, 13px); }
    dd b { display: block; font-size: 20px; }
  }
  @media (max-height: 500px) and (min-width: 560px) {
    .flight { --side: 16px; --stats: clamp(300px, 53vw, 334px); }
    .where { bottom: var(--foot); width: calc(100% - var(--left) - var(--right) - var(--stats) - 16px); }
    .ahead { gap: 8px; font-size: 16px; }
    .ahead small { font-size: 12px; }
    .ahead img { width: 30px; height: 30px; }
    .flight h1, .flight h1.long { font-size: clamp(30px, 5.4vw, 50px); }
    dl { width: var(--stats); margin-left: auto; }
    dd b { display: block; font-size: 19px; }
    dt, dd span { font-size: 12px; }
    aside {
      top: calc(var(--top) + 48px); max-height: calc(100dvh - var(--top) - var(--foot) - 126px);
      width: min(496px, calc(100vw - var(--left) - var(--right))); padding: 10px 16px;
      display: grid; grid-template-columns: 1fr 1fr; column-gap: 18px; font-size: 13px;
      grid-template-areas: "message graphic" "hint label" "hint control";
    }
    aside > p:first-child { grid-area: message; margin-bottom: 8px; }
    aside .note { grid-area: hint; font-size: 12px; }
    .diagram { grid-area: graphic; margin: 0; }
    .diagram svg { height: 52px; }
    aside label { grid-area: label; align-self: end; }
    aside input { grid-area: control; margin: 0; }
  }
  /* Leave the navigation strip clear of both the title and instruments. */
  @media (min-height: 421px) and (max-height: 620px) and (max-width: 559px) {
    .where { width: calc(100% - var(--left) - var(--right) - 44px); }
  }
  @media (max-height: 420px) {
    .flight { --right: calc(62px + env(safe-area-inset-right, 0px)); }
  }
  /* When details occupy the space above the readouts, move the title
     out of view with the strip rather than leaving half a line behind. */
  @media (max-width: 559px) and (max-height: 600px),
         (max-width: 960px) and (min-height: 501px) and (max-height: 600px) {
    .where { transition: opacity 200ms; }
    .flight:has(aside) .where { opacity: 0; }
  }
  /* Leave room for the deep-space stops on phones with a top inset. */
  @media (min-height: 725px) and (max-height: 1024px) {
    .tools.deep { right: calc(68px + env(safe-area-inset-right, 0px)); }
  }
  @media (prefers-reduced-motion: reduce) { .tools { transition: none; } }
</style>
