<script lang="ts" module>
  import { preferences, savedNumber } from '../../data/preferences';
  import { opensTrackerTool } from '../../world/stops';

  const WIN_PREFIX = 'orbital_win_';

  // Deferred windows read their saved state before the component loads.
  // Read each key only once, including after resizing across the sheet breakpoint.
  const restored = new Set<string>();
  export function restoreWindowOpen(id: string): boolean {
    if (!id || opensTrackerTool || restored.has(id)) return false;
    restored.add(id);
    return preferences.getItem(WIN_PREFIX + id + '_open2') === 'true';
  }

  // Shared z-index counter — must be in module scope so ALL instances share it
  let topZ = 100;

  // Registry of open window rects for collision avoidance + edge snapping
  const openWindows = new Map<string, { x: number; y: number; w: number; h: number }>();

  const SNAP_THRESHOLD = 12;

  function rectsOverlap(
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
    threshold = 40,
  ): boolean {
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return overlapX > threshold && overlapY > threshold;
  }

  function findFreePosition(
    prefX: number, prefY: number, w: number, h: number, selfKey: string,
  ): { x: number; y: number } {
    const STEP = 30;
    let cx = prefX, cy = prefY;
    for (let i = 0; i < 10; i++) {
      const cand = { x: cx, y: cy, w, h };
      let collides = false;
      for (const [k, rect] of openWindows) {
        if (k === selfKey) continue;
        if (rectsOverlap(cand, rect)) { collides = true; break; }
      }
      if (!collides) return { x: cx, y: cy };
      cx += STEP; cy += STEP;
      if (cx + w > window.innerWidth - 10) cx = 10;
      if (cy + h > window.innerHeight - 30) cy = 40;
    }
    return { x: cx, y: cy };
  }

  export function resetWindowLayout() {
    const keys = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(WIN_PREFIX)) keys.push(k);
      }
    } catch { /* A reload also resets an in-memory layout. */ }
    for (const k of keys) preferences.removeItem(k);
    location.reload();
  }
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { slide } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { ICON_CLOSE } from './icons';
  import { uiStore } from '../../stores/ui.svelte';

  const ICON_CHEVRON = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 4.5l3 3 3-3"/></svg>';

  // ── Component instance ──

  let {
    title = '',
    id = '',
    icon = undefined as any,
    headerExtra = undefined as any,
    footer = undefined as any,
    open = $bindable(true),
    focus = 0,
    expandOnFocus = false,
    clearTools = false,
    initialX = 10,
    initialY = 50,
    modal = false,
    noPad = false,
    footerPadding = '',
    rememberOpen = true,
    children,
  }: {
    title?: string;
    id?: string;
    icon?: any;
    headerExtra?: any;
    footer?: any;
    open?: boolean;
    focus?: number;
    /** External actions that need the contents, even after a collapsed session. */
    expandOnFocus?: boolean;
    /** Keep the right-hand Places strip and bottom toolbar usable alongside this window. */
    clearTools?: boolean;
    initialX?: number;
    initialY?: number;
    modal?: boolean;
    noPad?: boolean;
    footerPadding?: string;
    /** Restore and save whether the window was open. Off for a window its owner opens and closes. */
    rememberOpen?: boolean;
    children: any;
  } = $props();

  // Places is 44px wide, inset 16px. The tools dock is 44px high, inset 12px.
  // Keep the usual 10px gap inside those controls, including on a restored layout.
  const rightGap = $derived(clearTools ? 70 : 10);
  const bottomGap = $derived(clearTools ? 66 : 10);

  let x = $state(0);
  let y = $state(0);
  let zIndex = $state(++topZ);
  let dragging = $state(false);
  let collapsed = $state(false);
  let stableWidth = $state(0); // ratchets up — window never shrinks below its max observed width
  let dragOffX = 0;
  let dragOffY = 0;
  let windowEl: HTMLDivElement | undefined = $state();
  let initialized = false;
  let rightAnchored = $state(false); // true when window is snapped/positioned at right edge
  let rightOffset = 0; // distance from right viewport edge to window's right edge

  // Restore visibility once. A title change must never reopen a dismissed window.
  untrack(() => {
    if (!modal && rememberOpen && restoreWindowOpen(id || title)) open = true;
  });

  function showModal(dialog: HTMLDialogElement) {
    dialog.showModal();
    return { destroy: () => dialog.close() };
  }

  // Keep the globe interactive behind tool windows. Restoring a layout
  // or automatically showing a selection must not move keyboard focus.
  let opener: HTMLElement | null = null;
  $effect(() => {
    const el = windowEl;
    if (!el || modal || !open) return;
    void focus;
    const request = uiStore.windowOpener;
    if (request?.id !== winKey) return;
    uiStore.windowOpener = null;
    const active = document.activeElement;
    if (active !== request.element || el.contains(active)) return;
    opener = active instanceof HTMLElement && active !== document.body ? active : null;
    el.focus({ preventScroll: true });
  });

  $effect.pre(() => {
    if (!open && opener) {
      if (windowEl?.contains(document.activeElement) && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
      opener = null;
    }
  });

  function dismiss(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    open = false;
  }

  // Snap guide state
  let snapV = $state<number | null>(null);
  let snapH = $state<number | null>(null);

  const winKey = $derived(id || title);

  // ── localStorage helpers ──

  function sKey(suffix: string): string {
    return `${WIN_PREFIX}${winKey}_${suffix}`;
  }

  /** Where it was put. A window too tall to fit there moves up, and comes back once it fits. */
  let homeY = 0;

  function savePosition() {
    if (!winKey) return;
    preferences.setItem(sKey('x'), String(Math.round(x)));
    preferences.setItem(sKey('y'), String(Math.round(homeY)));
    preferences.setItem(sKey('rAnchor'), rightAnchored ? String(Math.round(rightOffset)) : '');
  }

  function loadPosition(): { x: number; y: number } | null {
    if (!winKey) return null;
    const x = savedNumber(sKey('x'));
    const y = savedNumber(sKey('y'));
    if (x === null || y === null) return null;
    const offset = savedNumber(sKey('rAnchor'));
    if (offset !== null) {
      rightAnchored = true;
      rightOffset = offset;
    }
    return { x, y };
  }

  // ── Core functions ──

  function bringToFront() {
    zIndex = ++topZ;
  }

  function onTitlePointerDown(e: PointerEvent) {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest('button, input, select, a'))) return;
    dragging = true;
    dragOffX = e.clientX - x;
    dragOffY = e.clientY - y;
    bringToFront();
    e.preventDefault();
  }

  function onTitleDblClick() {
    collapsed = !collapsed;
    if (winKey) preferences.setItem(sKey('collapsed'), String(collapsed));
    requestAnimationFrame(updateRegistry);
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    const w = windowEl?.offsetWidth ?? 200;
    const h = windowEl?.offsetHeight ?? 100;
    let nx = e.clientX - dragOffX;
    let ny = e.clientY - dragOffY;

    // Clamp to viewport
    nx = Math.max(10, Math.min(window.innerWidth - w - rightGap, nx));
    ny = Math.max(10, Math.min(window.innerHeight - 30, ny));

    // Edge snapping
    const vTargets: number[] = [10, window.innerWidth - rightGap];
    const hTargets: number[] = [10, window.innerHeight - bottomGap];
    for (const [k, rect] of openWindows) {
      if (k === winKey) continue;
      vTargets.push(rect.x, rect.x + rect.w);
      hTargets.push(rect.y, rect.y + rect.h);
    }

    let sv: number | null = null;
    for (const vt of vTargets) {
      if (Math.abs(nx - vt) < SNAP_THRESHOLD) { nx = vt; sv = vt; break; }
      if (Math.abs(nx + w - vt) < SNAP_THRESHOLD) { nx = vt - w; sv = vt; break; }
    }
    let sh: number | null = null;
    for (const ht of hTargets) {
      if (Math.abs(ny - ht) < SNAP_THRESHOLD) { ny = ht; sh = ht; break; }
      if (Math.abs(ny + h - ht) < SNAP_THRESHOLD) { ny = ht - h; sh = ht; break; }
    }

    snapV = sv; snapH = sh;
    x = nx; y = homeY = ny;
  }

  function onPointerUp() {
    if (!dragging) return;
    dragging = false;
    snapV = null; snapH = null;
    // Keep a snapped window anchored on resize.
    const w = windowEl?.offsetWidth ?? 200;
    const distFromRight = window.innerWidth - (x + w);
    if (distFromRight <= Math.max(SNAP_THRESHOLD, rightGap)) {
      rightAnchored = true;
      rightOffset = distFromRight;
    } else {
      rightAnchored = false;
    }
    if (clearTools) clampToViewport();
    else savePosition();
    updateRegistry();
  }

  function clampToViewport() {
    if (!windowEl || dragging) return;
    const w = windowEl.offsetWidth;
    const h = windowEl.offsetHeight;
    const maxX = window.innerWidth - w - rightGap;
    const maxY = window.innerHeight - h - bottomGap;
    if (rightAnchored) {
      // Keep window pinned to the right edge
      x = Math.max(10, window.innerWidth - w - Math.max(rightOffset, rightGap));
    } else if (x > maxX) {
      x = Math.max(10, maxX);
    }
    y = homeY <= maxY ? homeY : Math.max(10, maxY);
    savePosition();
  }

  function updateRegistry() {
    if (windowEl && winKey) {
      if (!collapsed && windowEl.offsetWidth > stableWidth) {
        stableWidth = windowEl.offsetWidth;
      }
      openWindows.set(winKey, { x, y, w: windowEl.offsetWidth, h: windowEl.offsetHeight });
    }
  }

  // ── Open/close transition ──

  const motion = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  function windowTransition(_node: HTMLElement) {
    return {
      duration: motion?.matches ? 0 : 120,
      easing: cubicOut,
      css: (t: number) => `opacity: ${t}; transform: scale(${0.95 + 0.05 * t})`,
    };
  }

  // ── Lifecycle ──

  let ro: ResizeObserver | null = null;

  // Track open state: bring to front, uncollapse on open, persist
  let prevOpen = open;
  $effect(() => {
    if (open && !prevOpen) {
      zIndex = ++topZ;
      collapsed = false;
      if (winKey) preferences.setItem(sKey('collapsed'), 'false');
    } else if (open) {
      zIndex = ++topZ;
    }
    // Mounting a closed window on an invitation isn't a request to close
    // it on the next ordinary visit. Persist actual opens and closes.
    if ((open || prevOpen) && winKey && !modal && rememberOpen) preferences.setItem(sKey('open2'), String(open));
    prevOpen = open;
  });

  // External bring-to-front trigger — track focus value change
  let prevFocus = untrack(() => expandOnFocus ? 0 : focus);
  $effect(() => {
    if (focus !== prevFocus) {
      prevFocus = focus;
      bringToFront();
      if (expandOnFocus) {
        collapsed = false;
        if (winKey) preferences.setItem(sKey('collapsed'), 'false');
      }
    }
  });

  $effect(() => {
    const el = windowEl;
    if (!el) return;

    if (!initialized) {
      const saved = loadPosition();
      if (saved) {
        x = saved.x;
        y = saved.y;
      } else {
        // Resolve right-aligned windows (initialX >= 9000) and find free spot
        const isRightAligned = initialX >= 9000;
        const resolvedX = isRightAligned
          ? Math.max(10, window.innerWidth - (el.offsetWidth || 250) - rightGap)
          : initialX;
        if (isRightAligned) {
          rightAnchored = true;
          rightOffset = rightGap;
        }
        const resolvedY = Math.max(10, Math.min(window.innerHeight - 30, initialY));
        const estW = el.offsetWidth || 250;
        const estH = el.offsetHeight || 200;
        const free = findFreePosition(resolvedX, resolvedY, estW, estH, winKey);
        x = free.x;
        y = free.y;
      }
      // Restore collapsed state
      if (winKey) {
        const sc = preferences.getItem(sKey('collapsed'));
        if (sc === 'true') collapsed = true;
      }
      homeY = y;
      initialized = true;
    }

    requestAnimationFrame(() => { clampToViewport(); updateRegistry(); });

    ro?.disconnect();
    ro = new ResizeObserver(() => { clampToViewport(); updateRegistry(); });
    ro.observe(el);

    return () => {
      ro?.disconnect();
      openWindows.delete(winKey);
    };
  });

  onMount(() => {
    window.addEventListener('resize', clampToViewport);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('resize', clampToViewport);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  });
</script>

{#if open && modal}
  <dialog class="modal-overlay" aria-label={title} use:showModal onclose={() => open = false}>
    <div
      class="draggable-window modal-window"
      bind:this={windowEl}
      style="z-index:1000"
      transition:windowTransition
    >
      <div class="window-titlebar">
        <span class="window-title">
          {#if icon}{@render icon()}{/if}
          {title}
        </span>
        {#if headerExtra}{@render headerExtra()}{/if}
        <div class="window-controls">
          <button class="window-close" aria-label="Close {title}" onclick={(e) => e.currentTarget.closest('dialog')?.close()}>{@html ICON_CLOSE}</button>
        </div>
      </div>
      <div class="window-body" class:has-footer={!!footer} class:no-pad={noPad}>
        {@render children()}
      </div>
      {#if footer}
        <div class="window-footer" style={footerPadding ? `padding:${footerPadding}` : ''}>
          {@render footer()}
        </div>
      {/if}
    </div>
    <button class="modal-backdrop" tabindex="-1" aria-label="Dismiss {title}" onclick={(e) => e.currentTarget.closest('dialog')?.close()}></button>
  </dialog>
{:else if open}
  <div
    class="draggable-window"
    role="dialog" aria-label={title} tabindex="-1" onkeydown={dismiss}
    bind:this={windowEl}
    style="left:{x}px;top:{y}px;z-index:{zIndex}{stableWidth ? `;min-width:${stableWidth}px` : ''}"
    transition:windowTransition
    onfocusin={bringToFront}
    onpointerdown={bringToFront}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="window-titlebar" onpointerdown={onTitlePointerDown} ondblclick={onTitleDblClick}>
      <span class="window-title">
        {#if icon}{@render icon()}{/if}
        {title}
      </span>
      {#if headerExtra}{@render headerExtra()}{/if}
      <div class="window-controls">
        <button class="window-collapse" class:collapsed aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
          title={collapsed ? 'Expand' : 'Collapse'} onclick={onTitleDblClick}>{@html ICON_CHEVRON}</button>
        <button class="window-close" aria-label="Close {title}" onclick={() => open = false}>{@html ICON_CLOSE}</button>
      </div>
    </div>
    {#if !collapsed}
      <div class="window-collapsible" transition:slide={{ duration: motion?.matches ? 0 : 150 }}>
        <div class="window-body" class:has-footer={!!footer} class:no-pad={noPad}>
          {@render children()}
        </div>
        {#if footer}
          <div class="window-footer" style={footerPadding ? `padding:${footerPadding}` : ''}>
            {@render footer()}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if dragging && snapV !== null}
  <div class="snap-guide-v" style="left:{snapV}px"></div>
{/if}
{#if dragging && snapH !== null}
  <div class="snap-guide-h" style="top:{snapH}px"></div>
{/if}

<style>
  .draggable-window:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .window-controls button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .modal-overlay::backdrop { background: transparent; }
  .modal-backdrop {
    position: absolute;
    inset: 0;
    border: 0;
    background: none;
  }
  .modal-overlay[open] {
    margin: 0;
    box-sizing: border-box;
    padding: max(10px, env(safe-area-inset-top)) 0 max(10px, env(safe-area-inset-bottom));
    border: 0;
    max-height: none;
    max-width: none;
    color: inherit;
    position: fixed;
    top: 0; left: 0; width: 100%; height: 100%;
    z-index: 999;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--modal-overlay);
    pointer-events: auto;
  }
  .draggable-window {
    position: absolute;
    pointer-events: auto;
    background: var(--modal-bg);
    border: 1px solid var(--border);
    font-size: 13px;
    color: var(--text-muted);
    min-width: 200px;
    max-width: calc(100vw - 20px);
  }
  .modal-window {
    position: relative;
    display: flex;
    flex-direction: column;
    max-height: 100%;
    width: 90%;
    max-width: 420px;
  }
  .modal-window .window-titlebar { flex-shrink: 0; }
  .modal-window .window-body { overflow: auto; overscroll-behavior: contain; }
  .window-titlebar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px;
    cursor: grab;
    user-select: none;
    border-bottom: 1px solid var(--border);
    background: var(--ui-bg);
  }
  .window-titlebar:active { cursor: grabbing; }
  .window-title {
    font-size: 11px;
    color: var(--text-ghost);
    text-transform: uppercase;
    letter-spacing: 1px;
    font-weight: normal;
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .window-controls {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
    margin: -3px 0 -3px 4px;
  }
  .window-collapse, .window-close {
    background: none;
    border: none;
    color: var(--text-ghost);
    cursor: pointer;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    min-height: 24px;
  }
  @media (pointer: coarse), (max-width: 767px) {
    .modal-window .window-close { min-width: 44px; min-height: 44px; }
  }
  .window-collapse :global(svg), .window-close :global(svg) { width: 10px; height: 10px; }
  .window-collapse:hover, .window-close:hover { color: var(--text-dim); }
  .window-collapse :global(svg) { transition: transform 0.15s ease-out; }
  .window-collapse.collapsed :global(svg) { transform: rotate(-90deg); }
  @media (prefers-reduced-motion: reduce) {
    .window-collapse :global(svg) { transition: none; }
  }
  .window-title :global(.title-icon) {
    display: inline-flex;
    align-items: center;
    line-height: 0;
    margin-top: -2px;
  }
  .window-title :global(.title-icon svg) {
    width: 11px;
    height: 11px;
  }

  .window-body {
    padding: 12px 14px;
  }
  .window-body.no-pad {
    padding: 0;
  }
  .window-footer {
    border-top: 1px solid var(--border);
    padding: 5px 14px;
  }
  .window-footer:not(:has(*)) {
    display: none;
  }

  :global(html:not([data-theme-style])) .draggable-window { border: 0; border-radius: 18px; background: color-mix(in srgb, var(--modal-bg) var(--glass, 64%), transparent); -webkit-backdrop-filter: blur(28px) saturate(1.5); backdrop-filter: blur(28px) saturate(1.5); box-shadow: 0 24px 70px rgba(0, 0, 0, 0.45); }
  :global(html:not([data-theme-style])) .window-titlebar { padding: 12px 14px 0 16px; border-bottom: 0; background: none; }
  :global(html:not([data-theme-style])) .window-title { font-size: 13px; color: var(--text); text-transform: none; letter-spacing: 0; }
  :global(html:not([data-theme-style])) .window-title :global(.title-icon) { display: none; }
  :global(html:not([data-theme-style])) .window-body:not(.no-pad) { padding: 10px 16px 16px; }
  :global(html:not([data-theme-style])) .window-body.no-pad { margin-top: 8px; border-radius: 0 0 18px 18px; overflow: hidden; }
  :global(html:not([data-theme-style])) .window-footer { border-top: 0; padding: 0 16px 13px; }
  @supports not (backdrop-filter: blur(4px)) { :global(html:not([data-theme-style])) .draggable-window { background: var(--modal-bg); } }

  /* Snap guide lines */
  .snap-guide-v {
    position: fixed;
    top: 0;
    width: 1px;
    height: 100vh;
    background: var(--snap-guide);
    pointer-events: none;
    z-index: 9998;
  }
  .snap-guide-h {
    position: fixed;
    left: 0;
    height: 1px;
    width: 100vw;
    background: var(--snap-guide);
    pointer-events: none;
    z-index: 9998;
  }
</style>
