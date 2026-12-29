<script lang="ts">
  import { worldStore } from '../stores/world.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import {
    ICON_STARSHIP, ICON_DATA_SOURCES, ICON_SELECTION, ICON_PASSES, ICON_TIME, ICON_MORE,
    ICON_OBSERVER, ICON_VIEW, ICON_SETTINGS, ICON_DATABASE, ICON_HELP, ICON_RADAR, ICON_SKY, ICON_FEEDBACK, ICON_DESIGNER, ICON_ANATOMY, ICON_CENSUS, ICON_TELEMETRY, ICON_PLANET } from './shared/icons';
  import { observerStore } from '../stores/observer.svelte';
  import { careerStore } from '../stores/career.svelte';

  const tabs: { id: string; label: string; icon: string }[] = [
    // The game is the front door on a phone: its own tab, first.
    { id: 'command', label: 'Command', icon: ICON_RADAR },
    { id: 'selection', label: 'Sats', icon: ICON_SELECTION },
    { id: 'passes', label: 'Passes', icon: ICON_PASSES },
    { id: 'time', label: 'Time', icon: ICON_TIME },
    { id: 'more', label: 'More', icon: ICON_MORE },
  ];

  const moreItems: { id: string; label: string; icon: string }[] = [
    { id: 'sources', label: 'Data sources', icon: ICON_DATA_SOURCES },
    { id: 'census', label: 'Orbital census', icon: ICON_CENSUS },
    { id: 'telemetry', label: 'Live telemetry', icon: ICON_TELEMETRY },
    { id: 'designer', label: 'Designer', icon: ICON_DESIGNER },
    { id: 'anatomy', label: 'Anatomy', icon: ICON_ANATOMY },
    { id: 'sat-database', label: 'SatNOGS Database', icon: ICON_DATABASE },
    { id: 'rotator', label: 'Rotator', icon: ICON_RADAR },
    { id: 'observer', label: 'Observer', icon: ICON_OBSERVER },
    { id: 'view', label: 'View', icon: ICON_VIEW },
    { id: 'feedback', label: 'Feedback', icon: ICON_FEEDBACK },
  ];

  // Map sub-sheets to their parent tab so the tab stays highlighted
  const childToTab: Record<string, string> = {
    'pass-filters': 'passes', 'polar-plot': 'passes', 'doppler': 'passes',
  };

  function isTabActive(tabId: string): boolean {
    const sheet = uiStore.activeMobileSheet;
    if (!sheet) return false;
    if (sheet === tabId) return true;
    // "More" highlights when active sheet isn't any direct tab or mapped to one
    if (tabId === 'more') {
      const resolved = childToTab[sheet] ?? sheet;
      return !tabs.some(t => t.id === resolved);
    }
    return childToTab[sheet] === tabId;
  }

  function onMoreItem(id: string) {
    uiStore.openMobileSheet(id);
  }
</script>

<nav class="mobile-nav" aria-label="Earth tools">
  {#each tabs as tab}
    <button
      class="nav-tab"
      class:active={isTabActive(tab.id)}
      aria-label={tab.id === 'selection' ? 'Sats · Search satellites' : undefined}
      aria-pressed={isTabActive(tab.id)}
      onclick={() => uiStore.switchMobileSheet(tab.id)}
    >
      <span class="nav-icon">{@html tab.icon}{#if tab.id === 'command' && careerStore.unseen}<i class="live" aria-hidden="true"></i>{/if}</span>
      <span class="nav-label">{tab.label}</span>
    </button>
  {/each}
</nav>

<MobileSheet id="more" title="More">
  <div class="more-menu">
    <button class="more-item" disabled={worldStore.riding} onclick={() => { uiStore.closeMobileSheet(); void worldStore.ride(); }}>
      <span class="more-icon">{@html ICON_STARSHIP}</span>
      <span class="more-label">Fly Starship</span>
    </button>
    {#each moreItems as item}
      <button class="more-item" onclick={() => onMoreItem(item.id)}>
        <span class="more-icon">{@html item.icon}</span>
        <span class="more-label">{item.label}</span>
      </button>
    {/each}
    {#if observerStore.isSet}
      <button class="more-item" onclick={() => { uiStore.closeMobileSheet(); uiStore.onToggleSkyView?.(); }}>
        <span class="more-icon">{@html ICON_SKY}</span>
        <span class="more-label">Sky View</span>
      </button>
    {/if}
    <button class="more-item" onclick={() => { uiStore.closeMobileSheet(); uiStore.onPlanetButtonClick?.(); }}>
      <span class="more-icon">
        {@html ICON_PLANET}
      </span>
      <span class="more-label">Solar System</span>
    </button>
    <button class="more-item" onclick={() => onMoreItem('settings')}>
      <span class="more-icon">{@html ICON_SETTINGS}</span>
      <span class="more-label">Settings</span>
    </button>
    <button class="more-item" onclick={() => uiStore.infoModalOpen = true}>
      <span class="more-icon">{@html ICON_HELP}</span>
      <span class="more-label">Help</span>
    </button>
  </div>
</MobileSheet>

<style>
  .mobile-nav {
    position: fixed;
    /* Floats clear of the screen edge rather than sitting on it, so the globe
       stays visible behind the blur. --mobile-nav-footprint accounts for both
       this offset and the bar's height. */
    bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    left: max(12px, env(safe-area-inset-left, 0px));
    right: max(12px, env(safe-area-inset-right, 0px));
    margin-inline: auto;
    max-width: 400px;
    height: 54px;
    z-index: 501;
    display: flex;
    align-items: stretch;
    padding: 5px;
    gap: 2px;
    border-radius: 20px;
    border: 0;
    background: color-mix(in srgb, var(--ui-bg) var(--glass, 64%), transparent);
    -webkit-backdrop-filter: blur(22px) saturate(1.6);
    backdrop-filter: blur(22px) saturate(1.6);
    box-shadow:
      inset 0 1px 0 color-mix(in srgb, var(--text) 9%, transparent),
      0 1px 2px rgba(0, 0, 0, 0.3),
      0 16px 44px rgba(0, 0, 0, 0.5);
  }
  /* An outgoing sheet is inert. Its tab must accept focus during the exit. */
  :global(#ui-overlay:has(.sheet:is(.keyboard, .short):not([inert]))) .mobile-nav { visibility: hidden; }
  /* Leave the column of destinations tappable down to the launch pad. */
  @media (max-height: 500px) and (min-width: 400px) {
    .mobile-nav { max-width: min(400px, calc(100% - 124px - 2 * env(safe-area-inset-right, 0px))); }
  }
  /* At high zoom the pad would cover More. Keep the tabs in place when
     the strip steps aside, so a second tap can close the same tool. */
  @media (max-width: 399px) and (max-height: 360px) {
    .mobile-nav {
      left: max(6px, env(safe-area-inset-left, 0px));
      right: calc(62px + env(safe-area-inset-right, 0px));
    }
  }
  /* Blur is expensive and, on a browser without it, a 72%-opaque bar over a
     moving globe is unreadable. Fall back to the opaque panel colour. */
  @supports not (backdrop-filter: blur(4px)) {
    .mobile-nav { background: var(--ui-bg); }
  }
  .nav-tab {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    background: none;
    border: none;
    border-radius: 15px;
    color: var(--text-faint);
    cursor: pointer;
    padding: 5px 0;
    min-width: 0;
    position: relative;
    -webkit-tap-highlight-color: transparent;
    transition: color .18s ease, background-color .18s ease;
  }
  @media (prefers-reduced-motion: no-preference) {
    .nav-tab :global(svg) { transition: transform .28s cubic-bezier(0.16, 1, 0.3, 1); }
    .nav-tab:active :global(svg) { transform: scale(0.9); }
  }
  @media (prefers-reduced-motion: reduce) { .nav-tab { transition: none; } }
  /* The active tab reads as a seated pill, which survives a busy globe behind
     the blur far better than a colour change on a 20px icon does. */
  .nav-tab.active {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .nav-tab:hover:not(.active) { color: var(--text-dim); background: color-mix(in srgb, var(--text) 7%, transparent); }
  .nav-icon { position: relative; display: flex; align-items: center; justify-content: center; }
  /* A career step done with the sheet shut: the live dot, as on the dock's Command pill. */
  .nav-icon .live { position: absolute; top: -2px; right: -5px; width: 6px; height: 6px; border-radius: 50%; background: var(--live, #44ff44); box-shadow: 0 0 8px var(--live, #44ff44); }
  .nav-icon :global(svg) { width: 23px; height: 23px; }
  .nav-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

  .more-menu {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px 8px;
  }
  @media (max-width: 309px) { .more-menu { grid-template-columns: 1fr; } }
  .more-item {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    border-radius: 10px;
    background: none;
    border: none;
    color: var(--text-dim);
    cursor: pointer;
    padding: 7px 6px;
    font-size: 14px;
    font-family: inherit;
    width: 100%;
    text-align: left;
  }
  .more-item:hover { color: var(--text); background: var(--row-highlight); }
  .more-icon { display: flex; align-items: center; flex-shrink: 0; }
  .more-icon :global(svg) { width: 18px; height: 18px; }
  .more-label { flex: 1; overflow-wrap: anywhere; }
  .more-item:focus-visible, .nav-tab:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }
</style>
