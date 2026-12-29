<script lang="ts">
  /**
   * The career guide: a ring around the dashboard control the guided step
   * needs pressed next, with the step's name over it in the dock's own
   * tooltip chip. The control is the tracker's, and so is the press: the ring
   * lets clicks through and draws nothing else.
   */
  import { careerStore, STEPS, type Spot, type Step } from '../stores/career.svelte';
  import { gameStore } from '../stores/game.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { ViewMode } from '../types';

  // XP earned with Command shut: a chip rises over the Command tab (phone) or pill (dock) and fades.
  let earned = $state<{ text: string; x: number; y: number; key: number } | null>(null);
  $effect(() => {
    const r = careerStore.recent;
    if (!r || (careerStore.guiding && careerStore.guiding !== r.id)) return;
    const remaining = 2800 - (Date.now() - r.at);
    if (remaining <= 0) return;
    const open = uiStore.isMobile ? uiStore.activeMobileSheet === 'command' : gameStore.windowOpen;
    // Inside one of Roman's pictures there are other things where the button would be; Command says it later.
    if (open || uiStore.covered) return;
    const anchor = uiStore.isMobile
      ? [...document.querySelectorAll('.mobile-nav .nav-tab')].find((b) => b.textContent?.trim() === 'Command')
      : document.querySelector('.dock button[aria-label^="Command"]');
    const a = anchor?.getBoundingClientRect();
    if (!a || a.width < 2) return;
    const title = r.id === 'daily' ? 'Daily challenge' : STEPS.find((x) => x.id === r.id)?.title ?? '';
    earned = { text: `+${r.xp} XP · ${r.level ? `Level ${r.level}` : title}`, x: Math.max(8, a.left), y: a.top, key: r.at };
    const t = setTimeout(() => (earned = null), remaining);
    return () => { clearTimeout(t); earned = null; };
  });

  // Name the press that is possible now. Some steps take several presses.
  function cueFor(st: Step, el: Element) {
    if (el.matches('.dock .more')) return 'Open More tools';
    if (st.id === 'find-iss') return 'Find the ISS · 25544';
    if ((st.id === 'follow' || st.id === 'map') && (uiStore.orreryMode || uiStore.viewMode === ViewMode.VIEW_SKY)) return 'Return to the globe';
    if (st.id === 'follow' && uiStore.censusActive) return 'Close the census';
    if (el.matches('.expand-btn')) return 'Open satellite details';
    if (el.matches('.window-collapse')) return 'Expand Selection';
    if (el.matches('.dock button[aria-label^="Search satellites"], .sw input, .nav-tab[aria-label^="Sats"]') && !uiStore.selectedSatData.length) return 'Find a satellite first';
    if (st.id === 'follow') return 'Follow a satellite';
    if (st.id === 'map') return 'Show the map';
    return st.title;
  }

  type Box = { x: number; y: number; w: number; h: number; below: boolean; cue: string; spot: boolean; sheet: number };
  let box = $state<Box | null>(null);
  // A mission being planned or flown has the screen: the tour waits, except for the steps that are about missions.
  const step = $derived.by(() => {
    if (uiStore.covered || uiStore.romanStoryActive || uiStore.commandPaletteOpen || uiStore.infoModalOpen) return null;
    const st = careerStore.guiding ? STEPS.find((s) => s.id === careerStore.guiding) ?? null : null;
    // These buttons undo the action on a second press. Stop pointing as
    // soon as they succeed, without waiting for the next XP check.
    if (st && (st.id === 'map' || st.id === 'follow' || st.id === 'beam') && st.check?.()) return null;
    return st && gameStore.phase !== 'off' && st.chapter < 4 ? null : st;
  });

  $effect(() => {
    const st = step;
    if (!st) { box = null; return; }
    let raf = 0, el: Element | Spot | null = null, found = -1e9, covered = false, action = '';
    const rectOf = (x: Element | Spot) => x instanceof Element ? x.getBoundingClientRect() : { left: x.x, top: x.y, width: x.w, height: x.h, right: x.x + x.w, bottom: x.y + x.h };
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Look for the control a few times a second: windows open and close under it.
      // A spot on the globe moves with it: find it every frame.
      if (now - found > 250 || (el instanceof Element && !el.isConnected) || (el && !(el instanceof Element))) {
        found = now;
        const previous = el;
        try { el = st.point?.() ?? null; } catch { el = null; }
        // Under another window: say nothing rather than ring the window on top.
        covered = false;
        if (el instanceof Element) {
          // A sheet can be shorter than its menu. Reveal the next item once
          // on arrival, then leave the visitor free to scroll elsewhere.
          if (el !== previous && el.matches('.more-item, .sw button') && el.closest('.sheet:not([inert])')) {
            el.scrollIntoView({ block: 'nearest' });
          }
          action = cueFor(st, el);
          const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          covered = !!top && !el.contains(top) && !top.contains(el) && !top.closest('.guide');
        }
      }
      const r = el ? rectOf(el) : null;
      if (!r || covered || r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) {
        if (box) box = null;
        return;
      }
      const pad = 4, spot = !(el instanceof Element);
      const cue = spot ? (uiStore.isMobile ? (st.cue ?? st.title).replace('Double-click', 'Double-tap') : st.cue ?? st.title) : action;
      // A chip above a tab or the first field can cover the last row or
      // the sheet's title. Keep the ring on the control and the chip clear
      // of the sheet. With only the top toolbar left, just show the ring.
      const height = uiStore.mobileSheetHeight;
      const sheet = !spot && r.bottom > innerHeight - height ? height : 0;
      const next: Box = {
        x: Math.round(r.left - pad), y: Math.round(r.top - pad), w: Math.round(r.width + pad * 2), h: Math.round(r.height + pad * 2),
        below: !sheet && r.top < 70, cue: sheet && innerHeight - sheet < 96 ? '' : cue, spot, sheet,
      };
      if (!box || box.x !== next.x || box.y !== next.y || box.w !== next.w || box.h !== next.h || box.below !== next.below || box.cue !== next.cue || box.spot !== next.spot || box.sheet !== next.sheet) box = next;
    };
    raf = requestAnimationFrame(loop);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat ||
          e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || uiStore.activeMobileSheet ||
          (e.target instanceof Element && e.target.closest('dialog'))) return;
      careerStore.stopGuide();
    };
    addEventListener('keydown', key);
    return () => { cancelAnimationFrame(raf); removeEventListener('keydown', key); };
  });
</script>

{#if earned}
  {#key earned.key}
    <div class="earned" style="--x: {earned.x}px; top: {earned.y}px" aria-live="polite">{earned.text}</div>
  {/key}
{/if}

{#if step && box}
  <div class="guide" class:spot={box.spot} style="left: {box.x}px; top: {box.y}px; width: {box.w}px; height: {box.h}px" aria-hidden="true">
    {#if box.cue}
      <span class="cue" style:--center={`${box.x + box.w / 2}px`} class:below={box.below}
        class:above-sheet={!!box.sheet} style:--sheet={`${box.sheet}px`}>{box.cue}<b>+{step.xp} XP</b></span>
    {/if}
  </div>
{/if}

<style>
  .guide {
    position: fixed;
    z-index: 10000;
    /* The overlay turns pointer events back on for its children; the ring must never take a click. */
    pointer-events: none !important;
    border-radius: 10px;
    border: 1.5px solid #fff;
    box-shadow: 0 0 18px rgba(0, 0, 0, 0.5);
    transition: left .25s cubic-bezier(0.16, 1, 0.3, 1), top .25s cubic-bezier(0.16, 1, 0.3, 1), width .25s cubic-bezier(0.16, 1, 0.3, 1), height .25s cubic-bezier(0.16, 1, 0.3, 1);
  }
  /* A second ring breathes out from the first, so the eye finds it on a busy screen. */
  .guide::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: 12px;
    border: 1.5px solid #fff;
    animation: breathe 1.6s cubic-bezier(0.16, 1, 0.3, 1) infinite;
  }
  /* A satellite on the globe gets a round ring. */
  .guide.spot, .guide.spot::after { border-radius: 50%; }
  @keyframes breathe {
    from { opacity: 0.9; transform: scale(1); }
    to { opacity: 0; transform: scale(1.45); }
  }
  /* The step's name, in the dock's tooltip chip. */
  .cue {
    position: absolute;
    bottom: calc(100% + 10px);
    left: 50%;
    /* Keep the whole cue readable beside either screen edge. */
    transform: translateX(clamp(8px - var(--center), -50%, 100vw - var(--center) - 100% - 8px));
    display: flex;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--ui-bg) 94%, transparent);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    color: var(--text);
    font-size: 11px;
    line-height: 1;
    letter-spacing: 0.02em;
    white-space: nowrap;
  }
  .cue b { font-weight: inherit; color: var(--live, #44ff44); }
  .cue.below { bottom: auto; top: calc(100% + 10px); }
  .cue.above-sheet { position: fixed; left: var(--center); bottom: calc(var(--sheet) + 10px); }
  /* XP that landed with Command shut, over its tab or pill: rises a little, holds, fades. */
  .earned {
    position: fixed;
    z-index: 10000;
    pointer-events: none !important;
    left: var(--x);
    transform: translate(min(0px, 100vw - var(--x) - 100% - 8px), calc(-100% - 10px));
    padding: 6px 10px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--ui-bg) 94%, transparent);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    color: var(--live, #44ff44);
    font-size: 11px;
    line-height: 1;
    letter-spacing: 0.02em;
    white-space: nowrap;
    animation: earn 2.8s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  @keyframes earn {
    0% { opacity: 0; translate: 0 8px; }
    12% { opacity: 1; translate: 0 0; }
    80% { opacity: 1; translate: 0 0; }
    100% { opacity: 0; translate: 0 -6px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .earned { animation: none; }
    .guide { transition: none; }
    .guide::after { animation: none; opacity: 0; }
  }
</style>
