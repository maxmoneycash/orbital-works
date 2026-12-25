<!--
  Starship, over the tracker. It is its own page in public/starship-evolution,
  in a frame, and the globe stops drawing behind it (app.ts), so only one scene
  runs at a time. Three ways in:

  'pad'    the front door. The stack stands venting on the pad behind the name
           and the button (both drawn by index.html, so they are up before any
           code). Pressed, the count starts in the same scene and the flight
           ends in a mission. Or the same scene, a minute later: the booster
           coming home, to be caught (CatchGame.svelte).
  'launch' one flight that carries LOOKOUT-1 up, from the Command window.
  'free'   the whole of Starship Evolution.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { uiStore, type DoorWay } from '../stores/ui.svelte';
  import { gameStore } from '../stores/game.svelte';
  import { careerStore } from '../stores/career.svelte';
  import { isLite } from '../lite';
  import CatchGame from './CatchGame.svelte';

  /** How long a press waits for the 3D before the mission starts without it. */
  const PATIENCE = 12_000;

  let frame: HTMLIFrameElement | undefined = $state();
  let root: HTMLDivElement | undefined = $state();
  const mode = $derived(uiStore.starship);
  /** What is on screen: the mode, held while the screen fades away. */
  let last: NonNullable<typeof mode> = 'free';
  const shown = $derived(mode ? (last = mode) : last);
  const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── The front door ──
  /** The stack is on the pad and drawn: the picture in front of it can go. */
  let live = $state(false);
  let pressed = $state(false);
  let flying = $state(false);
  /** The booster is being brought home, on the same pad. */
  let catching = $state(false);
  /** The 3D cannot run here: the picture stays, and the button goes straight to the mission. */
  let failed = false;
  let late = 0, quiet = 0;

  // The app reads the career once it is up; the door is there first and asks what has been done.
  if (typeof window !== 'undefined' && window.__door) careerStore.load();
  /** The frame's address, settled when it is made. After '#', so a flight watched before is a shorter cut of the same cached page. */
  const address = (m: typeof last) => untrack(() => `/starship-evolution/index.html${m === 'free' ? '' : (m === 'pad' ? '?pad' : '?launch') + (careerStore.done.includes('starship') ? '#quick' : '')}`);

  const html = () => document.documentElement;
  const say = (what: string) => frame?.contentWindow?.postMessage({ src: 'orbital-works', say: what }, location.origin);

  /** Put the door up: on arrival, and when Back returns to it. */
  function openDoor() {
    live = pressed = flying = failed = false;
    uiStore.doorFlying = false;
    html().dataset.door = 'open';
    // Bring the 3D in first: the tracker loads once the stack is on the pad, or if the 3D is taking too long. A phone keeps
    // the memory for the one scene until there is a reason for the other (the launch starting, or another way chosen).
    clearTimeout(quiet);
    if (!isLite) quiet = window.setTimeout(() => uiStore.releaseTracker(), 25_000);
  }

  /** Take the door down and go where it leads (nowhere new, for a step forward through the history). */
  function shutDoor(way: DoorWay | null) {
    clearTimeout(late);
    clearTimeout(quiet);
    // The rest of that page (its own fleet map) is not part of this: cut to black, and let the globe come up out of it.
    if (flying && frame) frame.style.visibility = 'hidden';
    delete html().dataset.door;
    uiStore.doorFlying = false;
    uiStore.starship = null;
    uiStore.doorWay = way;
    uiStore.releaseTracker();
    uiStore.onDoor?.();
  }

  function choose(way: DoorWay, at = Date.now()) {
    if (uiStore.starship !== 'pad' || pressed || catching) return;
    if (way === 'catch') { if (failed) return; clearTimeout(quiet); if (location.pathname !== '/catch') history.pushState({ fromDoor: true }, '', '/catch'); catching = true; html().dataset.door = 'catch'; return; }
    // Back returns to the door from wherever it led. The tracker and the story have addresses of their own, to reload or keep.
    history.pushState({ fromDoor: true }, '', way === 'tracker' ? '/?story=0' : way === 'voyage' ? '/sky' : way === 'roman' ? '/?story' : gameStore.phase === 'ops' ? '/command' : undefined);
    if (way !== 'launch') { shutDoor(way); return; }
    // A mission already under way: back to it, without a second launch. And someone who turned the launch off in the Command window gets none.
    if (failed || gameStore.phase === 'ops' || launchOff()) { shutDoor('launch'); return; }
    pressed = true;
    html().dataset.door = 'go';
    say('launch');
    late = window.setTimeout(() => shutDoor('launch'), Math.max(0, PATIENCE - (Date.now() - at)));
  }
  /** Put the stack back on the pad, and the door up again. */
  function endCatch() { catching = false; try { (frame?.contentWindow as unknown as { __starship?: { catchEnd(): void } } | null)?.__starship?.catchEnd(); } catch { /* never got that far */ } html().dataset.door = 'open'; if (!isLite && live) quiet = window.setTimeout(() => uiStore.releaseTracker(), 4000); }
  function leaveCatch() { if (history.state?.fromDoor) history.back(); else { history.replaceState({ door: true }, '', '/'); endCatch(); } }
  function launchOff() { try { return localStorage.getItem('orbital_command_starship') === 'false'; } catch { return false; } }

  function onDoorPhase(phase: string) {
    if (phase === 'fail') {
      failed = true; live = false; if (catching) { leaveCatch(); return; }
      if (pressed) shutDoor('launch'); else uiStore.releaseTracker();
    } else if (phase === 'pad') {
      live = true;
      if (pressed) say('launch');
      if (!isLite && !catching) { clearTimeout(quiet); quiet = window.setTimeout(() => uiStore.releaseTracker(), 1500); }
    } else if (phase === 'count') {
      clearTimeout(late);
      live = flying = uiStore.doorFlying = true;
      html().dataset.door = 'flying';
      uiStore.releaseTracker();
      uiStore.onDoorLaunch?.();
    } else if (phase === 'done') {
      uiStore.doorFlown = true;
      shutDoor('launch');
    }
  }

  onMount(() => {
    const door = window.__door;
    if (!door) {
      // Reloaded further in, and now back at the door's place in the history: the address is the door's, so load it.
      const onBack = (e: PopStateEvent) => { if (e.state?.door) location.reload(); };
      addEventListener('popstate', onBack);
      return () => removeEventListener('popstate', onBack);
    }
    door.on = choose;
    // This page's own place in the history, so coming back to it is known from passing by it.
    // (A link straight to the catch has the door behind it.)
    const straight = location.pathname === '/catch'; history.replaceState({ ...history.state, door: true, fromDoor: undefined }, '', straight ? '/' : undefined);
    openDoor();
    if (straight) choose('catch'); else if (door.pick) choose(door.pick, door.at);
    const onPop = (e: PopStateEvent) => {
      if (catching) { endCatch(); return; }
      if (e.state?.door) {
        // Back out of a launch: the mission set up behind it was never flown.
        if (flying && gameStore.phase === 'build') gameStore.close();
        clearTimeout(late);
        const label = document.getElementById('door-label');
        if (label) label.textContent = gameStore.phase === 'ops' ? 'Continue' : 'Launch';
        uiStore.doorWay = null;
        uiStore.starship = 'pad';
        openDoor();
        // A flight already begun cannot be taken back: bring the stack in again.
        take++;
      } else if (uiStore.starship === 'pad') {
        const story = new URLSearchParams(location.search).get('story');
        shutDoor(story != null && story !== '0' ? 'roman' : null);
      }
    };
    addEventListener('popstate', onPop);
    return () => { removeEventListener('popstate', onPop); door.on = null; clearTimeout(late); clearTimeout(quiet); };
  });
  let take = $state(0);

  // ── Every way in ──
  /** Skip, Escape, or the end of the flight. */
  function leave(flown = false) {
    const m = uiStore.starship;
    if (m === 'pad') { shutDoor('launch'); return; }
    if (m === 'launch' && frame) frame.style.visibility = 'hidden';
    uiStore.starship = null;
    if (flown) careerStore.mark('starship');
    if (m === 'launch') gameStore.launch();
    if (m === 'free') {
      // On to the tracker, as from the front door; a page opened at /starship is the tracker's from here on.
      if (/^\/starship(?![a-z0-9-])/i.test(location.pathname)) history.replaceState(history.state, '', '/?story=0');
      uiStore.doorWay = 'tracker';
      uiStore.onDoor?.();
    }
  }
  /** From Starship Evolution on into Roman's pictures, with the same ship. */
  function onward() {
    uiStore.starship = null;
    if (/^\/starship(?![a-z0-9-])/i.test(location.pathname)) history.replaceState(history.state, '', '/?story=0');
    uiStore.openVoyage();
  }
  function onMessage(e: MessageEvent) {
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || e.data?.src !== 'starship') return;
    if (mode === 'pad') onDoorPhase(e.data.phase);
    else if (e.data.phase === 'done') leave(true);
    // No 3D here: the satellite still launches.
    else if (e.data.phase === 'fail' && mode === 'launch') leave();
  }
  function onKey(e: KeyboardEvent) {
    if (!mode || catching) return;
    // At the front door the tracker's shortcuts are not there yet to press.
    if (mode === 'pad') e.stopImmediatePropagation();
    if (e.key === 'Escape' && (mode !== 'pad' || pressed)) leave();
  }

  // Nothing under a full screen can be reached by the keyboard or a screen reader.
  $effect(() => {
    const over = root?.parentElement;
    if (!root || !over) return;
    const held = new Set<HTMLElement>();
    const hold = () => { for (const el of over.children) if (el !== root && el instanceof HTMLElement && !el.inert) { el.inert = true; held.add(el); } };
    hold();
    const seen = new MutationObserver(hold);
    seen.observe(over, { childList: true });
    return () => { seen.disconnect(); for (const el of held) el.inert = false; };
  });

  // The words give way to the launch: the keyboard goes to the one control left.
  let skip: HTMLButtonElement | undefined = $state();
  $effect(() => { if (pressed && skip) untrack(() => skip?.focus({ preventScroll: true })); });
</script>

<svelte:window onmessage={onMessage} onkeydowncapture={onKey} />

{#if mode}
  <div class="starship" class:door={shown === 'pad'} class:live bind:this={root} role={shown === 'pad' ? undefined : 'dialog'}
    aria-label={shown === 'pad' ? undefined : shown === 'launch' ? 'Starship launch' : 'Starship Evolution'} out:fade={{ duration: still ? 0 : 450 }}>
    {#key take}
      <iframe bind:this={frame} title={shown === 'free' ? 'Starship Evolution' : 'Starship launch'} allow="autoplay; fullscreen" inert={shown === 'pad' && !flying}
        src={address(shown)}></iframe>
    {/key}
    {#if shown === 'pad' && catching}<CatchGame {frame} ready={live} leave={leaveCatch} />{/if}
    {#if shown === 'launch' || (shown === 'pad' && flying)}<p class="aboard">LOOKOUT-1 is aboard</p>{/if}
    {#if shown === 'free'}
      <div class="ways"><button class="leave" onclick={onward}>Fly to deep sky</button><button class="leave" onclick={() => leave()}>Back to tracker</button></div>
    {:else if shown !== 'pad' || pressed}
      <button class="leave" bind:this={skip} onclick={() => leave()}>Skip to orbit</button>
    {/if}
  </div>
{/if}

<style>
  .starship { position: fixed; inset: 0; z-index: 3000; background: #03050b; animation: in 0.4s ease-out; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  /* At the front door the picture of the pad is behind (index.html); the live one comes up over it once it is drawn. */
  .door { animation: none; }
  .door:not(.live) { background: none; }
  .door iframe { opacity: 0; }
  .door.live iframe { opacity: 1; transition: opacity 0.9s ease-out; }
  .aboard, .leave { position: absolute; top: calc(16px + env(safe-area-inset-top)); margin: 0; font: inherit; font-size: 13px; line-height: 44px; color: #fff; }
  .aboard { left: 20px; pointer-events: none; text-shadow: 0 1px 8px rgba(0, 0, 0, 0.8); }
  .leave { right: 16px; padding: 0 16px; background: rgba(0, 0, 0, 0.6); border: 1px solid rgba(255, 255, 255, 0.35); cursor: pointer; }
  .ways { position: absolute; top: calc(16px + env(safe-area-inset-top)); right: calc(16px + env(safe-area-inset-right)); display: flex; gap: 8px; }
  .ways .leave { position: static; }
  /* Starship's own readings run the width of a phone's top: under them, one above the other. */
  @media (max-width: 767px) and (orientation: portrait) { .ways { top: calc(122px + env(safe-area-inset-top)); flex-direction: column; } }
  .leave:hover { border-color: #fff; }
  .leave:focus-visible { outline: 1px solid #fff; outline-offset: 0; }
  @keyframes in { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .starship { animation: none; } .door.live iframe { transition: none; } }
</style>
