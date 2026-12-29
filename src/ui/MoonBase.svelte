<!--
  The Moon base, on the ground under the Moon's south pole (src/stores/world.svelte.ts).
  It is Moon Base Explorer, taken in whole (moon/, see its README), in a frame over the
  tracker. It loads while the Moon is being flown to; the view comes down onto the bare
  base out of space, and goes up again the same way (moon/src/orbit/approach.ts). Its own
  interface is there once somebody chooses to explore.
-->
<script lang="ts">
  import { worldStore, BLEND } from '../stores/world.svelte';
  import { isLite } from '../lite';

  /** What the page in the frame can be told. */
  interface Ground { begin(): void; down(): Promise<void>; up(): Promise<void>; open(at?: string): void; current?(): string | null; stop(): void; again(): void }
  /** Kept a while after leaving, for coming back to: not on a phone, which needs the room. */
  const KEEP = 90_000, LONGEST = 90_000;

  let frame: HTMLIFrameElement | undefined = $state();
  let there = $state(false);
  let resting = $state(false);
  let ready = false, failed = false, down = false, wanted = false, later = 0, timeout = 0;
  let returning = false;
  let heard: ((ok: boolean) => void)[] = [];
  // A link to a view of the base has it after '#'. Read it on each visit.
  const page = '/moon/base.html?world';
  let src = $state(page);
  const ground = () => { try { return (frame?.contentWindow as unknown as { __space?: Ground } | null)?.__space ?? null; } catch { return null; } };
  const tell = (ok: boolean) => { clearTimeout(timeout); for (const h of heard) h(ok); heard = []; };

  function onLoad() {
    // Even an offline error document fires load. The module exposes __space
    // synchronously before load, well before the heavy scene reports ready.
    if (!there || !frame || ready || frame.contentDocument?.URL === 'about:blank' || ground()) return;
    failed = true;
    tell(false);
  }

  function settle(open: string | null) {
    if (worldStore.stop !== 'moon' || worldStore.going || returning) return;
    // Closing a shared selection leaves the bare base, including on reload.
    if (!open && location.hash && src === page + location.hash) history.replaceState(history.state, '', location.pathname + location.search);
    // Exit the same way as browser Back. Replacing ?land would leave
    // two identical /moon entries after the map was closed.
    if (open !== 'land' && worldStore.at.at === 'land') {
      returning = worldStore.backTo('/moon');
      if (returning) return;
    }
    worldStore.settle({ stop: 'moon', ...(open === 'land' && { at: 'land' }) });
  }

  worldStore.base = {
    load() {
      clearTimeout(later);
      if (!there || resting) {
        const next = page + location.hash;
        if (src !== next) {
          src = next;
          resting = ready = wanted = false;
        }
      }
      there = true;
      if (resting) { resting = false; ground()?.again(); }
    },
    // Its code and its pictures come at once; the ground is only made when it is asked for (that is heavy work, and it is done on this page's time).
    ready() {
      wanted = there;
      if (wanted) ground()?.begin();
      if (ready || failed) return Promise.resolve(ready);
      if (!heard.length) timeout = window.setTimeout(() => tell(false), LONGEST);
      return new Promise(done => heard.push(done));
    },
    async up() {
      returning = false;
      worldStore.landingLoad = 'idle';
      worldStore.hold('base', false);
      down = false;
      if (ready) await ground()?.up();
    },
    async down() { if (!ready || down) return; down = true; worldStore.shown = { ...worldStore.shown, base: true }; await ground()?.down(); },
    off() {
      if (!there || resting) return;
      down = false; worldStore.hold('base', false);
      if (!ready) tell(false);
      // A shared visit has its own camera and selection. Never reuse it as the bare base.
      if (!ready || isLite || src !== page) { there = ready = failed = wanted = false; return; }
      resting = true; ground()?.stop(); later = window.setTimeout(() => { there = ready = resting = wanted = false; }, KEEP);
    },
    open(at) {
      if (!ready || (returning && !worldStore.going)) return;
      // Explore already took over while the landing was loading. Returning
      // to its base entry must not dismiss the map or start it twice.
      if (returning) {
        returning = false;
        if (!at && ground()?.current?.() === 'explore') return;
      }
      if (!at && src !== page && location.hash) at = 'explore';
      worldStore.landingLoad = at === 'land' ? 'loading' : 'idle';
      // The action buttons belong to the parent. Hand keys to the surface
      // immediately, including Escape while the game code is still loading.
      if (at === 'explore' || at === 'land') frame?.focus({ preventScroll: true });
      if (at !== 'land') worldStore.hold('base', at === 'explore');
      ground()?.open(at);
      if (at === 'explore' && worldStore.at?.at === 'land') settle(at);
    },
  };

  function onMessage(e: MessageEvent) {
    if (!there || e.origin !== location.origin || !frame || e.source !== frame.contentWindow || e.data?.src !== 'moon') return;
    if (e.data.loaded) { if (wanted) ground()?.begin(); }
    else if (e.data.ready) { ready = true; tell(true); }
    else if (e.data.failed) { failed = true; tell(false); }
    else if (e.data.away) { if (!worldStore.going) worldStore.go({ stop: 'earth' }); }
    // Landing, exploring, or back to the bare base: the address says which, and the rest of the world steps aside.
    else if (down && !returning && 'open' in e.data) {
      const { open, landingFailed } = e.data;
      // A tap on Explore or browser Back can beat a queued message.
      const surface = ground();
      if (surface?.current && surface.current() !== open) return;
      if (landingFailed) {
        // The frame's own toast is hidden with the map. Keep ?land for
        // reload and let Land try again in the same history entry.
        if (worldStore.landingLoad === 'loading') worldStore.landingLoad = 'failed';
        return;
      }
      worldStore.landingLoad = 'idle';
      worldStore.hold('base', !!open);
      settle(open);
    }
  }
</script>

<svelte:window onmessage={onMessage} />

{#if there}
  <div class="base" class:rest={resting} class:up={worldStore.shown.base} data-world style="--blend: {BLEND}ms">
    {#key src}
      <iframe bind:this={frame} title="Moon base" {src} onload={onLoad} allow="autoplay; fullscreen; gamepad; clipboard-write; web-share; screen-wake-lock" inert={!worldStore.shown.base}></iframe>
    {/key}
  </div>
{/if}

<style>
  .base { position: fixed; inset: 0; z-index: 2990; opacity: 0; pointer-events: none; transition: opacity var(--blend) ease-in-out; }
  .base.up { opacity: 1; pointer-events: auto; }
  .base:not(.up) { pointer-events: none !important; }
  .base.rest { visibility: hidden; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; background: transparent; }
</style>
