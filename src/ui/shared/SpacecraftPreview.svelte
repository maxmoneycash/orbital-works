<script lang="ts">
  import * as THREE from 'three';
  import { onMount } from 'svelte';
  import type { Part } from '../../data/spacecraft';
  import { assemble, buildPart } from '../../data/spacecraft-geometry';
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

  function clearParts(group: THREE.Group) {
    group.traverse(object => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      if (mesh.material) {
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of list) material.dispose();
      }
    });
    group.clear();
  }

  // Keep the pose when the renderer goes away during scrolling or context loss.
  const view = {
    theta: 0.75, phi: 1.12, zoom: 1, fit: 10, scale: 1,
    exploded: 0, deployed: 1, rotate: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
  let previousParts: Part[] | undefined;
  function fail() { unavailable = true; }

  function createPreview(canvas: HTMLCanvasElement) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 3000);
    const model = new THREE.Group();
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    let glint: ReturnType<typeof makeGlintComposer> = null;
    const grid = designer ? new THREE.GridHelper(20, 20, 0x2b4256, 0x1b2b38) : null;
    const textures = makePreviewTextures();
    function dispose() {
      clearParts(model);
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
      clearParts(model);
      if (!list.length) { dims = null; return; }
      const { placed, bg } = assemble(list);
      for (const pl of placed) {
        const g = buildPart(pl.part, bg);
        g.position.copy(pl.pos);
        g.userData = {
          partId: pl.part.id, base: pl.pos.clone(), dir: new THREE.Vector3().fromArray(pl.dir),
          rank: pl.rank, deployable: designer && pl.part.geom?.kind === 'wing',
        };
        model.add(g);
      }
      textures.apply(model);
      const box = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
      dims = [box.x, box.y, box.z];
      const span = Math.max(box.x, box.y, box.z) || 3;
      view.scale = Math.max(0.9, span * 0.16);
      view.fit = span * (designer ? 1.6 : 1.5);
      if (grid) {
        grid.scale.setScalar(Math.max(0.25, span / 20));
        grid.position.y = -box.y / 2 - 0.4;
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
      view.exploded += (explode - view.exploded) * Math.min(1, dt * 7);
      view.deployed += (deploy - view.deployed) * Math.min(1, dt * 3.5);
      for (const p of model.children) {
        const u = p.userData;
        const k = view.exploded * (0.55 + u.rank * 0.42) * view.scale;
        p.position.copy(u.base).addScaledVector(u.dir, k);
        if (u.deployable) p.scale.x = 0.05 + 0.95 * view.deployed;
      }
      const distance = view.fit * view.zoom;
      camera.position.set(
        distance * Math.sin(view.phi) * Math.sin(view.theta),
        distance * Math.cos(view.phi),
        distance * Math.sin(view.phi) * Math.cos(view.theta),
      );
      camera.lookAt(0, 0, 0);
      if (glint) glint.composer.render();
      else renderer.render(scene, camera);
    }
    const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
    function pick(e: PointerEvent): string | null {
      const r = canvas.getBoundingClientRect();
      pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
      ray.setFromCamera(pointer, camera);
      let hit: THREE.Object3D | null = ray.intersectObjects(model.children, true)[0]?.object;
      while (hit && !hit.userData.partId) hit = hit.parent;
      return hit?.userData.partId ?? null;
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

    let drag: { id: number; x: number; y: number; moved: boolean } | null = null;
    function start(e: PointerEvent) {
      if (drag || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    }
    function move(e: PointerEvent) {
      if (!drag) { if (designer) hovered = scene.pick(e); return; }
      if (drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) <= 3) return;
      drag.moved = true;
      view.rotate = false;
      scene.invalidate();
      drag.x = e.clientX;
      drag.y = e.clientY;
      view.theta -= dx * 0.006;
      view.phi = Math.max(0.12, Math.min(3, view.phi - dy * 0.006));
    }
    function end(e: PointerEvent) {
      if (e.pointerId !== drag?.id) return;
      if (e.type === 'pointerup' && !drag.moved && designer) {
        const id = scene.pick(e);
        selected = id === selected ? null : id;
      }
      drag = null;
    }
    function wheel(e: WheelEvent) {
      e.preventDefault();
      view.zoom = Math.max(designer ? 0.25 : 0.35, Math.min(3.2, view.zoom * (1 + e.deltaY * 0.0012)));
      scene.invalidate();
    }
    const events = new AbortController();
    const options = { signal: events.signal };
    canvas.addEventListener('pointerdown', start, options);
    canvas.addEventListener('pointermove', move, options);
    canvas.addEventListener('pointerup', end, options);
    canvas.addEventListener('pointercancel', end, options);
    canvas.addEventListener('lostpointercapture', end, options);
    canvas.addEventListener('pointerleave', () => { hovered = null; }, options);
    canvas.addEventListener('wheel', wheel, { ...options, passive: false });
    canvas.addEventListener('webglcontextlost', fail, options);
    window.addEventListener('blur', () => { drag = null; }, options);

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
