<script lang="ts">
  import { timeStore } from '../stores/time.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { settingsStore } from '../stores/settings.svelte';

  let compactDatetime = $derived(() => {
    const dt = timeStore.displayDatetime;
    // Strip seconds: "2026-02-22 15:57:05" → "2026-02-22 15:57 TZ"
    return dt.replace(/:\d{2}$/, '') + ' ' + settingsStore.timezoneAbbrAt(timeStore.displayUnix);
  });

  let speedText = $derived(() => {
    if (timeStore.warping) return 'WARP';
    if (timeStore.paused) return 'PAUSED';
    return timeStore.displaySpeed;
  });

  let isPausedOrWarp = $derived(timeStore.paused || timeStore.warping);
</script>

<!-- The clock says something only when it is not simply now. -->
<div class="top-panel" class:quiet={timeStore.isRealtime && !isPausedOrWarp}>
  <span class="hud-line" class:alert={isPausedOrWarp}>
    {compactDatetime()} ·
    {#if timeStore.paused && uiStore.isMobile}
      <svg class="pause-icon" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="1" width="4" height="14"/><rect x="10" y="1" width="4" height="14"/></svg>
    {:else}
      {speedText()}
    {/if}
  </span>
</div>

<style>
  .top-panel {
    position: absolute;
    top: calc(14px + env(safe-area-inset-top, 0px));
    left: calc(18px + env(safe-area-inset-left, 0px));
    transition: opacity 0.3s;
  }
  .top-panel.quiet { opacity: 0; }
  .hud-line {
    font-size: 12px;
    color: var(--scene-text);
    white-space: nowrap;
  }
  .hud-line.alert { color: var(--danger-bright); }
  .pause-icon { width: 10px; height: 10px; vertical-align: -1px; }
</style>
