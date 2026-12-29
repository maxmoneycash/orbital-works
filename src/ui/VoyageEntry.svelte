<!-- Ways needs a place to call synchronously, even on a cold link. Only
     a flight into a photograph needs its controls, lap and discovery UI. -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore as world, BLEND } from '../stores/world.svelte';
  import { loadDeadline } from '../voyage/deadline';
  import { placeById } from '../voyage/places';
  import VoyagePhoto from './VoyagePhoto.svelte';

  let View = $state.raw<typeof import('./VoyageView.svelte').default>();
  let failed = $state(false), styleFailed = $state(false);
  let departing = $state(false);
  let pending: ((ready: boolean) => void) | null = null;
  let seen = false, hurryOnArrival = false;
  let stop: (() => void) | undefined;
  let request: Promise<typeof import('./VoyageView.svelte')> | undefined;

  function halt() {
    pending?.(false);
    pending = null;
    hurryOnArrival = false;
  }
  function cancel() {
    stop?.();
    halt();
  }
  onDestroy(cancel);

  function load() {
    if (departing) return;
    failed = false;
    const deadline = loadDeadline(document, () => { failed = true; halt(); });
    stop = deadline.stop;
    // Share one import through interrupted visits. Vite remembers CSS even
    // if it failed, so only a page reload can safely retry a missing style.
    request ??= import('./VoyageView.svelte').catch(error => {
      if (error instanceof Error && error.message.startsWith('Unable to preload CSS')) styleFailed = true;
      else request = undefined;
      throw error;
    });
    void request.then(m => { if (deadline.stop()) View = m.default; }, deadline.fail);
    // Avoid adding another network round trip. The viewer handles a bad
    // engine or catalog itself, with its own retry and still photograph.
    if (styleFailed) return;
    void import('../voyage/engine').catch(() => {});
    if (uiStore.voyageFound) void import('../voyage/found').catch(() => {});
  }

  // Hand off once. The viewer resolves this trip on its first drawn frame
  // and takes over world.place for all subsequent trips.
  function firstVisit() {
    const visit = { pending, seen, hurryOnArrival };
    pending = null;
    return visit;
  }
  world.place = {
    open(id, found) {
      cancel();
      departing = false;
      seen = world.scene !== 'place';
      uiStore.voyageFound = found;
      uiStore.voyage = id;
      load();
      return new Promise<boolean>(done => { pending = done; });
    },
    halt,
    // Keep the still while the gallery loads, but retire its actions now.
    async fold() { departing = true; cancel(); },
    close() { cancel(); uiStore.voyage = null; },
    async sail() { return false; },
  };
  if (uiStore.voyage) load();

  // Nothing under a full screen can be reached by the keyboard or a screen reader.
  function isolate(top: HTMLElement) {
    $effect(() => {
      if (world.scene !== 'place') return;
      const mine = new Set<HTMLElement>();
      // The tracker mounts panels behind the picture. Watch only the
      // ancestors whose new children could receive focus outside the scene.
      const hush = () => {
        for (let up: Element = top; up.parentElement && up !== document.body; up = up.parentElement) {
          for (const el of up.parentElement.children) {
            if (el !== up && el instanceof HTMLElement && !el.inert && !('world' in el.dataset)) {
              el.inert = true;
              mine.add(el);
            }
          }
        }
      };
      const observer = new MutationObserver(hush);
      for (let up: Element = top; up.parentElement && up !== document.body; up = up.parentElement) {
        observer.observe(up.parentElement, { childList: true });
      }
      hush();
      return () => { observer.disconnect(); for (const el of mine) el.inert = false; delete document.documentElement.dataset.sky; };
    });
  }

  function leave() {
    if (!departing) world.go({ stop: 'deep', near: uiStore.voyage!, people: uiStore.voyageFound });
  }
  function tap(event: PointerEvent) {
    if (!failed && event.button === 0 && event.target === event.currentTarget) hurryOnArrival = true;
  }
  function key(event: KeyboardEvent) {
    if (View || !uiStore.voyage || world.scene !== 'place') return;
    event.stopImmediatePropagation();
    if (departing || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); leave(); }
    else if (!failed && (event.key === 'Enter' || event.key === ' ') &&
        !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)) {
      event.preventDefault();
      hurryOnArrival = true;
    }
  }
</script>

<svelte:window onkeydowncapture={key} />

{#if View}
  <View {firstVisit} {isolate} />
{:else if uiStore.voyage}
  <div class="deep pl" use:isolate class:up={world.shown.place} inert={departing || !world.shown.place} role="dialog" tabindex="-1" aria-label="Deep space"
    style="--blend: {BLEND}ms" onpointerdown={tap}>
    <div class="behind"><VoyagePhoto id={uiStore.voyage} /></div>
    <button class="back" aria-label="Back out" onclick={leave}>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg>
    </button>
    {#if failed}
      <p role="alert">The 3D view didn’t load.</p>
      <small>{placeById(uiStore.voyage)?.credit}</small>
      <div class="actions">
        {#if !styleFailed}<button class="pl-go" onclick={load}>Try again</button>{/if}
        <button class:pl-go={styleFailed} class:pl-glass={!styleFailed} onclick={() => location.reload()}>Reload</button>
      </div>
    {:else}
      <i role="progressbar" aria-label="Loading"></i>
    {/if}
  </div>
{/if}

<style>
  .deep {
    position: fixed; inset: 0; z-index: 3000; background: #000;
    opacity: 0; transition: opacity var(--blend) ease-in-out;
    display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-start; gap: 16px;
    --edge: 40px; --low: 40px;
    padding: 22px calc(64px + env(safe-area-inset-right)) calc(var(--low) + 10px + env(safe-area-inset-bottom)) calc(var(--edge) + env(safe-area-inset-left));
    color: white; font: 400 16px/1.4 'Geist', system-ui, sans-serif;
  }
  .deep.up { opacity: 1; }
  .deep:not(.up) { pointer-events: none !important; }
  .behind { position: absolute; inset: 0; z-index: -1; opacity: 0.6; pointer-events: none; }
  small { font-size: 12px; }
  p { margin: 0; text-shadow: 0 1px 6px #000; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; }
  button:focus-visible { outline: 2px solid #fff; outline-offset: 3px; border-radius: 27px; }
  i { width: min(220px, 50vw); height: 2px; background: linear-gradient(90deg, #fff 6%, #fff4 0); pointer-events: none; }
  .back {
    position: absolute; top: calc(18px + env(safe-area-inset-top)); left: calc(var(--edge) - 16px + env(safe-area-inset-left));
    width: 48px; height: 48px; display: grid; place-items: center; padding: 0; background: none; color: #fff;
    border: none; cursor: pointer; filter: drop-shadow(0 0 5px #0009);
  }
  .back svg { width: 25px; height: 25px; opacity: 0.86; }
  @media (max-width: 760px) { .deep { --edge: 22px; --low: 24px; } }
  @media (orientation: landscape) and (max-height: 480px) { .deep { --edge: 20px; --low: 12px; } .back { top: calc(6px + env(safe-area-inset-top)); } }
  @media (prefers-reduced-motion: reduce) { .deep { transition: none; } }
</style>
