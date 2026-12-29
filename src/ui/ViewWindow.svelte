<script lang="ts">
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Checkbox from './shared/Checkbox.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { beamStore } from '../stores/beam.svelte';
  import { observerStore } from '../stores/observer.svelte';
  import { ViewMode } from '../types';
  import { ICON_VIEW } from './shared/icons';
  import { settingsStore } from '../stores/settings.svelte';
  import { findMatchingPreset, getPresetSettings } from '../graphics';
  import { defaultConfig } from '../config';
  import { gameStore } from '../stores/game.svelte';

  // The game's marker groups are listed only while a mission is planned or flying.
  const markerGroups = $derived(defaultConfig.markerGroups.filter(g => g.id !== 'observer' && (gameStore.phase !== 'off' || !g.id.startsWith('game-'))));

  const map = $derived(uiStore.viewMode === ViewMode.VIEW_2D);
  let utcTitle = $derived(settingsStore.isUtc ? 'Switch to local time' : 'Switch to UTC');

  function toggleRtx() {
    const currentPreset = findMatchingPreset(settingsStore.graphics);
    if (currentPreset) {
      const target = currentPreset === 'rtx' ? 'standard' : 'rtx';
      settingsStore.applyGraphics(getPresetSettings(target));
    } else if (uiStore.isMobile) {
      uiStore.openMobileSheet('settings');
    } else {
      uiStore.settingsOpen = true;
    }
  }

  let rtxChecked = $derived(findMatchingPreset(settingsStore.graphics) === 'rtx');
  let isCustomized = $derived(findMatchingPreset(settingsStore.graphics) === null);
  let rtxTitle = $derived(isCustomized ? 'Open graphics settings' : (rtxChecked ? 'Switch to Standard' : 'Switch to RTX'));
</script>

{#snippet viewIcon()}<span class="title-icon">{@html ICON_VIEW}</span>{/snippet}
{#snippet satelliteControls()}
  <div class="section">
    <div class="section-header">Satellites</div>
    <label class="toggle-label" title="Focus on selected satellite only">
      <Checkbox bind:checked={uiStore.hideUnselected}
        onchange={() => uiStore.setToggle('hideUnselected', uiStore.hideUnselected)} />
      Spotlight
    </label>
    {#if !map}
      <label class="toggle-label" title="Show background orbit trajectories">
        <Checkbox bind:checked={uiStore.showOrbits}
          onchange={() => uiStore.setToggle('showOrbits', uiStore.showOrbits)} />
        Orbits
      </label>
    {/if}
  </div>
{/snippet}
{#snippet windowContent()}
  <div class="view-content" class:phone={uiStore.isMobile}>
    {#if uiStore.isMobile && uiStore.satTogglesVisible}
      {@render satelliteControls()}
    {/if}
    <div class="section">
      <div class="section-header">Rendering</div>
      {#if !map}
        {#if isCustomized}
          <button type="button" class="toggle-label" title={rtxTitle} onclick={toggleRtx}>Customized…</button>
        {:else}
          <label class="toggle-label" title={rtxTitle}>
            <Checkbox checked={rtxChecked} onchange={toggleRtx} />
            RTX
          </label>
        {/if}
        <label class="toggle-label" title="Show star skybox background">
          <Checkbox bind:checked={uiStore.showSkybox}
            onchange={() => uiStore.setToggle('showSkybox', uiStore.showSkybox)} />
          Skybox
        </label>
      {/if}
      {#if uiStore.nightToggleVisible}
        <label class="toggle-label" title="Show city lights on dark side">
          <Checkbox bind:checked={uiStore.showNightLights}
            onchange={() => uiStore.setToggle('showNightLights', uiStore.showNightLights)} />
          Dark Side
        </label>
      {/if}
    </div>

    {#if uiStore.earthTogglesVisible}
      <div class="section">
        <div class="section-header">Earth</div>
        {#if !map}
          <label class="toggle-label" title="Show cloud layer on Earth">
            <Checkbox bind:checked={uiStore.showClouds}
              onchange={() => uiStore.setToggle('showClouds', uiStore.showClouds)} />
            Clouds
          </label>
        {/if}
        <label class="toggle-label" title="Show country border outlines">
          <Checkbox bind:checked={uiStore.showCountries}
            onchange={() => uiStore.setToggle('showCountries', uiStore.showCountries)} />
          Countries
        </label>
        <label class="toggle-label" title="Show latitude/longitude grid (15°)">
          <Checkbox bind:checked={uiStore.showGrid}
            onchange={() => uiStore.setToggle('showGrid', uiStore.showGrid)} />
          Grid
        </label>
      </div>
    {/if}

    {#if uiStore.satTogglesVisible}
      {#if !uiStore.isMobile}{@render satelliteControls()}{/if}

      {#if uiStore.earthTogglesVisible || uiStore.viewMode === ViewMode.VIEW_SKY}
        <div class="section">
          <div class="section-header">Observer</div>
          {#if uiStore.earthTogglesVisible}
            <label class="toggle-label" title="Show observer location marker">
              <Checkbox
                checked={uiStore.markerVisibility['observer'] ?? false}
                onchange={() => uiStore.setMarkerGroupVisible('observer', !(uiStore.markerVisibility['observer'] ?? false))} />
              Location
            </label>
            {#if !map}
              <label class="toggle-label" title="Show antenna beam cone in 3D view">
                <Checkbox checked={beamStore.coneVisible} onchange={() => beamStore.setConeVisible(!beamStore.coneVisible)} />
                Beam Cone
              </label>
            {/if}
          {/if}
          {#if uiStore.viewMode === ViewMode.VIEW_SKY}
            <label class="toggle-label" title="Show azimuth/elevation reference grid">
              <Checkbox bind:checked={uiStore.showSkyGrid}
                onchange={() => uiStore.setToggle('showSkyGrid', uiStore.showSkyGrid)} />
              Az/El Grid
            </label>
          {/if}
          <label class="toggle-label" title={utcTitle}>
            <Checkbox checked={settingsStore.isUtc} onchange={() => settingsStore.toggleUtc()} />
            UTC
          </label>
        </div>
      {/if}
    {/if}

    {#if uiStore.earthTogglesVisible}
      {#if markerGroups.length}
        <div class="section">
          <div class="section-header">Markers</div>
          {#each markerGroups as group}
            <label class="toggle-label" title={group.label}>
              <Checkbox
                checked={uiStore.markerVisibility[group.id] ?? false}
                onchange={() => uiStore.setMarkerGroupVisible(group.id, !(uiStore.markerVisibility[group.id] ?? false))} />
              {group.label}
            </label>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="view" title="View" icon={viewIcon}>
    {@render windowContent()}
  </MobileSheet>
{:else}
  <DraggableWindow id="view" title="View" icon={viewIcon} bind:open={uiStore.viewWindowOpen} initialX={10} initialY={200}>
    {@render windowContent()}
  </DraggableWindow>
{/if}

<style>
  .view-content {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 140px;
  }
  .section {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .section-header {
    font-size: 11.5px;
    color: var(--text-ghost);
  }
  .toggle-label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    cursor: pointer;
    color: var(--text-dim);
    line-height: 18px;
  }
  .toggle-label:hover { color: var(--text); }
  button.toggle-label { padding: 0; border: 0; background: none; font-family: inherit; }

  .view-content.phone {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(124px, 100%), 1fr));
    min-width: 0;
    gap: 12px;
  }
  .phone .section { gap: 0; }
  .phone .toggle-label { min-height: 44px; gap: 8px; font-size: 14px; overflow-wrap: anywhere; }
  .phone .toggle-label :global(.cb) { width: 16px; height: 16px; }
</style>
