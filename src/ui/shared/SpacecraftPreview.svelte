<script lang="ts">
  import * as THREE from 'three';
  import { onMount } from 'svelte';
  import type { Part } from '../../data/spacecraft';
  import { spacecraftGesture } from './spacecraft-gesture';
  import { SpacecraftView } from './spacecraft-view';
  import { addSpacecraftLighting, configureRenderer, makeGlintComposer, makePreviewTextures, makeSpaceEnvironment } from '../../scene/spacecraft-render';
  import { worldStore } from '../../stores/world.svelte';
  import Button from './Button.svelte';

  let { parts, explode, deploy = 1, selected = $bindable(null), hovered = $bindable(null),
    dims = $bindable(null), designer = false, children }: {
    parts: Part[];
    explode: number;
    deploy?: number;
    selected?: string | null;
    hovered?: string | null;
    dims?: [number, number, number] | null;
    designer?: boolean;
    children?: import('svelte').Snippet;
  } = $props();

  let host: HTMLDivElement;
  let unavailable = $state(false);
  let active = $state(false);
  let preview = $state.raw<ReturnType<typeof createPreview> | null>(null);

  // Keep the pose when the renderer goes away during scrolling or context loss.
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const view = {
    theta: 0.75, phi: 1.12, zoom: 1, exploded: 0, deployed: 1, rotate: !still,
  };
  let previousParts: Part[] | undefined;
  function fail() { unavailable = true; }

  function createPreview(canvas: HTMLCanvasElement) {
    const scene = new THREE.Scene();
    const craft = new SpacecraftView();
    const { camera, model } = craft;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    let glint: ReturnType<typeof makeGlintComposer> = null;
    const grid = designer ? new THREE.GridHelper(20, 20, 0x2b4256, 0x1b2b38) : null;
    const textures = makePreviewTextures();
    function dispose() {
      craft.clear();
      textures.dispose();
      grid?.dispose();
      scene.environment?.dispose();
      for (const pass of glint?.composer.passes ?? []) pass.dispose();
      glint?.composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    }
    try {
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      configureRenderer(renderer);
      scene.environment = makeSpaceEnvironment(renderer);
      addSpacecraftLighting(scene);
      glint = makeGlintComposer(renderer, scene, camera);
      if (grid) {
        grid.material.transparent = true;
        grid.material.opacity = 0.4;
        scene.add(grid);
      }
      scene.add(model);
    } catch (error) {
      dispose();
      throw error;
    }

    function size() {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      glint?.setSize(w, h);
    }
    function build(list: Part[]) {
      const box = craft.build(list);
      if (!list.length) { dims = null; return; }
      textures.apply(model);
      dims = [box.x, box.y, box.z];
      if (grid) {
        grid.scale.setScalar(Math.max(0.25, Math.max(box.x, box.y, box.z) / 20));
      }
    }
    function highlight(id: string | null) {
      for (const group of model.children) {
        const bright = !id || group.userData.partId === id;
        group.traverse(object => {
          const material = (object as THREE.Mesh).material;
          if (!material) return;
          for (const m of Array.isArray(material) ? material : [material]) {
            m.userData.origOp ??= m.opacity;
            m.opacity = m.userData.origOp * (bright ? 1 : designer ? 0.18 : 0.22);
            m.transparent = m.opacity < 1;
          }
        });
      }
    }
    function draw(dt: number) {
      if (view.rotate) view.theta += dt * 0.14;
      view.exploded = still || Math.abs(explode - view.exploded) < 0.001 ? explode
        : view.exploded + (explode - view.exploded) * Math.min(1, dt * 7);
      view.deployed = still || Math.abs(deploy - view.deployed) < 0.001 ? deploy
        : view.deployed + (deploy - view.deployed) * Math.min(1, dt * 3.5);
      craft.pose(view);
      if (grid && model.children.length) {
        grid.position.set(craft.center.x, craft.bounds.min.y - 0.4, craft.center.z);
      }
      if (glint) glint.composer.render();
      else renderer.render(scene, camera);
    }
    function pick(e: PointerEvent): string | null {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return craft.pick(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    }
    let last = 0;
    let raf = 0;
    function invalidate() {
      if (!raf) raf = requestAnimationFrame(tick);
    }
    function tick(time: number) {
      raf = 0;
      const dt = Math.min(0.1, Math.max(0, time - last) / 1000);
      last = time;
      try { draw(dt); }
      catch { fail(); return; }
      if (view.rotate || Math.abs(explode - view.exploded) > 0.001 ||
        Math.abs(deploy - view.deployed) > 0.001) invalidate();
    }
    function stop() { cancelAnimationFrame(raf); dispose(); }
    return { size, build, highlight, pick, invalidate, stop };
  }

  onMount(() => {
    const observer = new IntersectionObserver(([entry]) => active = entry.isIntersecting);
    observer.observe(host);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (!active || worldStore.stop !== 'earth' || worldStore.scene !== 'space' || unavailable) return;
    const canvas = document.createElement('canvas');
    let scene: NonNullable<typeof preview>;
    try { scene = createPreview(canvas); }
    catch { fail(); return; }
    host.appendChild(canvas);
    preview = scene;
    const resize = new ResizeObserver(() => {
      try { scene.size(); scene.invalidate(); }
      catch { fail(); }
    });
    resize.observe(host);

    const events = new AbortController();
    const options = { signal: events.signal };
    spacecraftGesture(canvas, events.signal, {
      turn(dx, dy) {
        view.rotate = false;
        view.theta -= dx * 0.006;
        view.phi = Math.max(0.12, Math.min(3, view.phi - dy * 0.006));
        scene.invalidate();
      },
      tap(e) {
        const id = scene.pick(e);
        selected = id === selected ? null : id;
      },
      hover(e) { if (designer) hovered = e ? scene.pick(e) : null; },
    });
    function wheel(e: WheelEvent) {
      e.preventDefault();
      view.zoom = Math.max(designer ? 0.25 : 0.35, Math.min(3.2, view.zoom * (1 + e.deltaY * 0.0012)));
      scene.invalidate();
    }
    canvas.addEventListener('wheel', wheel, { ...options, passive: false });
    canvas.addEventListener('webglcontextlost', fail, options);

    return () => {
      resize.disconnect();
      events.abort();
      canvas.remove();
      scene.stop();
      hovered = null;
      preview = null;
    };
  });

  $effect(() => {
    if (parts !== previousParts) {
      previousParts = parts;
      view.zoom = 1;
      dims = null;
    }
    if (!preview) return;
    try { preview.build(parts); }
    catch { fail(); }
  });
  $effect(() => {
    void parts;
    preview?.highlight(selected ?? hovered);
    preview?.invalidate();
  });
  $effect(() => {
    void explode;
    void deploy;
    preview?.invalidate();
  });
</script>

<div class="model" bind:this={host}>
  {#if unavailable}
    <div class="retry" role="status">
      <p>The 3D preview is unavailable.</p>
      <Button size="sm" variant="ghost" onclick={() => { unavailable = false; }}>Retry preview</Button>
    </div>
  {:else}
    {@render children?.()}
  {/if}
</div>

<style>
  .model { position: absolute; inset: 0; }
  .model :global(canvas) { display: block; width: 100%; height: 100%; touch-action: pan-y; cursor: grab; }
  .model :global(canvas:active) { cursor: grabbing; }
  .retry { position: absolute; inset: 0; display: grid; gap: 10px; align-content: center; justify-items: center; }
  .retry p { margin: 0; color: var(--text-dim); font-size: 13px; }
</style>
