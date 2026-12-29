<script lang="ts">
  import { uiStore } from '../stores/ui.svelte';
  import { sourcesStore } from '../stores/sources.svelte';
  import { ViewMode } from '../types';
  import { ICON_2D, ICON_3D } from './shared/icons';
  import { getElevation, isElevationLoaded } from '../astro/elevation';

  function formatCoord(val: number, pos: string, neg: string): string {
    const dir = val >= 0 ? pos : neg;
    return `${Math.abs(val).toFixed(1)}°${dir}`;
  }

  // Map switching is unavailable in Sky and the Solar System. Use the
  // same button to return to the globe, then offer the map again.
  const toMap = $derived(uiStore.viewMode === ViewMode.VIEW_3D && !uiStore.orreryMode);
  function switchView() {
    if (uiStore.orreryMode) uiStore.onNavigateTo?.('earth');
    else if (uiStore.viewMode === ViewMode.VIEW_SKY) uiStore.onToggleSkyView?.();
    else uiStore.onToggleViewMode?.();
  }

  const enabled = $derived(sourcesStore.enabledSources);
  const states = $derived(enabled.map(src => sourcesStore.loadStates.get(src.id)));
  const retry = $derived(states.some(s => s?.status === 'error' || s?.partial));
  const showButton = $derived(retry || enabled.some(src => src.type !== 'text'));
  const buttonTitle = $derived(retry ? 'Retry loading sources' : 'Refresh TLE data');
  const refreshing = $derived(states.some(s => s?.status === 'loading' && s.fetchedAt != null));
  // An older fallback from a second feed must not hide a future timestamp.
  const clockAt = $derived(states.find(s => s && sourcesStore.staleReason(s) === 'clock')?.fetchedAt);
  const staleAt = $derived(clockAt ?? sourcesStore.oldestStaleAt);
  const warning = $derived.by(() => {
    const missing = states.filter(s => s?.status === 'error').length;
    const partial = states.some(s => s?.partial);
    if (clockAt != null) return partial || missing ? 'Partial · check clock' : 'Check clock';
    if (partial) return staleAt != null ? 'Partial data · stale' : 'Partial data';
    if (staleAt != null) return missing ? `Stale · ${missing} missing` : 'Stale data';
    if (!missing) return '';
    if (missing === enabled.length) return missing === 1 ? 'Source unavailable' : 'Sources unavailable';
    return missing === 1 ? '1 source missing' : `${missing} sources missing`;
  });
  let cachedTime = $derived(staleAt == null ? '' : new Date(staleAt).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }));
  let cursorElev = $derived(
    uiStore.cursorLatLon && isElevationLoaded()
      ? getElevation(uiStore.cursorLatLon.lat, uiStore.cursorLatLon.lon)
      : null
  );
</script>

<div class="stats-panel" class:phone={uiStore.isMobile}>
  <span class="hud-line">
    <span role="status">
      {#if sourcesStore.loading && enabled.length}
        {refreshing ? 'Refreshing' : 'Loading'}
      {:else if warning}
        <span class="warning" title={cachedTime ? 'Data fetched ' + cachedTime : undefined}>{warning}{#if cachedTime}<span class="timestamp"> · {cachedTime}</span>{/if}</span>
      {/if}
    </span>
    {#if showButton}
      <button class="refresh-btn" disabled={sourcesStore.loading} title={buttonTitle} aria-label={buttonTitle} onclick={() => uiStore.onRefreshTLE?.()}>↻</button>
    {/if}
  </span>
  {#if uiStore.isMobile}
    <button class="mode-toggle" aria-label={toMap ? 'Show the map' : 'Show the globe'} onclick={switchView}>
      {@html toMap ? ICON_2D : ICON_3D}
    </button>
  {/if}
  <div class="coords" class:visible={uiStore.cursorLatLon !== null && uiStore.observerWindowOpen}>
    {#if uiStore.cursorLatLon}
      {formatCoord(uiStore.cursorLatLon.lat, 'N', 'S')}, {formatCoord(uiStore.cursorLatLon.lon, 'E', 'W')}{#if cursorElev !== null}, {cursorElev}m{/if}
    {:else}
      &nbsp;
    {/if}
  </div>
</div>

<style>
  .stats-panel {
    position: absolute;
    top: 7px;
    right: 10px;
    text-align: right;
  }
  .hud-line {
    font-size: 12px;
    color: var(--scene-text);
    white-space: nowrap;
  }
  .warning { color: var(--warning-bright); text-shadow: 0 1px 4px #000; }
  .refresh-btn:disabled { opacity: 0.5; cursor: default; }
  .refresh-btn {
    background: none;
    border: none;
    color: var(--scene-text);
    cursor: pointer;
    font-size: 14px;
    min-width: 28px;
    min-height: 28px;
    padding: 0 2px;
    line-height: 1;
  }
  .refresh-btn:hover {
    color: var(--text);
  }
  .coords {
    color: var(--scene-text);
    font-size: 12px;
    margin-top: 1px;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .coords.visible {
    opacity: 1;
  }
  .mode-toggle {
    background: none;
    border: 0;
    color: var(--scene-text);
    filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.6));
    width: 36px;
    height: 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    margin-left: auto;
    margin-top: 9px;
  }
  .mode-toggle:hover { color: var(--text); }
  .mode-toggle :global(svg) { width: 20px; height: 20px; }
  .stats-panel.phone {
    right: calc(10px + env(safe-area-inset-right, 0px));
    top: calc(5px + env(safe-area-inset-top, 0px));
  }
  .phone .coords, .phone .timestamp { display: none; }
  .phone .hud-line { font-size: 11px; }
  .phone .refresh-btn, .phone .mode-toggle { width: 44px; height: 44px; }
  /* At 320px high the top of the places strip is already at y=60. */
  @media (max-height: 500px) {
    .stats-panel.phone { display: flex; align-items: center; }
    .phone .mode-toggle { margin: 0; }
  }
  @media (max-height: 300px) {
    .stats-panel.phone { right: calc(62px + env(safe-area-inset-right, 0px)); }
  }
</style>
