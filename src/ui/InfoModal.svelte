<script lang="ts">
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import { ViewMode } from '../types';
  import { uiStore } from '../stores/ui.svelte';
  import { ICON_HELP } from './shared/icons';

  const sky = $derived(uiStore.viewMode === ViewMode.VIEW_SKY);
  const map = $derived(uiStore.viewMode === ViewMode.VIEW_2D);
</script>

{#snippet helpIcon()}<span class="title-icon">{@html ICON_HELP}</span>{/snippet}

{#snippet picks(touch: boolean)}
  {#if uiStore.orreryMode}
    <span class="ctrl-key">{touch ? 'Tap' : 'Click'} a planet</span><span class="ctrl-desc">Look closer</span>
  {:else if sky}
    <span class="ctrl-key">Double-{touch ? 'tap' : 'click'}</span><span class="ctrl-desc">Lock the beam on a satellite</span>
  {:else if uiStore.satTogglesVisible && !uiStore.censusActive}
    <span class="ctrl-key">{touch ? 'Tap' : 'Click'} satellite</span><span class="ctrl-desc">Select or deselect</span>
    <span class="ctrl-key">Double-{touch ? 'tap' : 'click'}</span><span class="ctrl-desc">Follow a satellite</span>
  {/if}
{/snippet}

<DraggableWindow title="Help" icon={helpIcon} modal bind:open={uiStore.infoModalOpen}>
  <!-- Tab must reach the scrolling instructions before the links at the end. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="info-content" role="region" aria-label="Tracker controls and credits" tabindex="0">
    <div class="touch-controls">
      <div class="section">
        <h3>Touch</h3>
        <div class="ctrl-table">
          <span class="ctrl-key">Drag</span><span class="ctrl-desc">{sky ? 'Look around' : map ? 'Pan the map' : 'Orbit the camera'}</span>
          {#if sky}
            <span class="ctrl-key">Tap the sky</span><span class="ctrl-desc">Aim the beam</span>
          {:else if !map}
            <span class="ctrl-key">Two-finger drag</span><span class="ctrl-desc">Pan the camera</span>
          {/if}
          <span class="ctrl-key">Pinch</span><span class="ctrl-desc">Zoom</span>
          {@render picks(true)}
        </div>
      </div>
    </div>
    <div class="desktop-controls">
      <div class="section">
        <h3>Mouse</h3>
        <div class="ctrl-table">
          {#if sky}
            <span class="ctrl-key">Right-drag</span><span class="ctrl-desc">Look around</span>
            <span class="ctrl-key">Click or drag</span><span class="ctrl-desc">Aim the beam</span>
          {:else if map}
            <span class="ctrl-key">Drag</span><span class="ctrl-desc">Pan the map</span>
          {:else}
            <span class="ctrl-key">Drag</span><span class="ctrl-desc">Orbit the camera</span>
            <span class="ctrl-key"><kbd>Shift</kbd> + drag</span><span class="ctrl-desc">Pan the camera</span>
          {/if}
          <span class="ctrl-key">Scroll</span><span class="ctrl-desc">Zoom</span>
          {@render picks(false)}
        </div>
      </div>
      <div class="section">
        <h3>Keyboard</h3>
        <div class="kb-group">
          <span class="kb-label">Time</span>
          <span class="kb-item"><kbd>Space</kbd> pause</span>
          <span class="kb-item"><kbd>.</kbd><kbd>,</kbd> speed</span>
          <span class="kb-item"><kbd>/</kbd> reset</span>
        </div>
        <div class="kb-group">
          <span class="kb-label">View</span>
          {#if !uiStore.orreryMode}
            {#if !sky}<span class="kb-item"><kbd>M</kbd> {map ? 'globe' : 'map'}</span>{/if}
            <span class="kb-item"><kbd>S</kbd> {sky ? 'globe' : 'sky'}</span>
          {/if}
          <span class="kb-item"><kbd>Home</kbd> reset</span>
          <span class="kb-item"><kbd>`</kbd> HUD</span>
        </div>
        {#if !uiStore.orreryMode}
          <div class="kb-group">
            <span class="kb-label">Toggle</span>
            {#if !map && !sky}<span class="kb-item"><kbd>C</kbd> clouds</span>{/if}
            {#if !sky}<span class="kb-item"><kbd>N</kbd> night</span>{/if}
            {#if !map}<span class="kb-item"><kbd>L</kbd> orbits</span>{/if}
          </div>
        {/if}
        <div class="kb-group">
          <span class="kb-label">Window</span>
          <span class="kb-item"><kbd>D</kbd> sources</span>
          <span class="kb-item"><kbd>P</kbd> passes</span>
          <span class="kb-item"><kbd>G</kbd> command</span>
          <span class="kb-item"><kbd>O</kbd> observer</span>
          <span class="kb-item"><kbd>R</kbd> rotator</span>
          <span class="kb-item"><kbd>F</kbd> feedback</span>
          <span class="kb-item"><kbd>Esc</kbd> back or close</span>
        </div>
        <div class="kb-group">
          <span class="kb-label">Search</span>
          <span class="kb-item"><kbd>Ctrl/⌘</kbd><kbd>K</kbd> palette</span>
          <span class="kb-item"><kbd>Ctrl/⌘</kbd><kbd>F</kbd> satellite</span>
          <span class="kb-item"><kbd>?</kbd> help</span>
        </div>
      </div>
    </div>
    <div class="section">
      <h3>Play</h3>
      <p class="play">Open Command{uiStore.isMobile ? ' in the first tab' : ''} and choose Career. Pick a step to highlight the next control. Earn XP to unlock missions. During a mission, orders reach your satellite only when a ground station can see it.</p>
    </div>
    <div class="section">
      <h3>Credits</h3>
      <div class="credits">
        <span>TLE data</span><a href="https://celestrak.org" target="_blank">CelesTrak</a>
        <span>Satellite metadata</span><a href="https://satnogs.org" target="_blank">SatNOGS</a>
        <span>Moon textures</span><a href="https://svs.gsfc.nasa.gov/4720/" target="_blank">NASA SVS CGI Moon Kit</a>
        <span>Planet textures</span><a href="https://www.solarsystemscope.com/textures/" target="_blank">Solar System Scope</a>
        <span>Spacecraft specs</span><a href="https://github.com/Sleepingknight0/BWX-STARLINK" target="_blank">BWX-STARLINK</a>
        <span>RF / link budget</span><a href="https://github.com/noiseinspacechannel/NIS-Starlink-Video" target="_blank">NIS-Starlink-Video</a>
      </div>
    </div>
    <div class="section">
      <h3>License</h3>
      <a href="https://github.com/maxmoneycash/orbital-works/blob/main/LICENSE" target="_blank">AGPL-3.0</a>
      &middot; source at
      <a href="https://github.com/maxmoneycash/orbital-works" target="_blank">github.com/maxmoneycash/orbital-works</a>
    </div>
  </div>
</DraggableWindow>

<style>
  .play { margin: 0; color: var(--text-dim); max-width: 46ch; }
  .info-content {
    line-height: 1.6;
  }
  .info-content:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
  h3 {
    font-size: 14px;
    color: var(--text-dim);
    margin-bottom: 8px;
    font-weight: normal;
  }
  .section { margin-bottom: 14px; }
  .section:last-child { margin-bottom: 0; }
  .ctrl-table {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 12px;
  }
  .ctrl-key { color: var(--text-dim); text-align: right; white-space: nowrap; }
  .ctrl-desc { color: var(--text-muted); }
  .credits {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 12px;
  }
  .credits span { color: var(--text-ghost); }
  a { color: var(--text-faint); text-decoration: none; }
  a:hover { color: var(--text-dim); }
  kbd {
    background: var(--kbd-bg);
    border: 1px solid var(--border);
    padding: 0 4px;
    font-family: inherit;
    font-size: 11px;
    color: var(--text-dim);
  }
  .kb-group {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    margin-bottom: 4px;
  }
  .kb-label {
    color: var(--text-ghost);
    font-size: 11.5px;
    width: 42px;
    flex-shrink: 0;
  }
  .kb-item {
    color: var(--text-muted);
    font-size: 11px;
    white-space: nowrap;
  }
  .touch-controls { display: none; }
  .desktop-controls { display: block; margin-bottom: 14px; }
  @media (pointer: coarse) {
    .touch-controls { display: block; }
    .desktop-controls { display: none; }
  }
</style>
