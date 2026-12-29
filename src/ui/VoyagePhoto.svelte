<script lang="ts">
  import { file } from '../voyage/load';

  let { id, alt = '', position = 'center', onmissing }: {
    id: string; alt?: string; position?: string; onmissing?: () => void;
  } = $props();

  // The gallery card can be available offline even when the full photo
  // isn't. Only request it after an error, and start fresh on selection.
  let src: string | null = $derived(file(id + '/picture.webp'));
  function fallback(event: Event) {
    const image = event.currentTarget as HTMLImageElement;
    if (!image.isConnected) return;
    const card = file(id + '/card.webp');
    if (src === card) { src = null; onmissing?.(); }
    else src = card;
  }
</script>

{#key id}
  {#if src}
    <img {src} {alt} style:object-position={position} onerror={fallback} />
  {/if}
{/key}

<style>
  img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
</style>
