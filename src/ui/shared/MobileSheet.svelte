<script lang="ts">
  import { SheetGesture } from './sheet-gesture';
  import { fly } from 'svelte/transition';
  import { uiStore } from '../../stores/ui.svelte';
  import { ICON_CLOSE, ICON_BACK } from './icons';
  import { tick, type Snippet } from 'svelte';

  let {
    id,
    title = '',
    icon = undefined as Snippet | undefined,
    headerExtra = undefined as Snippet | undefined,
    footer = undefined as Snippet | undefined,
    tall = false,
    children,
  }: {
    id: string;
    title?: string;
    icon?: Snippet;
    headerExtra?: Snippet;
    footer?: Snippet;
    /** A sheet that is the main thing on screen (Command): taller, the globe still above it. */
    tall?: boolean;
    children: Snippet;
  } = $props();

  let open = $derived(uiStore.activeMobileSheet === id);
  let expanded = $state(false);
  let keyboard = $state.raw<{ top: number; inset: number; height: number } | null>(null);
  let short = $state(false);
  let inlineFooter = $derived(short && id === 'selection');
  let overflow = $state(false);
  let dragHeight = 0;
  let dragY = $state(0);
  let dragging = $state(false);
  let sheetEl: HTMLDivElement | undefined = $state();
  let body: HTMLDivElement | undefined = $state();
  const gesture = new SheetGesture(() => {
    dragging = false;
    dragY = 0;
  });
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  // Back recreates the parent buttons. Remember a name per visit, not a
  // detached element or a row index that can drift when live data changes.
  type Focus = { button?: string; opener?: HTMLElement };
  const focusByVisit = new WeakMap<typeof uiStore.mobileSheetPosition, Focus>();
  function buttonKey(button: HTMLButtonElement) {
    return button.id || button.getAttribute('aria-label') || button.textContent?.trim();
  }

  $effect(() => {
    const sheet = sheetEl;
    if (!open || !sheet) return;
    const visit = uiStore.mobileSheetPosition;
    const tab = document.querySelector<HTMLButtonElement>('.mobile-nav .nav-tab.active');
    const active = document.activeElement;
    const previous = focusByVisit.get(visit);
    const focus: Focus = previous ?? {};
    focusByVisit.set(visit, focus);
    const request = uiStore.windowOpener?.id === id ? uiStore.windowOpener : null;
    if (request) uiStore.windowOpener = null;
    const fromTab = !request && active === tab;
    const invoked = request?.element === active;
    if (invoked && !uiStore.canGoBack && active instanceof HTMLElement && active !== document.body) {
      focus.opener = active;
    }
    // A slow panel may arrive after the user has already moved on. Leave
    // the map and other controls alone, including on the first-visit tour.
    if (fromTab || invoked || active?.closest('.sheet[inert]') ||
        (active === document.body && (previous || uiStore.canGoBack))) {
      const matches = focus.button ? [...sheet.querySelectorAll<HTMLButtonElement>('button:enabled')]
        .filter(button => buttonKey(button) === focus.button) : [];
      const search = id === 'selection' && fromTab && !previous && tab?.matches(':focus-visible');
      const target = matches.length === 1 ? matches[0] :
        sheet.querySelector<HTMLElement>(search ? 'input[role="combobox"]' : '.sheet-close');
      target?.focus({ preventScroll: true });
    }
    const remember = (event: Event) => {
      const button = (event.target as Element).closest('button');
      focus.button = button ? buttonKey(button) : undefined;
    };
    sheet.addEventListener('focusin', remember);
    sheet.addEventListener('click', remember, true);
    return () => {
      sheet.removeEventListener('focusin', remember);
      sheet.removeEventListener('click', remember, true);
      // Effect teardown still sees the previous sheet. Let the swap settle
      // before distinguishing Back from a final close.
      void tick().then(() => {
        if (uiStore.isMobile && !uiStore.activeMobileSheet &&
            (sheet.contains(document.activeElement) || document.activeElement === document.body)) {
          const target = focus.opener?.isConnected ? focus.opener : tab;
          target?.focus({ preventScroll: true });
        }
      });
    };
  });

  $effect(() => {
    const sheet = sheetEl, scroller = body;
    if (!open || !sheet || !scroller) return;
    const position = uiStore.mobileSheetPosition;
    expanded = position.expanded;
    if (position.scrollTop) {
      void tick().then(() => { if (open && scroller.isConnected) scroller.scrollTop = position.scrollTop; });
    }
    const remember = () => { position.scrollTop = scroller.scrollTop; };
    scroller.addEventListener('scroll', remember);
    // On phones the keyboard can shrink and pan only the visual viewport.
    // Reserve that space inside the sheet so its measured footprint still
    // includes everything below the visible part of the globe.
    const viewport = window.visualViewport;
    let visibleHeight = window.innerHeight;
    const fitKeyboard = () => {
      const covered = viewport ? window.innerHeight - viewport.height : 0;
      const typing = !!viewport && covered > 80 && viewport.scale === 1 && sheet.matches(':focus-within');
      keyboard = typing ? {
        top: viewport.offsetTop,
        inset: Math.max(0, covered - viewport.offsetTop),
        height: viewport.height,
      } : null;
      // Some mobile browsers shrink the layout viewport itself.
      short = window.innerHeight <= 240 || (typing && viewport.height <= 172);
    };
    window.addEventListener('resize', fitKeyboard);
    viewport?.addEventListener('resize', fitKeyboard);
    viewport?.addEventListener('scroll', fitKeyboard);
    sheet.addEventListener('focusin', fitKeyboard);
    fitKeyboard();
    // Keep the globe in the visible part of the screen. Short sheets, safe
    // areas and the large Designer sheet all have different footprints.
    const observer = new ResizeObserver(() => {
      if (!open || !sheet.isConnected) return;
      // Command can sit beside the globe. Measure the actual footprint so
      // rotation and keyboard changes use the same geometry as the panel.
      const side = sheet.offsetWidth < window.innerWidth - 1;
      uiStore.measureMobileSheet(id, sheet.offsetHeight, side ? sheet.offsetWidth : 0);
      if (!expanded && !dragging) overflow = scroller.scrollHeight > scroller.clientHeight + 1;
      // The keyboard can finish opening after the browser has scrolled to
      // the field. Correct only the sheet's scroll, never the page or map.
      const height = keyboard?.height ?? window.innerHeight;
      const field = height < visibleHeight ? document.activeElement : null;
      visibleHeight = height;
      if (!dragging && field && scroller.contains(field) && field.matches('input, textarea')) {
        const clip = scroller.getBoundingClientRect();
        const rect = field.getBoundingClientRect();
        if (rect.height <= clip.height) {
          if (rect.top < clip.top) scroller.scrollTop += rect.top - clip.top;
          else if (rect.bottom > clip.bottom) scroller.scrollTop += rect.bottom - clip.bottom;
        }
      }
    });
    observer.observe(sheet, { box: 'border-box' });
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', remember);
      window.removeEventListener('resize', fitKeyboard);
      viewport?.removeEventListener('resize', fitKeyboard);
      viewport?.removeEventListener('scroll', fitKeyboard);
      sheet.removeEventListener('focusin', fitKeyboard);
      position.expanded = expanded;
      gesture.cancel();
      uiStore.measureMobileSheet(id, 0);
      expanded = overflow = false;
    };
  });

  function start(e: PointerEvent) {
    if (!gesture.begin(e)) return;
    // Measure at pickup. Focusing the handle may dismiss the keyboard.
    dragHeight = (sheetEl?.offsetHeight ?? 300) - (keyboard?.inset ?? 0);
    dragging = true;
  }

  function move(e: PointerEvent) {
    const dy = gesture.move(e);
    if (dy !== null) dragY = dy;
  }

  function finish(e: PointerEvent) {
    const action = gesture.end(e, dragHeight, expanded);
    if (action === 'expand' && overflow) expanded = true;
    if (action === 'collapse') expanded = false;
    if (action === 'close' && open) uiStore.closeMobileSheet();
  }

  function toggle(e: MouseEvent & { pointerId?: number }) {
    if (gesture.acceptsClick(e.detail, e.pointerId) && (expanded || overflow)) expanded = !expanded;
  }
</script>

{#if open}
  <div
    class="sheet"
    class:mission={id === 'command'}
    class:selection={id === 'selection'}
    bind:this={sheetEl}
    style:--pull={`${-dragY}px`}
    style:--occluded={`${keyboard?.inset ?? 0}px`}
    style:--viewport-top={`${keyboard?.top ?? 0}px`}
    style:transform={`translateY(${expanded ? 0 : Math.max(0, dragY)}px)`}
    class:dragging
    class:tall
    class:expanded
    class:keyboard={!!keyboard}
    class:short
    role="region"
    aria-label={title}
    transition:fly={{ y: 400, duration: motion.matches || uiStore.skipSheetTransition ? 0 : 250 }}
  >
    <button
      class="sheet-handle"
      aria-label={(expanded ? 'Collapse ' : 'Expand ') + title}
      aria-expanded={expanded}
      aria-disabled={!expanded && !overflow}
      tabindex={expanded || overflow ? 0 : -1}
      onpointerdown={start}
      onpointermove={move}
      onpointerup={finish}
      onpointercancel={e => gesture.cancel(e.pointerId)}
      onlostpointercapture={e => gesture.cancel(e.pointerId)}
      onclick={toggle}
    >
      <span class="handle-bar"></span>
    </button>
    <div class="sheet-titlebar">
      <span class="sheet-title">
        {#if icon}{@render icon()}{/if}
        <span class="title-name">{title}</span>
      </span>
      {#if headerExtra}{@render headerExtra()}{/if}
      <button class="sheet-close" aria-label={(uiStore.canGoBack ? 'Back from ' : 'Close ') + title} onclick={() => uiStore.closeMobileSheet()}>{@html uiStore.canGoBack ? ICON_BACK : ICON_CLOSE}</button>
    </div>
    <div class="sheet-body" bind:this={body}>
      {@render children()}
      {#if footer && inlineFooter}
        {@render footer()}
      {/if}
    </div>
    {#if footer && !inlineFooter}
      <div class="sheet-footer">
        {@render footer()}
      </div>
    {/if}
  </div>
{/if}

<style>
  .sheet {
    position: fixed;
    --under: calc(var(--mobile-nav-footprint) + env(safe-area-inset-bottom, 0px));
    bottom: 0;
    padding-bottom: var(--under);
    padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);
    left: 0;
    width: 100%;
    --compact: calc(35dvh + var(--under));
    --limit: min(66dvh, calc(100dvh - 90px - env(safe-area-inset-top, 0px)));
    max-height: clamp(var(--compact), calc(var(--compact) + var(--pull)), var(--limit));
    z-index: 500;
    background: color-mix(in srgb, var(--modal-bg) var(--glass-more, 84%), transparent);
    -webkit-backdrop-filter: blur(20px) saturate(1.4);
    backdrop-filter: blur(20px) saturate(1.4);
    border-radius: 22px 22px 0 0;
    display: flex;
    flex-direction: column;
    transition: transform 150ms ease-out, max-height 180ms ease-out;
  }
  .sheet.dragging {
    transition: none;
  }
  .sheet.tall { --compact: calc(46dvh + var(--under)); }
  /* Keep the first selected satellite below Search and its toolbar. */
  .sheet.selection { --compact: min(var(--limit), calc(max(35dvh, 232px) + var(--under))); }
  /* Reserve room for a field and a full result on short phones. Keep the
     map controls above even the expanded sheet. */
  @media (max-height: 500px) {
    .sheet, .sheet.tall {
      --limit: calc(100dvh - 54px - env(safe-area-inset-top, 0px));
      --compact: min(var(--limit), calc(max(50dvh, 172px) + var(--under)));
    }
  }
  @media (min-width: 520px) and (max-height: 500px) {
    /* Selection puts Search and its toolbar on one line here. */
    .sheet.selection { --compact: min(var(--limit), calc(max(50dvh, 182px) + var(--under))); }
  }
  .sheet.expanded { max-height: clamp(var(--compact), calc(var(--limit) + var(--pull)), var(--limit)); }
  .sheet.keyboard {
    --under: var(--occluded);
    --limit: calc(100dvh - var(--viewport-top) - env(safe-area-inset-top, 0px));
    --compact: min(var(--limit), calc(max(46dvh, 172px) + var(--under)));
    transition: none;
  }
  /* With less than a row left between header and nav, use the safe height
     and keep Close. There's nowhere to expand in either keyboard layout. */
  .sheet.short:not(.keyboard) {
    --under: env(safe-area-inset-bottom, 0px);
    max-height: calc(100dvh - env(safe-area-inset-top, 0px));
    transition: none;
  }
  .sheet.short .sheet-handle { display: none; }
  .sheet.short .sheet-titlebar { padding-block: 0; min-height: 34px; }
  .sheet.short .sheet-close::before { inset: -7px -12px; }
  @media (prefers-reduced-motion: reduce) { .sheet { transition: none; } }
  .sheet-handle {
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    flex: none;
    align-self: center;
    width: 90px;
    height: 22px;
    padding: 0;
    border: none;
    background: none;
    cursor: grab;
    touch-action: none;
  }
  .sheet-handle::before { content: ''; position: absolute; inset: -22px 0 0; }
  .sheet-handle:focus-visible, .sheet-close:focus-visible { outline: 2px solid var(--text); border-radius: 10px; }
  .sheet-handle:active { cursor: grabbing; }
  .handle-bar {
    width: 36px;
    height: 4px;
    border-radius: 2px;
    background: var(--text-ghost);
  }
  .sheet-titlebar {
    display: flex;
    align-items: center;
    padding: 2px 14px 8px;
    gap: 6px;
  }
  .sheet-title {
    font-size: 15px;
    color: var(--text);
    display: flex;
    align-items: center;
    gap: 5px;
    flex: 1;
    min-width: 0;
  }
  .title-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  :global(html:not([data-theme-style])) .sheet-title :global(.title-icon) { display: none; }
  .sheet-title :global(.title-icon) {
    display: inline-flex;
    align-items: center;
    line-height: 0;
  }
  .sheet-title :global(.title-icon svg) {
    width: 11px;
    height: 11px;
  }
  .sheet-close {
    flex: none;
    position: relative;
    background: none;
    border: none;
    color: var(--text-ghost);
    cursor: pointer;
    padding: 4px;
    display: flex;
    align-items: center;
  }
  .sheet-close::before { content: ''; position: absolute; inset: -16px -12px -8px; }
  .sheet-close:hover { color: var(--text-dim); }
  .sheet-close :global(svg) { width: 12px; height: 12px; }
  .sheet-body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 14px 14px;
    flex: 1;
    min-height: 0;
  }
  .sheet-footer {
    padding: 4px 14px 3px;
    padding-bottom: 6px;
  }
  .sheet-footer:not(:has(*)) {
    display: none;
  }
</style>
