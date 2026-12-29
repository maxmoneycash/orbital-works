<!--
  The two things that are on screen everywhere: the strip of places down the
  side, and the name of the one you are at with what there is to do there. The
  strip and the pad's own words are drawn by index.html, so they are up before
  any code; this moves the ring along as the view moves (src/stores/world.svelte.ts)
  and says the names of the rest. Both step aside while something is being flown.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { worldStore } from '../stores/world.svelte';
  import { gameStore } from '../stores/game.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { voyageStore } from '../stores/voyage.svelte';
  import { line, STOPS, visitTitle } from '../world/stops';
  import { PLACES } from '../voyage/places';
  import { file } from '../voyage/load';
  import { clock } from '../voyage/lap';
  import { ICON_STARSHIP } from './shared/icons';

  const svg = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IN = svg('<path d="M3 8h10M9 4l4 4-4 4"/>'), LAND = svg('<path d="M8 1.500v7.300M5 6l3 3 3-3M2.500 13.500h11"/>');
  /** She flies by herself (Flight.svelte says what there is to say), and somebody has just moved. */
  let { stirred = false }: { stirred?: boolean } = $props();
  const w = worldStore, still = w.still;

  /** Somewhere else has the screen to itself: a flight, a story, the tracker's own sheets on a phone. */
  const away = $derived(w.busy || (w.riding && !stirred) || uiStore.romanStoryActive || (w.stop === 'earth' && uiStore.mobileSheetVisible));
  // The Moon base, pad and individual photographs have their own canvases.
  const interrupted = $derived(w.graphicsLost && (w.scene === 'space' || w.scene === 'out' || w.scene === 'line'));
  let recovery = $state<HTMLDialogElement>();
  let restoring = $state(false), canReload = $state(false);
  $effect(() => {
    const dialog = recovery;
    if (!interrupted || !dialog) { restoring = canReload = false; return; }
    // Keep keyboard focus off the covered controls. Close while the dialog
    // is still mounted so the browser can return focus to the same photo.
    dialog.showModal();
    const notice = setTimeout(() => { restoring = true; }, 600);
    const offer = setTimeout(() => { canReload = true; }, 8000);
    return () => { clearTimeout(notice); clearTimeout(offer); dialog.close(); };
  });
  const pictures = $derived(line(w.people));
  const deep = $derived(w.stop === 'deep');
  /** The picture whose name is up. */
  const near = $derived(PLACES.find((p) => p.id === (w.front ?? w.near)) ?? null);
  const title = $derived(w.stop === 'pad' ? null : deep ? (w.scene === 'line' ? near?.name : 'Deep space') : STOPS.find((s) => s.id === w.stop)!.name);
  /** Earth's name goes once it has been read: there is a whole tracker there. */
  let said = $state(false), sayer = 0;
  $effect(() => { void w.stop; void w.going; said = false; clearTimeout(sayer); if (!w.going && w.stop === 'earth') sayer = window.setTimeout(() => (said = true), 1400); });
  const words = $derived(!away && !w.riding && w.scene !== 'out' && !!title && w.scene !== 'place' && w.scene !== 'pad' && !(w.stop === 'earth' && said) && !(w.stop === 'earth' && uiStore.isMobile && !w.going));
  /** What can be done here now. */
  const missingBase = $derived(w.stop === 'moon' && w.scene === 'space' && w.baseless);
  const here = $derived(!w.going && (missingBase || (w.stop === 'moon' && w.scene === 'base') || (w.stop === 'roman' && w.scene === 'space') || (deep && w.scene === 'line')));
  const missingPath = $derived(w.stop === 'roman' && uiStore.romanPath === 'failed');
  const waitingForRoman = $derived(words && here && w.stop === 'roman' && !missingPath && uiStore.romanModel === 'loading');
  const waitingForLanding = $derived(words && here && w.scene === 'base' && w.landingLoad === 'loading');
  const missingLanding = $derived(w.scene === 'base' && w.landingLoad === 'failed');
  const missingRoman = $derived(w.stop === 'roman' && uiStore.romanModel === 'failed');

  function on() { if (deep && near) w.go({ stop: 'deep', at: near.id, people: w.people }); else if (w.stop === 'moon') w.go({ stop: 'moon', at: 'land' }); else if (w.stop === 'roman') w.go({ stop: 'roman', at: 'story' }); }

  // ── The strip, out of index.html ──
  let strip: HTMLElement | null = $state(null);
  onMount(() => { strip = document.getElementById('strip'); });
  // The address changes at takeoff, at handoffs on autopilot, and when
  // Command opens or closes without moving the camera.
  $effect(() => {
    void w.stop; void w.going; void w.scene; void w.riding;
    void w.busy; void uiStore.romanStoryActive; void gameStore.phase;
    const next = visitTitle(location.pathname, location.search);
    if (document.title !== next) document.title = next;
  });
  $effect(() => {
    if (!w.missingPicture || !here) return;
    const timer = setTimeout(() => w.missingPicture = false, 6000);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    if (!strip) return; strip.classList.toggle('off', away); document.documentElement.dataset.at = w.stop;
    for (const a of strip.querySelectorAll<HTMLElement>('a[data-go]')) if (a.dataset.go === w.stop) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current');
  });
  $effect(() => { strip?.style.setProperty('--k', Math.min(4, w.k).toFixed(3)); });
  /** Which of the pictures the view is at, along the ones there are now. */
  const at = $derived(deep ? pictures.findIndex((p) => p.id === (w.front ?? w.near)) : -1);

  // ── Hands, among the pictures: a wheel, a finger or the arrow keys go along them; pointing at one leans round it ──
  let hands: HTMLDivElement | undefined = $state(), hot = $state(false);
  // We can change course on the way to a gallery stop, even before the
  // camera attaches. Leave a dive into a photo or a departure alone.
  const browse = () => deep && w.scene === 'line' && !w.riding && !away && !w.graphicsLost
    && (!w.going || (!!w.galleryGoal?.near && !w.galleryGoal.at));
  const first = () => (w.galleryGoal?.near ?? w.near) === pictures[0]?.id;
  // Swiping along a gallery changes this visit, never the Back stack.
  $effect(() => {
    if (!browse() || w.going || !w.front || history.state?.gallery === w.front) return;
    history.replaceState({ ...history.state, gallery: w.front }, '');
  });
  let from = { x: 0, y: 0, t: 0, far: 0, id: -1, loading: false }, lastY = 0, lastT = 0, speed = 0;
  let spun = -Infinity, direction = 0, spin = 0, lastWheel = 0;
  const the = () => w.line as unknown as import('../world/line').Line | null;
  function wheel(e: WheelEvent) {
    e.preventDefault();
    if (!browse()) return;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { spin = 0; return; }
    const d = (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1) * e.deltaY;
    if (!d) return;
    if (e.ctrlKey) { if (d < -4 && !w.going) on(); return; }
    const now = e.timeStamp, by = d > 0 ? 1 : -1;
    // Debounce the tail of one wheel notch, never a reversal.
    if (direction === by && now - spun < 260) return;
    if (Math.abs(d) < 80) {
      if (now - lastWheel > 220 || spin * d < 0) spin = 0;
      const l = the();
      if (l && !w.going && !w.still && !spin) {
        l.nudge(d * 0.0024);
        if (l.lag < -0.55) home();
        return;
      }
      // While loading or in reduced motion, turn the same trackpad push
      // into one step. Keep the larger overscroll needed to go home.
      lastWheel = now;
      spin += d * 0.0024;
      if (Math.abs(spin) <= (by < 0 && first() ? 0.55 : 0.15)) return;
    }
    spin = 0;
    direction = by;
    spun = now;
    step(by);
  }
  function home() { w.go({ stop: 'earth' }); }
  function step(by: 1 | -1, target?: EventTarget | null) {
    // A key or wheel notch supersedes even a swipe held through startup.
    cancelDrag();
    // Tabbing can put the focus label ahead of the camera. Navigate from
    // that thumbnail, keeping the next Enter on the picture it names.
    if (target instanceof HTMLButtonElement && target.dataset.picture) {
      const next = by > 0 ? target.nextElementSibling : target.previousElementSibling;
      if (next instanceof HTMLButtonElement && next.dataset.picture) {
        next.focus({ preventScroll: true });
        w.go({ stop: 'deep', near: next.dataset.picture, people: w.people });
      }
      return;
    }
    // A loading camera can still be at Earth or passing a different photo.
    // Follow the last request until the gallery is in the visitor's hands.
    const requested = w.galleryGoal?.near ?? (!w.line ? w.near : undefined);
    const id = requested ? pictures[pictures.findIndex(p => p.id === requested) + by]?.id : the()?.next(by);
    if (id) w.go({ stop: 'deep', near: id, people: w.people });
    else if (by < 0) home();
  }
  function cancelDrag() {
    hot = false;
    spin = 0;
    if (from.id < 0) return;
    const id = from.id;
    from.id = -1;
    if (hands?.hasPointerCapture(id)) hands.releasePointerCapture(id);
    const l = the();
    l?.look(0, 0);
    // Settle back at the start, even if a drag crossed another picture.
    if (!from.loading && !w.still && from.far >= 8) l?.release(0, true);
  }
  $effect(() => {
    if (!browse()) { direction = 0; cancelDrag(); }
    else if (w.going && !from.loading) cancelDrag();
  });

  function down(e: PointerEvent) {
    if (!browse() || e.button !== 0) return;
    // A second finger cancels the single-finger gesture, even when the
    // first never moves. Neither release should fly into the picture.
    if (from.id >= 0 || e.isPrimary === false) { cancelDrag(); return; }
    try { hands!.setPointerCapture(e.pointerId); }
    catch { return; } // The contact ended before the page could capture it.
    from = { x: e.clientX, y: e.clientY, t: e.timeStamp, far: 0, id: e.pointerId, loading: w.going || !w.line };
    lastY = e.clientY;
    lastT = e.timeStamp;
    speed = 0;
  }
  const sideways = (e: PointerEvent) => Math.abs(e.clientX - from.x) > Math.abs(e.clientY - from.y);
  function move(e: PointerEvent) {
    if (!browse()) return;
    const l = the();
    if (l && !w.going && e.pointerType === 'mouse' && from.id < 0 && !e.buttons) { l.look((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1); const h = !!l.pick(e.clientX, e.clientY); if (h !== hot) hot = h; return; }
    if (e.pointerId !== from.id) return; const dy = e.clientY - lastY; from.far = Math.max(from.far, Math.hypot(e.clientX - from.x, e.clientY - from.y));
    if (from.far < 8) return;
    if (e.pointerType === 'mouse') { if (!w.going) l?.look(((e.clientX - from.x) / innerWidth) * 3, ((e.clientY - from.y) / innerHeight) * 3); return; }
    const live = l && !from.loading && !w.still;
    if (live) l.look(((e.clientX - from.x) / innerWidth) * 2.4, 0);
    if (sideways(e)) { speed = 0; return; }
    if (live) l.nudge(-dy / (innerHeight * 0.62), true);
    speed = speed * 0.5 + (-dy / Math.max(1, e.timeStamp - lastT)) * 0.5; lastY = e.clientY; lastT = e.timeStamp;
  }
  function up(e: PointerEvent) {
    if (e.pointerId !== from.id) return;
    if (e.type !== 'pointerup' || !browse()) { cancelDrag(); return; }
    if (e.pointerType !== 'mouse') {
      // A busy frame can coalesce the last part of a swipe, even its
      // reversal. Without any move event, require a full step of travel.
      const distance = Math.abs(e.clientY - from.y);
      if (from.far >= 8 && (sideways(e) || distance < 8)) { cancelDrag(); return; }
      if (Math.abs(e.clientY - lastY) >= 8 && (from.far >= 8 || distance > innerHeight * 0.62 * 0.15)) move(e);
    }
    from.id = -1;
    const flick = e.timeStamp - lastT > 90 ? 0 : speed * 2.2;
    // A swipe that started before the camera arrived stays a single
    // gesture even if the first frame appeared under the finger.
    if ((from.loading || w.still) && from.far >= 8) {
      if (e.pointerType === 'mouse' || sideways(e)) return;
      const d = (from.y - lastY) / (innerHeight * 0.62);
      if (Math.abs(flick) > 0.5) step(flick > 0 ? 1 : -1);
      else if (Math.abs(d) > (d < 0 && first() ? 0.25 : 0.15)) step(d > 0 ? 1 : -1);
      return;
    }
    const l = the();
    if (!l || w.going || from.loading) return;
    if (e.pointerType !== 'mouse') l.look(0, 0);
    if (from.far >= 8) { if (l.release(flick)) home(); return; }
    if (e.timeStamp - from.t > 600 || Math.hypot(e.clientX - from.x, e.clientY - from.y) >= 8) return;
    const id = l.pick(e.clientX, e.clientY); if (id) { if (id === w.near) on(); else w.go({ stop: 'deep', near: id, people: w.people }); }
  }
  function key(e: KeyboardEvent) {
    if (w.riding || w.scene !== 'line') return;
    e.stopImmediatePropagation();
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || away || w.graphicsLost || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (deep) {
      if (e.code === 'KeyZ' && !w.people && !w.going) {
        if (!e.repeat) void w.ride();
      } else if (/^(ArrowUp|ArrowRight|PageDown)$/.test(e.key)) step(1, e.target);
      else if (/^(ArrowDown|ArrowLeft|PageUp)$/.test(e.key)) step(-1, e.target);
      else if (e.key === 'Escape') {
        const pending = w.galleryGoal?.at;
        if (!e.repeat) {
          if (pending) w.go({ stop: 'deep', near: pending, people: w.people });
          else home();
        }
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)) {
        const goal = w.galleryGoal;
        if (!e.repeat && !goal?.at) {
          if (goal?.near) w.go({ stop: 'deep', at: goal.near, people: w.people });
          else if (!w.going) on();
        }
      } else return;
      e.preventDefault();
    }
  }
</script>

<svelte:document onvisibilitychange={() => { if (document.hidden) cancelDrag(); }} />
<svelte:window onkeydowncapture={key} onblur={cancelDrag} onresize={cancelDrag} onpagehide={cancelDrag} />

{#if w.scene === 'line' && !w.riding}
  {#if !w.going && !w.people && !away}
    <button class="pilot" data-world aria-keyshortcuts="Z" title="Fly on autopilot (Z)" onclick={() => void w.ride()}>
      {@html svg('<path d="M4 2.5 13 8 4 13.5Z" fill="currentColor" stroke="none"/>')}Autopilot
    </button>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="hands" class:hot data-world bind:this={hands} onwheel={wheel} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onlostpointercapture={up} onpointerleave={() => the()?.look(0, 0)}></div>
{/if}

{#if deep && !away}
  <!-- The pictures, each a little further: up from the strip. -->
  <nav class="further" class:riding={w.riding} data-world aria-label="Deep space" transition:fade={{ duration: still ? 0 : 400 }}>
    {#each pictures as p, i (p.id)}
      {@const name = PLACES.find((x) => x.id === p.id)?.name}
      <button class:now={at === i} data-picture={p.id} aria-label={name} aria-current={at === i ? 'location' : undefined}
        onclick={() => w.go({ stop: 'deep', at: w.scene === 'place' ? p.id : undefined, near: p.id, people: w.people })}>
        <i style="background-image: url('{file(p.id + '/card.webp')}')"></i><span>{name}</span>
      </button>
    {/each}
  </nav>
{/if}

{#if words}
  <div class="pl words" class:aboveNav={w.stop === 'earth' && uiStore.isMobile} data-world out:fade={{ duration: still ? 0 : 260 }}>
    <div>
      {#key title}<h1 in:fade={{ duration: still ? 0 : 520, delay: still ? 0 : 120 }}>{title}</h1>{/key}
      {#if deep && w.scene === 'line' && near}
        {#key near.id}
          <p class="caption" in:fade={{ duration: still ? 0 : 520, delay: still ? 0 : 200 }}>
            {near.far}
            {#if !w.people && voyageStore.best[near.id]}<b class={voyageStore.medal(near.id)}>{clock(voyageStore.best[near.id].t)}</b>{/if}
            <small>{near.credit}</small>
          </p>
        {/key}
      {/if}
      {#if here}
        {#if deep && w.missingPicture}<p role="status">That picture isn’t in this collection.</p>{/if}
        {#if missingBase}<p role="status">Couldn’t load the base.</p>{/if}
        {#if missingLanding}<p role="status">Couldn’t load the landing.</p>{/if}
        {#if missingPath}<p role="status">Couldn’t load Roman’s path.</p>
        {:else if missingRoman}<p role="status">Couldn’t load the telescope.</p>{/if}
        <div class="pl-acts" in:fade={{ duration: still ? 0 : 420, delay: still ? 0 : 160 }}>
          {#if missingBase}
            <button class="pl-go" onclick={() => w.go(w.at, false)}>Try again</button>
          {:else if missingPath}
            <button class="pl-go" onclick={() => uiStore.onRetryRoman?.()}>Try again</button>
          {:else if w.stop === 'moon'}
            <button class="pl-go" onclick={on} disabled={waitingForLanding}>{@html LAND}{missingLanding ? 'Try again' : 'Land'}</button>
            <button class="pl-glass" onclick={() => w.base?.open('explore')}>Explore</button>
          {:else if w.stop === 'roman'}
            <button class="pl-go" onclick={on}>{@html IN}Look inside</button>
            {#if missingRoman}<button class="pl-glass" onclick={() => uiStore.onRetryRoman?.()}>Try again</button>{/if}
          {:else}
            <button class="pl-go" onclick={on}>{@html ICON_STARSHIP}Fly in</button>
            <button class="pl-glass" onclick={() => w.go({ stop: 'deep', near: w.near, people: !w.people })}>{w.people ? 'All of them' : 'Found by people'}</button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}
<dialog class="restore" data-world aria-label="Graphics recovery" bind:this={recovery} oncancel={(e) => e.preventDefault()}>
  {#if restoring}<span role="status">Restoring the view…</span>{/if}
  {#if canReload}<button class="pl-go" onclick={() => location.reload()}>Reload page</button>{/if}
</dialog>
{#if !interrupted && (w.slow || waitingForRoman || waitingForLanding)}<i class="wait" data-world role="progressbar" aria-label="Loading" transition:fade={{ duration: still ? 0 : 250 }}></i>{/if}

<style>
  .restore[open] {
    position: fixed; inset: 0; margin: auto; border: none; display: grid; place-content: center; justify-items: center; gap: 16px;
    font: 500 16px/1.5 Geist, system-ui, sans-serif; color: white; text-shadow: 0 1px 6px black;
    background: #030405; color-scheme: dark;
  }
  .restore::backdrop { background: #030405; }
  .restore button { min-height: 44px; padding-inline: 22px; }
  .restore button:focus-visible { outline: 2px solid white; outline-offset: 4px; }
  .hands { position: fixed; inset: 0; z-index: 2; touch-action: none; }
  .hands.hot { cursor: pointer; }
  .pilot {
    position: fixed; z-index: 3001; top: calc(clamp(12px, 1.6vw, 24px) + env(safe-area-inset-top));
    left: calc(clamp(22px, 2.8vw, 40px) - 8px + env(safe-area-inset-left));
    display: flex; gap: 6px; align-items: center; min-height: 44px; padding: 0 8px;
    color: #fff; font: 500 14px/1.4 'Geist', ui-sans-serif, system-ui, sans-serif;
    border: none; background: transparent; text-shadow: 0 1px 6px #000; pointer-events: auto; cursor: pointer;
  }
  .pilot :global(svg) { width: 16px; height: 16px; filter: drop-shadow(0 1px 3px #000); }
  .pilot:focus-visible { outline: 2px solid currentColor; border-radius: 12px; }
  .pilot:hover { text-decoration: underline; text-underline-offset: 3px; }
  .words {
    --side: clamp(22px, 2.8vw, 40px);
    position: fixed; inset: auto 0 0 0; z-index: 3001; pointer-events: none !important; color: #fff; -webkit-font-smoothing: antialiased; user-select: none; -webkit-user-select: none;
    padding: 160px calc(var(--side) + env(safe-area-inset-right, 0px)) calc(var(--side) + env(safe-area-inset-bottom, 0px)) calc(var(--side) + env(safe-area-inset-left, 0px));
    font: 400 17px/1.4 'Geist', ui-sans-serif, system-ui, sans-serif; background: linear-gradient(0deg, rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0.16) 52%, rgba(0, 0, 0, 0));
  }
  .words.aboveNav { bottom: var(--mobile-nav-footprint); }
  .words > div { pointer-events: none; }
  .words :global(button) { pointer-events: auto; }
  h1 { margin: 0; text-wrap: balance; text-shadow: 0 0 40px rgba(0, 0, 0, 0.35); }
  p { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: clamp(14px, 1.6vw, 24px) 0 0; color: rgba(255, 255, 255, 0.72); text-shadow: 0 0 14px rgba(0, 0, 0, 0.7); }
  p b { font-weight: 500; font-variant-numeric: tabular-nums; color: var(--m); }
  .caption { align-items: baseline; }
  .caption small { font-size: 12px; text-wrap: balance; }
  @media (max-width: 760px) {
    .caption { margin-top: 10px; }
    .caption small { flex-basis: 100%; }
  }
  .gold { --m: #ffd977; } .silver { --m: #dfe6f2; } .bronze { --m: #e6a679; }

  .further { position: fixed; z-index: 3005; right: calc(16px + env(safe-area-inset-right, 0px)); bottom: calc(50% + 115px); display: flex; flex-direction: column-reverse; width: 44px; font: 500 14px/1 'Geist', ui-sans-serif, system-ui, sans-serif; color: #fff; -webkit-tap-highlight-color: transparent; }
  .further button { position: relative; display: grid; place-items: center; width: 44px; height: 28px; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  .further i { width: 15px; height: 15px; border-radius: 50%; background: center / 190% auto; opacity: 0.72; transition: transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.3s, box-shadow 0.3s; }
  .further .now i { opacity: 1; transform: scale(1.35); box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.95); }
  .further span { position: absolute; right: 42px; padding: 5px 4px; white-space: nowrap; text-shadow: 0 0 10px rgba(0, 0, 0, 0.9), 0 0 2px rgba(0, 0, 0, 0.6); opacity: 0; transform: translateX(6px); transition: opacity 0.2s, transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1); pointer-events: none; }
  .further button:focus-visible { outline: 2px solid #fff; outline-offset: -4px; border-radius: 14px; }
  .further button:focus-visible span { opacity: 1; transform: none; }
  @media (hover: hover) { .further button:hover i { transform: scale(1.7); opacity: 1; } .further button:hover span { opacity: 1; transform: none; } }

  .wait { position: fixed; z-index: 3004; left: 50%; bottom: calc(10px + env(safe-area-inset-bottom, 0px)); width: 140px; height: 2px; margin-left: -70px; border-radius: 1px; overflow: hidden; background: rgba(255, 255, 255, 0.18); pointer-events: none !important; }
  .wait::after { content: ''; position: absolute; inset: 0; border-radius: 1px; background: #fff; transform-origin: 0 0; animation: wait 1.5s cubic-bezier(0.5, 0, 0.3, 1) infinite; }
  @keyframes wait { 0% { transform: translateX(-100%) scaleX(0.4); } 100% { transform: translateX(100%) scaleX(0.6); } }

  @media (max-aspect-ratio: 1/1) { .words { background: linear-gradient(0deg, rgba(0, 0, 0, 0.7), rgba(0, 0, 0, 0.28) 48%, rgba(0, 0, 0, 0)); padding-bottom: calc(24px + env(safe-area-inset-bottom, 0px)); } h1 { font-size: clamp(50px, 15vw, 120px); } }
  @media (max-width: 767px) { .further { right: calc(6px + env(safe-area-inset-right, 0px)); } }
  @media (max-height: 905px) { .further.riding button { height: clamp(20px, calc((50vh - 182px) / 9), 28px); } }
  @media (max-height: 765px) { .further:not(.riding) button { height: clamp(20px, calc((50vh - 126px) / 9), 28px); } }
  @media (max-height: 724px) { .further.riding { display: none; } }
  @media (max-height: 640px) { .further { display: none; } }
  /* The strip reaches the title on short phones, and the actions in landscape. */
  @media (max-height: 700px) {
    h1 { max-width: calc(100% - 44px); }
  }
  @media (max-width: 380px) and (max-height: 700px) {
    .words h1 { font-size: 13vw; line-height: 0.98; }
  }
  @media (max-height: 520px) {
    p { max-width: calc(100% - 44px); }
  }
  @media (max-height: 420px) {
    .words h1 { font-size: clamp(34px, min(10vw, 15vh), 60px); }
    .pl-acts { max-width: calc(100% - 44px); }
  }
  @media (prefers-reduced-motion: reduce) {
    .further i, .further span { transition: none; }
    .wait::after { animation: none; }
  }
</style>
