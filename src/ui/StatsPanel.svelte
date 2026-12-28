<script lang="ts">
  import { uiStore } from '../stores/ui.svelte';
  import { sourcesStore } from '../stores/sources.svelte';
  import { ViewMode } from '../types';
  import { ICON_2D, ICON_3D, ICON_SKY } from './shared/icons';
  import { getElevation, isElevationLoaded } from '../astro/elevation';

  function formatCoord(val: number, pos: string, neg: string): string {
    const dir = val >= 0 ? pos : neg;
    return `${Math.abs(val).toFixed(1)}°${dir}`;
  }

  let showButton = $derived(sourcesStore.enabledSources.some(src => src.type !== 'text'));
  let buttonTitle = $derived(uiStore.tleLoadState === 'failed' ? 'Retry TLE fetch' : 'Refresh TLE data');
  let staleAt = $derived(sourcesStore.oldestStaleAt);
  const futureTimestamp = $derived(staleAt != null && sourcesStore.ageSince(staleAt) < 0);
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
      {#if sourcesStore.loading}
        Loading
      {:else if cachedTime}
        <span class="warning" title={'Data fetched ' + cachedTime}>{futureTimestamp ? 'Check clock' : 'Stale data'}<span class="timestamp"> · {cachedTime}</span></span>
      {:else if uiStore.tleLoadState === 'failed'}
        <span class="warning">Source unavailable</span>
      {/if}
    </span>
    {#if showButton}
      <button class="refresh-btn" disabled={sourcesStore.loading} title={buttonTitle} aria-label={buttonTitle} onclick={() => uiStore.onRefreshTLE?.()}>↻</button>
    {/if}
  </span>
  {#if uiStore.isMobile}
    <button class="mode-toggle" aria-label={uiStore.viewMode === ViewMode.VIEW_3D ? 'Show the map' : 'Show the globe'} disabled={uiStore.viewMode === ViewMode.VIEW_SKY} onclick={() => uiStore.onToggleViewMode?.()}>
      {@html uiStore.viewMode === ViewMode.VIEW_SKY ? ICON_SKY : uiStore.viewMode === ViewMode.VIEW_3D ? ICON_2D : ICON_3D}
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
