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
  interface Ground { begin(): void; down(): Promise<void>; up(): Promise<void>; open(at?: string): void; stop(): void; again(): void }
  /** Kept a while after leaving, for coming back to: not on a phone, which needs the room. */
  const KEEP = 90_000, LONGEST = 90_000;

  let frame: HTMLIFrameElement | undefined = $state();
  let there = $state(false);
  let resting = $state(false);
  let ready = false, failed = false, down = false, wanted = false, later = 0, timeout = 0;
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
    async up() { worldStore.hold('base', false); down = false; if (ready) await ground()?.up(); },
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
      if (!ready) return;
      // The descent already revealed the shared view. Keep its controls visible.
      if (!at && src !== page) at = 'explore';
      // The action buttons belong to the parent. Hand keys to the surface
      // immediately, including Escape while the game code is still loading.
      if (at === 'explore' || at === 'land') frame?.focus({ preventScroll: true });
      if (at !== 'land') worldStore.hold('base', at === 'explore');
      ground()?.open(at);
    },
  };

  function onMessage(e: MessageEvent) {
    if (!there || e.origin !== location.origin || !frame || e.source !== frame.contentWindow || e.data?.src !== 'moon') return;
    if (e.data.loaded) { if (wanted) ground()?.begin(); }
    else if (e.data.ready) { ready = true; tell(true); }
    else if (e.data.failed) { failed = true; tell(false); }
    else if (e.data.away) { if (!worldStore.going) worldStore.go({ stop: 'earth' }); }
    // Landing, exploring, or back to the bare base: the address says which, and the rest of the world steps aside.
    else if (down && 'open' in e.data) { worldStore.hold('base', !!e.data.open); if (worldStore.stop === 'moon' && !worldStore.going) worldStore.settle({ stop: 'moon', ...(e.data.open === 'land' && { at: 'land' }) }); }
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
