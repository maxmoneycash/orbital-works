<script lang="ts">
  import { LINE } from '../world/stops';
  import { placeById } from '../voyage/places';

  let { initial, graphics }: { initial: string; graphics: boolean } = $props();
  const photos = LINE.map(({ id }) => placeById(id)!);
  const base = import.meta.env.BASE_URL + 'voyage/';
  let at = $state(0);
  let source = $state<'picture' | 'card' | null>('picture');
  const photo = $derived(photos[at]);

  function select(index: number) {
    at = (index + photos.length) % photos.length;
    source = 'picture';
  }

  $effect(() => select(Math.max(0, photos.findIndex(p => p.id === initial))));

  function step(event: KeyboardEvent) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
    if (event.key === 'ArrowRight') select(at + 1);
    else if (event.key === 'ArrowLeft') select(at - 1);
    else return;
    event.preventDefault();
  }
</script>

<svelte:window onkeydown={step} />
<main class="still-sky" aria-label="NASA photographs">
  {#key photo.id}
    {#if source}
      <img src="{base}{photo.id}/{source}.webp" style:object-position={photo.middle}
        alt={photo.kind} onerror={() => source = source === 'picture' ? 'card' : null} />
    {/if}
  {/key}
  <header>
    <span role="alert">{graphics ? '3D flight needs WebGL 2.' : 'The 3D view couldn’t load.'}</span>
    <button class="retry" onclick={() => location.reload()}>Retry 3D</button>
  </header>
  <div class="caption" aria-live="polite" aria-atomic="true">
    <p>{photo.far}</p>
    <h1>{photo.name}</h1>
    <p class="description">{photo.line}</p>
    <p class="credit">{source ? photo.credit : 'This photo is unavailable. Try another or reconnect.'}</p>
  </div>
  <nav aria-label="Browse NASA photographs">
    <button aria-label="Previous photo" onclick={() => select(at - 1)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7" /></svg>
    </button>
    <span>{at + 1} / {photos.length}</span>
    <button aria-label="Next photo" onclick={() => select(at + 1)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7" /></svg>
    </button>
  </nav>
</main>

<style>
  .still-sky {
    --edge: clamp(20px, 3.2vw, 48px);
    position: fixed;
    inset: 0;
    overflow-y: auto;
    touch-action: pan-y;
    isolation: isolate;
    display: grid;
    grid-template: auto minmax(72px, 1fr) auto / 1fr auto;
    gap: 16px;
    background: #040609;
    color: white;
    font: 400 16px/1.45 'Geist', system-ui, sans-serif;
    padding: max(16px, env(safe-area-inset-top)) max(var(--edge), env(safe-area-inset-right))
      max(var(--edge), env(safe-area-inset-bottom)) max(var(--edge), env(safe-area-inset-left));
  }
  img, .still-sky::before {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    z-index: -2;
  }
  .still-sky::before {
    content: '';
    z-index: -1;
    background: linear-gradient(#000c, transparent 28%, transparent 38%, #000e);
  }
  header, nav { display: flex; align-items: center; gap: 14px; font-size: 14px; }
  header { grid-column: 1 / -1; justify-content: space-between; }
  button {
    background: #0004;
    color: inherit;
    border-radius: 24px;
    height: 46px;
    min-width: 46px;
    display: grid;
    place-items: center;
    cursor: pointer;
    border: 1px solid #ffffff70;
    font: inherit;
    white-space: nowrap;
    touch-action: manipulation;
  }
  button:hover { background: #fff; color: #111; }
  button:focus-visible { outline: 2px solid #fff; outline-offset: 4px; }
  .retry { padding: 0 18px; }
  svg { width: 21px; stroke: currentColor; stroke-width: 1.6; fill: none; }
  .caption { grid-row: 3; align-self: end; text-shadow: 0 1px 16px #000; }
  nav { grid-row: 3; align-self: end; font-variant-numeric: tabular-nums; }
  p { margin: 0; }
  h1 {
    font: 400 clamp(54px, min(9vw, 15vh), 146px)/0.96 'Instrument Serif', Georgia, serif;
    letter-spacing: -0.025em;
    margin: 10px 0 18px;
    text-wrap: balance;
  }
  .description { max-width: 48ch; text-wrap: pretty; }
  .credit { margin-top: 10px; font-size: 12px; color: #fffc; }
  @media (max-width: 720px) {
    .still-sky { grid-template-columns: 1fr; font-size: 15px; }
    .caption { grid-column: 1; }
    nav { grid-row: 4; justify-content: space-between; gap: 16px; }
    h1 { font-size: clamp(44px, 15vw, 90px); }
  }
  @media (max-height: 480px) {
    .still-sky { grid-template-rows: auto 1fr auto; gap: 8px; }
    h1 { font-size: 40px; margin: 4px 0 8px; }
    .description { font-size: 14px; }
  }
</style>
