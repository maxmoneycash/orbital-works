<!--
  Starship, over the tracker. 'launch' plays one flight that carries LOOKOUT-1
  to orbit, then hands the globe back; 'free' is the whole of Starship
  Evolution. It is its own page in public/starship-evolution, in a frame, and
  the globe stops drawing behind it (app.ts), so only one scene runs at a time.
-->
<script lang="ts">
  import { uiStore } from '../stores/ui.svelte';
  import { gameStore } from '../stores/game.svelte';
  import { careerStore } from '../stores/career.svelte';

  let frame: HTMLIFrameElement | undefined = $state();
  const mode = $derived(uiStore.starship);

  function leave(flown = false) {
    const m = uiStore.starship;
    uiStore.starship = null;
    if (flown) careerStore.mark('starship');
    if (m === 'launch') gameStore.launch();
  }
  function onMessage(e: MessageEvent) {
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || e.data?.src !== 'starship') return;
    if (e.data.phase === 'done') leave(true);
    // No 3D here: the satellite still launches.
    else if (e.data.phase === 'fail' && mode === 'launch') leave();
  }
  function onKey(e: KeyboardEvent) { if (mode && e.key === 'Escape') leave(); }
</script>

<svelte:window onmessage={onMessage} onkeydown={onKey} />

{#if mode}
  <div class="starship" role="dialog" aria-label={mode === 'launch' ? 'Starship launch' : 'Starship Evolution'}>
    <iframe bind:this={frame} title={mode === 'launch' ? 'Starship launch' : 'Starship Evolution'} allow="autoplay; fullscreen"
      src="/starship-evolution/index.html{mode === 'launch' ? '?launch' : ''}"></iframe>
    {#if mode === 'launch'}<p class="aboard">LOOKOUT-1 is aboard</p>{/if}
    <button class="leave" onclick={() => leave()}>{mode === 'launch' ? 'Skip to orbit' : 'Back to tracker'}</button>
  </div>
{/if}

<style>
  .starship { position: fixed; inset: 0; z-index: 3000; background: #03050b; animation: in 0.4s ease-out; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  .aboard, .leave { position: absolute; top: calc(16px + env(safe-area-inset-top)); margin: 0; font: inherit; font-size: 13px; line-height: 44px; color: #fff; }
  .aboard { left: 20px; pointer-events: none; text-shadow: 0 1px 8px rgba(0, 0, 0, 0.8); }
  .leave { right: 16px; padding: 0 16px; background: rgba(0, 0, 0, 0.6); border: 1px solid rgba(255, 255, 255, 0.35); cursor: pointer; }
  .leave:hover { border-color: #fff; }
  .leave:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  @keyframes in { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .starship { animation: none; } }
</style>
