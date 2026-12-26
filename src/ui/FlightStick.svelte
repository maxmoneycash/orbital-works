<script lang="ts">
  import { thumb, type Drag } from '../voyage/hands';

  let { stick }: { stick: Drag } = $props();
  const push = $derived(thumb(stick.dx, stick.dy, innerWidth, innerHeight));
</script>

{#if push.x || push.y}
  <div class="stick" aria-hidden="true" style:left={stick.x + 'px'} style:top={stick.y + 'px'}>
    <i style:transform={`translate(${push.x * 30}px, ${-push.y * 30}px)`}></i>
  </div>
{/if}

<style>
  .stick { position: absolute; width: 0; height: 0; pointer-events: none; }
  .stick::before { content: ''; position: absolute; inset: -46px; border-radius: 50%; background: radial-gradient(#ffffff0d, #ffffff29); box-shadow: 0 2px 14px #0002; }
  i { position: absolute; left: -17px; top: -17px; width: 34px; height: 34px; border-radius: 50%; background: #fffc; box-shadow: 0 2px 8px #0003; }
</style>
