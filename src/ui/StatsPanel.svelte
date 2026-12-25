<script lang="ts">
  import { uiStore } from '../stores/ui.svelte';
  import { ViewMode } from '../types';
  import { ICON_2D, ICON_3D, ICON_SKY } from './shared/icons';
  import { getElevation, isElevationLoaded } from '../astro/elevation';

  function formatCoord(val: number, pos: string, neg: string): string {
    const dir = val >= 0 ? pos : neg;
    return `${Math.abs(val).toFixed(1)}°${dir}`;
  }

  let showButton = $derived(uiStore.tleLoadState === 'cached' || uiStore.tleLoadState === 'stale' || uiStore.tleLoadState === 'failed');
  let buttonTitle = $derived(uiStore.tleLoadState === 'failed' ? 'Retry TLE fetch' : 'Refresh TLE data');
  let cursorElev = $derived(
    uiStore.cursorLatLon && isElevationLoaded()
      ? getElevation(uiStore.cursorLatLon.lat, uiStore.cursorLatLon.lon)
      : null
  );
</script>

<div class="stats-panel">
  <span class="hud-line">
    {#if uiStore.satCount < 0}<span class="sats">Loading</span>{/if}
    {#if showButton}
      <button class="refresh-btn" title={buttonTitle} aria-label={buttonTitle} onclick={() => uiStore.onRefreshTLE?.()}>↻</button>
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
  .sats {
    color: var(--scene-text);
    font-size: 12px;
  }
  .refresh-btn {
    background: none;
    border: none;
    color: var(--scene-text);
    cursor: pointer;
    font-size: 14px;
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
  @media (max-width: 767px) {
    .coords { display: none; }
  }
</style>
