<!--
  Starship's frame: the launch pad, the bottom of the world (src/stores/world.svelte.ts).
  It is Starship Evolution, in public/starship-evolution, in a frame over the tracker,
  and the globe stops drawing behind it (app.ts), so only one scene runs at a time.

  'pad'    the stack stands venting on the pad behind the name and its two buttons
           (both drawn by index.html, so they are up before any code). Launch: the
           count starts in the same scene, and the flight ends over the globe. Catch:
           the same scene, a minute later, the booster coming home (CatchGame.svelte).
           Going anywhere else, the camera climbs off the pad to where space takes
           over, and it comes down the same way (padShot in starship-evolution).
  'launch' one flight that carries LOOKOUT-1 up, from the Command window.
  'free'   the whole of Starship Evolution.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { VisibleFrames } from '../world/visible-frames';
  import { afterVisible } from '../world/visible-time';
  import { fade } from 'svelte/transition';
  import { uiStore, type DoorWay } from '../stores/ui.svelte';
  import { worldStore, earthAddress, BLEND } from '../stores/world.svelte';
  import { gameStore } from '../stores/game.svelte';
  import { careerStore } from '../stores/career.svelte';
  import { isLite } from '../lite';
  import { loadDeadline } from '../voyage/deadline';

  const svg = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const CLOSE = svg('<path d="M4 4l8 8M12 4l-8 8"/>'), SKIP = svg('<path d="M3.500 3.500L9 8l-5.500 4.500zM12.300 3.500v9"/>');

  /** How long a press waits for the 3D before the mission starts without it, and how long anybody waits for the pad. */
  const PATIENCE = 12_000, LONGEST = 45_000;
  /** How long the pad is kept, standing still, after it has been left. */
  const KEEP = 120_000;
  let resting = $state(false), gone = 0;

  let frame: HTMLIFrameElement | undefined = $state();
  let root: HTMLDivElement | undefined = $state();
  const mode = $derived(uiStore.starship);
  /** What is on screen: the mode, held while the screen fades away. */
  let last: NonNullable<typeof mode> = 'pad';
  const shown = $derived(mode ? (last = mode) : last);
  const still = worldStore.still;

  /** The stack is on the pad and drawn: the picture in front of it can go. */
  let live = $state(false);
  let pressed = $state(false);
  let flying = $state(false);
  /** The booster is being brought home, on the same pad. */
  let catching = $state(false);
  /** The 3D cannot run here: the picture stays, and the button goes straight to the mission. */
  let failed = $state(false);
  const retryable = $derived(failed && (mode === 'free' || (mode === 'pad' && catching)));
  // Start the game and its pad together. Keep the same request across
  // visits, including its stylesheet. Vite can't retry failed CSS in place.
  let CatchGame = $state<typeof import('./CatchGame.svelte').default>();
  let gameRequest: Promise<typeof import('./CatchGame.svelte')> | undefined;
  let gameFailed = $state(false);
  function loadGame() {
    if (!catching || failed || CatchGame) return;
    gameFailed = false;
    const deadline = loadDeadline(document, () => { gameFailed = true; });
    gameRequest ??= import('./CatchGame.svelte');
    void gameRequest.then(m => { if (deadline.stop()) CatchGame = m.default; }, deadline.fail);
    return () => { deadline.stop(); };
  }
  $effect(loadGame);
  let handedOff = $state(false);
  let queuedLaunch = 0;
  let phase = $state('');
  const waitingForEvolution = $derived(shown === 'free' && phase !== 'ready');
  // A blocked frame cannot send 'fail'. Bound visible waiting per phase,
  // including a countdown or staging interrupted by graphics loss.
  $effect(() => {
    const target = frame, current = mode, step = phase;
    if (!target || !current || step === 'ready' || step === 'done' || step === 'fail') return;
    if (current === 'pad' && (failed || (live && !pressed))) return;
    // A working pad can take longer than the initial deadline to upload
    // its models. A deliberate Launch press keeps its own shorter limit.
    const delay = current !== 'pad' ? LONGEST
      : !step ? PATIENCE : step === 'warming' ? 2 * PATIENCE : LONGEST;
    return afterVisible(document, delay, () => {
      if (target !== frame || current !== mode || step !== phase) return;
      frameFailed();
    });
  });
  let cancelLaunch: () => void = () => {}, quiet = 0;
  /** A flight already begun cannot be taken back: the stack is brought in again. */
  let take = $state(0);

  // The app reads the career once it is up; the pad is there first and asks what has been done.
  if (typeof window !== 'undefined' && worldStore.stop === 'pad') careerStore.load();
  /** The frame's address, settled when it is made. After '#', so a flight watched before is a shorter cut of the same cached page. */
  const address = (m: typeof last) => untrack(() => `/starship-evolution/index.html${m === 'free' ? '' : (m === 'pad' ? '?pad' : '?launch') + (careerStore.done.includes('starship') ? '#quick' : '')}`);

  const html = () => document.documentElement;
  const say = (what: string) => frame?.contentWindow?.postMessage({ src: 'orbital-works', say: what, away: outward }, location.origin);
  interface Site { lift(k: number): void; catchEnd(): void; pause(on: boolean): void }
  const site = () => { try { return (frame?.contentWindow as unknown as { __starship?: Site } | null)?.__starship ?? null; } catch { return null; } };
  /** What of the pad is on screen over the 3D: its picture and its words ('open'), only the words ('back', once the 3D is there), or neither. */
  const door = (d: 'open' | 'back' | 'go' | 'catch' | 'still' | 'flying' | null) => { if (d) html().dataset.door = d; else delete html().dataset.door; };

  // ── Up off the pad, and down to it ──
  let climb = $state(0);
  let cancelLift: (() => void) | null = null;
  /** Where the camera is: 0 beside the stack, 1 up where space takes over. Up it goes faster and faster, and says so while it still is; down it arrives fast, and settles. */
  function lift(to: number, secs: number): Promise<void> {
    cancelLift?.();
    const from = climb;
    if (still) { climb = to; if (!catching) site()?.lift(to); return Promise.resolve(); }
    return new Promise((done) => {
      const frames = new VisibleFrames(document);
      let elapsed = 0, ride = 0;
      const finish = () => {
        cancelAnimationFrame(ride);
        frames.dispose();
        cancelLift = null;
        done();
      };
      cancelLift = finish;
      const step = () => {
        if (frames.park(step)) return;
        // Back before handoff. Let the route descend from this exact
        // height instead of continuing the climb to the edge of space.
        if (to && worldStore.scene === 'pad' && worldStore.stop === 'pad') { finish(); return; }
        elapsed += frames.take();
        const t = Math.min(1, elapsed / secs);
        climb = from + (to - from) * (to ? Math.pow(t, 2.2) : 1 - Math.pow(1 - t, 2.7));
        if (!catching) site()?.lift(climb);
        if (t === 1) { finish(); return; }
        // Space starts drawing while the pad is still rising underneath it.
        if (to && t >= 0.84) done();
        ride = requestAnimationFrame(step);
      };
      ride = requestAnimationFrame(step);
    });
  }
  const heard = new Set<(ok: boolean) => void>();
  const tell = (ok: boolean) => { for (const h of heard) h(ok); };

  worldStore.pad = {
    load() { clearTimeout(gone); if (uiStore.starship !== 'pad') { fresh(); climb = 1; uiStore.starship = 'pad'; } else if (resting) { climb = 1; site()?.lift(1); } resting = false; },
    ready() {
      if (live || failed) return Promise.resolve(live);
      return new Promise<boolean>((done) => {
        const finish = (ok: boolean) => {
          cancelWait();
          heard.delete(finish);
          done(ok);
        };
        const cancelWait = afterVisible(document, LONGEST, () => finish(live));
        heard.add(finish);
      });
    },
    async up() {
      clearTimeout(quiet); cancelCountdown(); worldStore.auto = false;
      // Back can reverse before space is ready. Evolution keeps its own
      // camera and controls. A cold pad yields to the journey's progress bar.
      if (uiStore.starship !== 'pad') return;
      if (!live) { door('still'); return; }
      door(null); if (catching) html().dataset.door = 'catch'; await lift(1, 1.7);
    },
    async down() {
      if (uiStore.starship !== 'pad') return;
      // A reversal can return to an active Catch. It is already driving
      // the camera, and keeps the pad's own render loop paused.
      if (!catching) site()?.pause(false);
      if (!live) { door('open'); return; }
      if (climb > 0) {
        if (!catching) site()?.lift(climb);
        // The remaining portion of the same (1 - t)^2.7 descent.
        await lift(0, 2.7 * Math.pow(climb, 1 / 2.7));
      }
      door(catching ? 'catch' : 'back');
    },
    // Kept a while for coming back to, unless it has flown. Not on a phone, which needs the room.
    off() {
      // (A mission's own flight up, from the Command window, is not the pad's.)
      if (uiStore.starship === 'launch') return;
      cancelLift?.(); door(null); if (!live) tell(false); const end = () => { if (uiStore.starship === 'pad') uiStore.starship = null; resting = false; fresh(); climb = 0; };
      if (isLite || !live || pressed || uiStore.starship !== 'pad') { uiStore.starship = null; end(); return; }
      if (catching) { catching = false; try { site()?.catchEnd(); } catch { /* never got that far */ } }
      resting = true; site()?.pause(true); clearTimeout(gone); gone = window.setTimeout(end, KEEP);
    },
    async open(at) {
      clearTimeout(queuedLaunch);
      queuedLaunch = 0;
      // Back can jump straight from a countdown into Catch or Evolution.
      // Retire the launched stack before the new visit can accept messages.
      if (pressed) {
        // An outward tour never opened Command. A pre-existing plan is
        // still the pilot's, and closing it would rewrite the Back URL.
        if (!outward && flying && gameStore.phase === 'build' && !gameStore.inFlight) gameStore.close();
        worldStore.toFly = false;
        fresh();
        take++;
      }
      if (at === 'free') {
        if (uiStore.starship !== 'free') { door('go'); fresh(); uiStore.starship = 'free'; }
        return;
      }
      if (uiStore.starship !== 'pad') { fresh(); uiStore.starship = 'pad'; door(at ? 'go' : 'open'); }
      if (at === 'catch') { clearTimeout(quiet); if (climb) void lift(0, 0.8); catching = true; door('catch'); return; }
      if (catching) { catching = false; try { site()?.catchEnd(); } catch { /* never got that far */ } }
      door(live ? 'back' : 'open'); name(); settle();
    },
  };
  function fresh() { phase = ''; live = pressed = flying = failed = catching = outward = handedOff = false; cancelLaunch(); clearTimeout(quiet); cancelCountdown(); }
  function name(seconds = 0) {
    const label = document.getElementById('door-label');
    if (!label) return;
    if (gameStore.inFlight) label.textContent = 'Continue';
    else label.textContent = seconds ? `Launch in ${seconds}` : 'Launch';
  }

  // The still pad supports the same countdown if the frame fails. A returning visitor can still resume
  // Command, and keyboard users can explore the other destinations first.
  let cancelCountdown: () => void = () => {}, outward = false;
  function byHerself(seconds = 3) {
    cancelCountdown();
    if (still || !worldStore.auto || (!live && !failed) || pressed || catching || launchOff() ||
        uiStore.starship !== 'pad' || worldStore.scene !== 'pad') return;
    if (worldStore.going || document.querySelector(
      '#front-door details[open], #front-door a:hover, #front-door summary:hover, #strip:hover, ' +
      '#strip:active, #front-door a:active, #front-door summary:active, #front-door :focus-visible, #strip :focus-visible'
    )) {
      name();
      return;
    }
    // A scroll or swipe can straddle the last tick. Give it time to finish.
    if (seconds === 0 && window.__door?.holding?.()) seconds = 1;
    if (seconds > 0) {
      name(seconds);
      cancelCountdown = afterVisible(document, 1000, () => byHerself(seconds - 1));
      return;
    }
    outward = true;
    choose('launch');
  }
  // The tracker loads once the stack is on the pad, or if the 3D is taking too long. A phone keeps the memory for the one scene until there is a reason for the other.
  function settle() { clearTimeout(quiet); if (!worldStore.going) byHerself(); if (!isLite && (still || !worldStore.auto || launchOff())) quiet = window.setTimeout(() => uiStore.releaseTracker(), live ? 1500 : 25_000); }
  $effect(() => { worldStore.hold('pad', mode === 'launch' || (mode === 'pad' && (pressed || catching)) || (mode === 'free' && worldStore.stop === 'pad')); });

  // ── Launch ──
  function choose(way: DoorWay, at = Date.now()) {
    clearTimeout(queuedLaunch);
    queuedLaunch = 0;
    cancelCountdown();
    worldStore.auto = false;
    name();
    if (way === 'catch') { if (!pressed) worldStore.go({ stop: 'pad', at: 'catch' }); return; }
    if (way !== 'launch') { worldStore.go({ stop: way }); return; }
    if (uiStore.starship !== 'pad' || pressed || catching || worldStore.going) return;
    // A mission already under way, and somebody who wants to go on with it: back to that. Otherwise she goes out, past the planets (src/world/out.ts). Back returns to the pad.
    const continuing = gameStore.inFlight && !outward;
    outward ||= !continuing && !launchOff() && !still;
    history.pushState({ world: true }, '', outward ? '/' : earthAddress());
    pressed = true; clearTimeout(quiet); if (outward) { worldStore.toFly = true; uiStore.wakeRenderer(); } else uiStore.releaseTracker();
    // (Without a second launch; and someone who turned the launch off in the Command window gets none.)
    if (failed || continuing || launchOff() || still) { arrive(false); return; }
    door('go'); say('launch');
    cancelLaunch = afterVisible(document, Math.max(0, PATIENCE - (Date.now() - at)), () => arrive(false));
  }
  function launchOff() { return gameStore.byStarship === false; }
  /** In orbit: the globe comes up in the ship's place. */
  function arrive(watched: boolean) {
    if (handedOff) return;
    handedOff = true;
    cancelLaunch();
    clearTimeout(quiet);
    door(live ? 'flying' : 'go');
    if (outward) {
      if (watched) careerStore.mark('starship');
      void worldStore.ride();
      return;
    }
    uiStore.flight = watched ? 'watched' : 'orbit';
    uiStore.onOrbit?.(watched);
    void worldStore.orbit().then(() => (uiStore.flight = null));
  }

  function onPad(phase: string) {
    if (handedOff) return;
    if (phase === 'fail') {
      failed = true; live = false; tell(false); if (catching) return;
      if (pressed) arrive(false);
      else if (worldStore.scene === 'pad' && worldStore.stop === 'pad') {
        door('open');
        settle();
        if (!worldStore.auto || still || launchOff()) uiStore.releaseTracker();
      }
    } else if (phase === 'pad') {
      failed = false;
      live = true;
      if (climb > 0) site()?.lift(climb);
      if (!worldStore.shown.pad) {
        const target = frame;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (frame === target && !worldStore.shown.pad) site()?.pause(true);
        }));
      }
      tell(true);
      if (pressed) say('launch'); else if (!catching && worldStore.scene === 'pad') settle();
    } else if (phase === 'count') {
      cancelLaunch(); live = flying = true; door('flying'); if (!outward) { uiStore.releaseTracker(); uiStore.flight = 'up'; uiStore.onLaunch?.(); }
    } else if (phase === 'done' && flying) arrive(true);
  }

  onMount(() => {
    const d = window.__door!;
    d.on = choose;
    if (d.pick) worldStore.auto = false;
    if (worldStore.start.stop === 'pad' && worldStore.start.at !== 'free') uiStore.starship = 'pad';
    if (d.pick && d.pick !== 'launch' && d.pick !== 'catch') worldStore.begin({ stop: d.pick }); else if (d.pick === 'catch') worldStore.begin({ stop: 'pad', at: 'catch' }); else worldStore.begin();
    if (d.pick === 'launch') { const at = d.at; queuedLaunch = window.setTimeout(() => choose('launch', at), 0); }
    d.pick = null;
    const el = document.getElementById('front-door')!;
    // Return from the credits or controls with a fresh countdown. A hidden tab simply pauses it.
    const restart = () => { if (worldStore.auto) byHerself(); };
    const events = new AbortController();
    const options = { signal: events.signal };
    const strip = document.getElementById('strip');
    const blurred = () => queueMicrotask(restart);
    el.querySelector('details')?.addEventListener('toggle', restart, options);
    for (const target of [el.querySelector('a[data-go="catch"]'), el.querySelector('summary'), strip]) {
      target?.addEventListener('pointerenter', restart, options);
      target?.addEventListener('pointerleave', restart, options);
    }
    for (const target of [el, strip]) {
      target?.addEventListener('focusin', restart, options);
      target?.addEventListener('focusout', blurred, options);
    }
    return () => {
      events.abort();
      d.on = null; clearTimeout(queuedLaunch); cancelLift?.(); cancelLaunch(); clearTimeout(quiet); cancelCountdown();
    };
  });

  // ── Every way in ──
  // An error document also fires load, but it never sets up the inline
  // Starship API. Keep the pad in view and retry only the failed frame.
  function frameLoaded(event: Event) {
    if (!mode || !frame || frame !== event.currentTarget || frame.contentDocument?.URL === 'about:blank') return;
    if (!site()) { frameFailed(); return; }
    if (mode === 'free') { phase = 'ready'; door(null); }
  }
  function frameFailed() {
    if (mode === 'pad') onPad('fail');
    else if (mode === 'free') { failed = true; door('still'); }
    else if (mode === 'launch') leave();
  }
  function retryFrame() {
    if (mode === 'free') door('go');
    failed = false;
    phase = '';
    take++;
  }

  /** Skip, Escape, or the end of the flight. */
  function leave(flown = false) {
    const m = uiStore.starship;
    if (m === 'pad' && (catching || handedOff || queuedLaunch)) { choose('pad'); return; }
    if (m === 'pad') { arrive(false); return; }
    if (m === 'free') { worldStore.go({ stop: 'pad' }); return; }
    if (m !== 'launch') return;
    if (frame) frame.style.visibility = 'hidden';
    uiStore.starship = null;
    if (flown) careerStore.mark('starship');
    gameStore.launch();
  }
  function onMessage(e: MessageEvent) {
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || e.data?.src !== 'starship') return;
    // A focused iframe owns its keyboard. It handles local sheets first.
    if (e.data.escape === true) {
      if (mode === 'free' || mode === 'launch' || (mode === 'pad' && pressed && worldStore.scene === 'pad')) leave();
      return;
    }
    // Looking inside the vehicle: that view has its own way out, so ours steps aside.
    if (mode === 'free' && typeof e.data.inside === 'boolean') { inside = e.data.inside; return; }
    if (!mode || typeof e.data.phase !== 'string') return;
    phase = e.data.phase;
    if (mode === 'pad') onPad(phase);
    else if (e.data.phase === 'done') leave(true);
    // No 3D here: the satellite still launches.
    else if (e.data.phase === 'fail' && mode === 'launch') leave();
  }
  function onKey(e: KeyboardEvent) {
    if (!mode || (catching && CatchGame && !failed) || (mode === 'pad' && worldStore.scene !== 'pad')) return;
    // Skipping a launch must not also dismiss Command underneath.
    if (mode === 'pad' || e.key === 'Escape') e.stopImmediatePropagation();
    if (e.key !== 'Escape' || e.repeat || e.defaultPrevented || e.isComposing) return;
    if (mode !== 'pad' || queuedLaunch || pressed || catching) leave();
    else if (worldStore.going && worldStore.stop !== 'pad' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      // The pad still owns the screen while the first tracker frame loads.
      e.preventDefault();
      choose('pad');
    } else if (worldStore.auto && !worldStore.going) {
      // Stop the countdown without changing the visit or losing the strip.
      worldStore.auto = false;
      cancelCountdown();
      name();
      settle();
    }
  }

  /** Nothing under a full screen can be reached by the keyboard or a screen reader, but the strip of places can. */
  const seen = $derived(mode === 'launch' || mode === 'free' || (mode === 'pad' && worldStore.scene === 'pad'));
  $effect(() => {
    const over = root?.parentElement;
    if (!root || !over || !seen) return;
    const held = new Set<HTMLElement>();
    const hold = () => { for (const el of over.children) if (el !== root && el instanceof HTMLElement && !el.inert && !('world' in el.dataset)) { el.inert = true; held.add(el); } };
    hold();
    const watch = new MutationObserver(hold);
    watch.observe(over, { childList: true });
    return () => { watch.disconnect(); for (const el of held) el.inert = false; };
  });

  // The words give way to the launch: the keyboard goes to the one control left.
  let inside = $state(false);
  $effect(() => {
    if (mode !== 'free' || failed) inside = false;
    if (mode !== 'pad') phase = '';
    // Command opens its launch directly, even while Earth has a cached pad.
    if (mode === 'launch') {
      clearTimeout(gone); resting = false; fresh();
      // Back leaves the build on Earth. A late launch would start the
      // mission and replace the destination's address with /command.
      if (worldStore.stop !== 'earth') {
        uiStore.starship = null;
        // Forward can bring Command back before the outgoing frame fades.
        untrack(() => take++);
      }
    }
  });
  let skip: HTMLButtonElement | undefined = $state();
  $effect(() => { if (pressed && skip && !outward) untrack(() => skip?.focus({ preventScroll: true })); });
</script>

<svelte:window onmessage={onMessage} onkeydowncapture={onKey} />

{#snippet loading(progress: number)}
  <div class="catch-title">
    <h1>Catch</h1>
    <i role="progressbar" aria-label="Loading" aria-valuenow={Math.round(progress * 100)} style="--k: {0.06 + progress * 0.94}"></i>
  </div>
{/snippet}

{#if mode}
  <div class="starship" class:door={shown === 'pad' || waitingForEvolution} class:live class:rest={resting} class:up={shown === 'launch' || worldStore.shown.pad} style="--blend: {BLEND}ms" bind:this={root} role={shown === 'pad' ? undefined : 'dialog'}
    aria-label={shown === 'pad' ? undefined : shown === 'launch' ? 'Starship launch' : 'Starship Evolution'} out:fade={{ duration: still || shown === 'pad' ? 0 : 450 }}>
    {#if retryable}
      <div class="pl unavailable">
        <h1>{catching ? 'Catch' : 'Starship'}</h1>
        <p role="status">Couldn’t load the 3D view.</p>
        <button class="pl-go" onclick={retryFrame}>Try again</button>
      </div>
    {:else}
      <!-- Separate documents need separate message sources and Back history. -->
      {#key shown + take}
        <iframe bind:this={frame} title={shown === 'free' ? 'Starship Evolution' : 'Starship launch'} allow="autoplay; fullscreen" inert={waitingForEvolution || (shown === 'pad' && !flying)}
          src={address(shown)} onload={frameLoaded}></iframe>
      {/key}
      {#if shown === 'pad' && catching}
        {#if CatchGame}
          <CatchGame {frame} ready={live} lift={climb} {loading} leave={() => worldStore.go({ stop: 'pad' })} />
        {:else}
          {#if gameFailed}
            <div class="pl unavailable">
              <h1>Catch</h1>
              <p role="alert">The game didn’t load.</p>
              <button class="pl-go" onclick={() => location.reload()}>Reload</button>
            </div>
          {:else}
            {@render loading(0)}
          {/if}
          <button class="leave back" aria-label="Back" onclick={() => leave()}>{@html CLOSE}</button>
        {/if}
      {/if}
    {/if}
    {#if shown === 'free' || retryable}
      <button class="leave" class:away={inside} aria-label="Back to the launch pad" title="Back to the launch pad" onclick={() => leave()}>{@html CLOSE}</button>
    {:else if shown !== 'pad' || (pressed && worldStore.scene === 'pad')}
      {@const back = shown === 'pad' && handedOff}
      {@const label = back ? 'Back to the launch pad' : 'Skip to orbit'}
      <button class="leave" bind:this={skip} aria-label={label} title={label} onclick={() => leave()}>{@html back ? CLOSE : SKIP}</button>
    {/if}
  </div>
{/if}

<style>
  .starship { position: fixed; inset: 0; z-index: 3000; background: #03050b; opacity: 0; pointer-events: none; transition: opacity var(--blend) ease-in-out; }
  .starship.up { opacity: 1; pointer-events: auto; }
  .starship:not(.up) { pointer-events: none !important; }
  /* Kept for coming back to: nothing of it is drawn. */
  .starship.rest { visibility: hidden; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  /* On the pad its picture is behind (index.html); the live one comes up over it once it is drawn. */
  .door:not(.live) { background: none; }
  .door iframe { opacity: 0; }
  .door.live iframe { opacity: 1; transition: opacity 0.9s ease-out; }
  .door.live:not(.up) iframe { transition: none; }
  .catch-title { position: absolute; inset: auto 0 0; padding: 200px 40px calc(40px + env(safe-area-inset-bottom)); background: linear-gradient(0deg, rgba(0, 0, 0, 0.6), transparent); pointer-events: none; color: white; }
  .catch-title h1 { margin: 0; font: 400 clamp(64px, 10.5vw, 168px)/0.88 'Instrument Serif', 'Iowan Old Style', Georgia, serif; letter-spacing: -0.026em; }
  .catch-title i { display: block; margin-top: 28px; width: min(220px, 50vw); height: 2px; border-radius: 2px; background: linear-gradient(90deg, #fff calc(var(--k) * 100%), rgba(255, 255, 255, 0.22) 0); }
  .leave.back { top: calc(18px + env(safe-area-inset-top)); left: calc(26px + env(safe-area-inset-left)); right: auto; }
  @media (max-width: 760px) {
    .catch-title { padding: 200px 22px calc(24px + env(safe-area-inset-bottom)); }
    .leave.back { left: calc(8px + env(safe-area-inset-left)); }
  }
  @media (max-height: 480px) { .catch-title { padding-bottom: calc(16px + env(safe-area-inset-bottom)); } }
  .unavailable {
    position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-start; gap: 16px;
    padding: 22px calc(22px + env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom)) calc(22px + env(safe-area-inset-left));
    color: white; font: 400 16px/1.4 'Geist', system-ui, sans-serif; background: linear-gradient(transparent, rgba(0,0,0,0.78));
  }
  /* Nothing on the picture but a way on: bare, like the rest of the ways out. */
  .leave { position: absolute; top: calc(18px + env(safe-area-inset-top)); right: calc(26px + env(safe-area-inset-right)); width: 48px; height: 48px; padding: 0; display: grid; place-items: center; background: none; border: 0; color: #fff; opacity: 0.88; filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.6)); cursor: pointer; transition: opacity 0.2s, transform 0.2s; }
  .leave :global(svg) { width: 25px; height: 25px; }
  .leave:active { transform: scale(0.94); }
  .leave.away { display: none; }
  @media (max-width: 767px) { .leave { top: calc(6px + env(safe-area-inset-top)); right: calc(8px + env(safe-area-inset-right)); } }
  .leave:hover { opacity: 1; }
  .leave:focus-visible { outline: 2px solid #fff; outline-offset: 2px; border-radius: 24px; }
  @media (prefers-reduced-motion: reduce) { .door.live iframe { transition: none; } }
</style>
