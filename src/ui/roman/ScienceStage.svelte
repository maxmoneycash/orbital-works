<script lang="ts">
  /**
   * The science stage's two canvases, over the 3D scene and under the words.
   * The stage draws as a function of the story's place (uiStore.romanStoryT)
   * every frame it is in view; see src/roman/stage/stage.ts.
   */
  import { uiStore } from '../../stores/ui.svelte';
  import { stageCover } from '../../scene/roman-story';
  import type { ScienceStage } from '../../roman/stage/stage';

  let gl = $state<HTMLCanvasElement | null>(null);
  let ann = $state<HTMLCanvasElement | null>(null);
  let on = $state(false);

  $effect(() => {
    if (!gl || !ann) return;
    let stage: ScienceStage | null = null;
    let raf = 0;
    let alive = true;
    const glEl = gl, annEl = ann;
    const layout = () => ({ width: window.innerWidth, height: window.innerHeight, dpr: Math.min(window.devicePixelRatio || 1, 2), mobile: uiStore.isMobile });
    const resize = () => stage?.resize(layout());
    // The stage's code and pictures load only once the story nears them.
    const loop = () => {
      if (!alive) return;
      const t = uiStore.romanStoryT;
      if (!stage && t > 11) {
        import('../../roman/stage/stage').then(({ ScienceStage }) => {
          if (!alive || stage) return;
          stage = new ScienceStage(glEl, annEl, uiStore.isMobile);
          stage.resize(layout());
          stage.preload();
          if (new URLSearchParams(location.search).has('record')) (window as unknown as { __stage: unknown }).__stage = stage;
        });
      }
      if (stage) on = stage.render(t, stageCover(t));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    addEventListener('resize', resize);
    // Recording draws the stage with each stepped frame, not on the page's own frames.
    uiStore.onRecordFrame = () => { if (stage) on = stage.render(uiStore.romanStoryT, stageCover(uiStore.romanStoryT)); };
    return () => {
      alive = false;
      uiStore.onRecordFrame = null;
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
      stage?.dispose();
    };
  });
</script>

<div class="stage" class:on aria-hidden="true">
  <canvas bind:this={gl}></canvas>
  <canvas bind:this={ann}></canvas>
</div>

<style>
  .stage { position: fixed; inset: 0; pointer-events: none; visibility: hidden; }
  .stage.on { visibility: visible; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
</style>
