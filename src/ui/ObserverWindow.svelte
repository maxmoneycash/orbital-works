<script lang="ts">
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Button from './shared/Button.svelte';
  import Input from './shared/Input.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { observerStore } from '../stores/observer.svelte';
  import { beamStore } from '../stores/beam.svelte';
  import { timeStore } from '../stores/time.svelte';
  import { ICON_OBSERVER, ICON_RADAR } from './shared/icons';
  import { sunAltitude, sunLabel } from '../astro/eclipse';
  import { epochToGmst } from '../astro/epoch';
  import { settingsStore } from '../stores/settings.svelte';
  import { inTwilight, observationTimes, observationWindow } from '../passes/observer';
  import { untrack } from 'svelte';
  import { moonPositionECI, moonIllumination } from '../astro/moon-observer';
  import { getAzEl } from '../astro/az-el';
  import { DEG2RAD } from '../constants';

  // --- Observer location ---
  let draft = $state({ ...observerStore.location });
  let locationHint = $state('');

  $effect(() => {
    draft = { ...observerStore.location };
    locationHint = '';
  });

  const editLocation = {
    oninput() {
      observerStore.cancelLocationRequest();
      locationHint = '';
    },
    onkeydown(e: KeyboardEvent) {
      if (e.key === 'Enter' && !e.isComposing) (e.currentTarget as HTMLInputElement).blur();
    },
    onblur() {
      const { lat, lon, alt, name } = observerStore.location;
      if (lat === draft.lat && lon === draft.lon && alt === draft.alt && name === draft.name) return;
      // An empty number input binds to null. Never turn a cleared field into
      // a trip to the equator or prime meridian.
      if ((draft.alt !== alt && draft.alt < 0) || !observerStore.setLocation(draft)) {
        draft = { ...observerStore.location };
        locationHint = 'Invalid coordinates. Kept the previous location.';
      }
    },
  };

  $effect(() => {
    if (uiStore.isMobile ? uiStore.activeMobileSheet === 'observer' : uiStore.observerWindowOpen) {
      void observerStore.prepareElevation();
    }
  });

  const altitudeHint = $derived(observerStore.altitudeStatus === 'loading' ? 'Loading elevation…'
    : observerStore.altitudeStatus === 'unavailable' ? 'Elevation data unavailable.' : '');

  function lookupAlt() {
    locationHint = '';
    observerStore.lookupAltitude();
  }

  function useMyLocation() {
    locationHint = '';
    observerStore.requestLocation(({ coords }) => {
      observerStore.setFromLatLon(
        Number(coords.latitude.toFixed(4)),
        Number(coords.longitude.toFixed(4)),
        Math.max(0, Math.round(coords.altitude ?? 0)),
      );
    });
  }

  // --- Beam width ---
  let inputBW = $state(beamStore.beamWidth.toFixed(1));
  let editingBW = $state(false);
  $effect(() => { if (!editingBW) inputBW = beamStore.beamWidth.toFixed(1); });
  function applyBW() {
    const bw = parseFloat(inputBW);
    if (!isNaN(bw)) beamStore.setBeamWidth(bw);
    editingBW = false;
  }

  // --- Sky data (real-time) ---
  let sunEl = $derived.by(() => {
    if (!observerStore.isSet) return null;
    const epoch = timeStore.epoch;
    const gmst = epochToGmst(epoch) * DEG2RAD;
    const obs = observerStore.location;
    return sunAltitude(epoch, obs.lat, obs.lon, obs.alt, gmst);
  });

  let moonData = $derived.by(() => {
    if (!observerStore.isSet) return null;
    const epoch = timeStore.epoch;
    const gmst = epochToGmst(epoch) * DEG2RAD;
    const obs = observerStore.location;
    const moonEci = moonPositionECI(epoch);
    const { el } = getAzEl(moonEci.x, moonEci.y, moonEci.z, gmst, obs.lat, obs.lon, obs.alt);
    const illum = moonIllumination(epoch);
    return { el, illum };
  });

  let sunTracking = $derived(beamStore.locked && beamStore.lockedBodyType === 'sun');
  let moonTracking = $derived(beamStore.locked && beamStore.lockedBodyType === 'moon');

  // Scan only while the panel is in use. A new location, minute or crossing
  // of either twilight edge invalidates the previous result, even on pause.
  const minute = $derived(Math.floor(timeStore.epoch * 1440));
  const active = $derived(sunEl !== null && inTwilight(sunEl));
  const obsWindow = $derived.by(() => {
    void minute;
    void active;
    return observationWindow(untrack(() => timeStore.epoch), observerStore.location);
  });
  const times = $derived(obsWindow && observationTimes(obsWindow, settingsStore.timezone));
</script>

{#snippet obsIcon()}<span class="title-icon">{@html ICON_OBSERVER}</span>{/snippet}
{#snippet windowContent()}
  <div class="ow" class:phone={uiStore.isMobile}>
    <!-- Location -->
    {#if !uiStore.isMobile}<h4 class="section-header">Location</h4>{/if}
    <div class="obs-name-row">
      <label for="observer-name">Name</label>
      <Input id="observer-name" class="obs-input" type="text" bind:value={draft.name} {...editLocation} placeholder="Home" />
    </div>
    <div class="obs-coord-row">
      <div class="obs-field">
        <label for="observer-latitude">Lat</label>
        <Input id="observer-latitude" aria-label="Latitude" class="obs-input" type="number" min="-90" max="90" step="0.0001" bind:value={draft.lat} {...editLocation} />
      </div>
      <div class="obs-field">
        <label for="observer-longitude">Lon</label>
        <Input id="observer-longitude" aria-label="Longitude" class="obs-input" type="number" min="-180" max="180" step="0.0001" bind:value={draft.lon} {...editLocation} />
      </div>
      <div class="obs-field">
        <div class="alt-label"><label for="observer-altitude">Alt (m)</label> <button aria-label="Look up altitude from coordinates" class="alt-auto" disabled={observerStore.altitudeStatus === 'loading'} onclick={lookupAlt} title="Auto-detect from coordinates">&#8635;</button></div>
        <Input id="observer-altitude" aria-label="Altitude in metres" class="obs-input" type="number" min="0" step="1" bind:value={draft.alt} {...editLocation} />
      </div>
    </div>
    <Button class="geo-btn" onclick={useMyLocation} disabled={observerStore.locating}>
      {observerStore.locating ? 'Locating…' : 'Use my location'}
    </Button>
    {#if locationHint || altitudeHint || observerStore.locationFailed}
      <div class="window-hint" role="status">{locationHint || altitudeHint || 'Location unavailable. Enter coordinates above.'}</div>
    {/if}

    <!-- Antenna -->
    <h4 class="section-header">Antenna</h4>
    <div class="bw-row">
      <label for="observer-beam">Beam Width</label>
      <Input id="observer-beam" class="bw-input" type="number" min="0" step="0.1"
        bind:value={inputBW}
        onfocus={() => editingBW = true}
        onblur={applyBW}
        onkeydown={(e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
      <span class="bw-unit">&deg;</span>
    </div>

    {#if observerStore.isSet}
      <!-- Sky -->
      <h4 class="section-header">Sky</h4>
      <div class="sky-grid">
        <span class="sky-label">Sun</span>
        <span class="sky-value">{sunEl !== null ? `${sunEl.toFixed(1)}\u00b0` : '\u2014'}</span>
        <span class="sky-note">{sunEl !== null ? sunLabel(sunEl) : ''}</span>
        <Button size="xs" disabled={sunEl === null || sunEl < 0}
          active={sunTracking}
          onclick={() => { if (sunTracking) { beamStore.unlock(); } else { beamStore.lockToBody('sun'); uiStore.rotatorOpen = true; if (uiStore.isMobile) uiStore.openMobileSheet('rotator'); } }}
        >{@html ICON_RADAR} {sunTracking ? 'Untrack' : 'Track'}</Button>

        <span class="sky-label">Moon</span>
        <span class="sky-value">{moonData ? `${moonData.el.toFixed(1)}\u00b0` : '\u2014'}</span>
        <span class="sky-note">{moonData ? `${moonData.illum.toFixed(0)}% illuminated` : ''}</span>
        <Button size="xs" disabled={!moonData || moonData.el < 0}
          active={moonTracking}
          onclick={() => { if (moonTracking) { beamStore.unlock(); } else { beamStore.lockToBody('moon'); uiStore.rotatorOpen = true; if (uiStore.isMobile) uiStore.openMobileSheet('rotator'); } }}
        >{@html ICON_RADAR} {moonTracking ? 'Untrack' : 'Track'}</Button>
      </div>

      <h4 class="section-header">Observation window</h4>
      {#if times}
        <div class="window-row">
          <span>{times.start}</span>{#if times.end}<span>— {times.end}</span>{/if}
        </div>
        <div class="window-hint">Sun between &minus;6&deg; and &minus;18&deg;</div>
        {#if !times.end}<div class="window-hint">No end in the next 24h</div>{/if}
      {:else}
        <div class="window-hint">No window in the next 24h</div>
      {/if}
    {/if}
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="observer" title="Observer" icon={obsIcon}>
    {@render windowContent()}
  </MobileSheet>
{:else}
  <DraggableWindow clearTools id="observer" title="Observer" icon={obsIcon} bind:open={uiStore.observerWindowOpen} focus={uiStore.observerWindowFocus} expandOnFocus initialX={10} initialY={490}>
    {@render windowContent()}
  </DraggableWindow>
{/if}

<style>
  .ow {
    min-width: 260px;
    max-width: 320px;
  }
  .ow:not(.phone) { max-height: calc(100dvh - 144px); overflow-y: auto; }
  .ow.phone { max-width: unset; min-width: 0; width: 100%; }
  .phone .obs-field :global(.obs-input),
  .phone .obs-name-row :global(.obs-input),
  .phone .bw-row :global(.bw-input) {
    min-height: 44px;
    font-size: 16px;
    padding-inline: 6px;
  }
  .phone .obs-field :global(.obs-input)::-webkit-inner-spin-button { appearance: none; }
  .phone .obs-field > label, .phone .alt-label { display: flex; align-items: center; min-height: 24px; }
  .phone .obs-field label, .phone .window-hint { font-size: 12px; }
  .phone .alt-auto { font-size: 16px; min-width: 32px; height: 24px; }
  .ow.phone :global(.geo-btn) { font-size: 14px; min-height: 44px; }

  .section-header {
    font-size: 12px;
    color: var(--text-ghost);
    font-weight: normal;
    margin: 12px 0 8px;
    padding-bottom: 4px;
  }
  .section-header:first-child { margin-top: 0; }

  /* Location fields */
  .obs-coord-row {
    display: grid;
    grid-template-columns: 1.2fr 1.3fr 1fr;
    gap: 8px;
    margin-bottom: 10px;
  }
  .obs-field {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .obs-field label {
    font-size: 10px;
    color: var(--text-ghost);
  }
  .alt-label {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .alt-auto {
    background: none;
    border: none;
    color: var(--text-ghost);
    cursor: pointer;
    font-size: 11px;
    padding: 0;
    line-height: 1;
  }
  .alt-auto:hover { color: var(--text-dim); }
  :global(.obs-input) { width: 100%; }
  .obs-name-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .obs-name-row label {
    color: var(--text-dim);
    flex-shrink: 0;
  }
  .obs-name-row :global(.obs-input) {
    flex: 1;
    min-width: 0;
  }
  :global(.geo-btn) { width: 100%; }

  /* Sky section */
  .sky-grid {
    display: grid;
    grid-template-columns: auto auto 1fr auto;
    gap: 2px 10px;
    align-items: center;
    font-size: 12px;
  }
  .sky-label {
    color: var(--text-ghost);
  }
  .sky-value {
    color: var(--text-dim);
    text-align: right;
  }
  .sky-note {
    color: var(--text-ghost);
    font-size: 11px;
  }

  /* Observation window */
  .window-row {
    display: flex;
    flex-wrap: wrap;
    column-gap: 4px;
    margin-bottom: 4px;
    font-size: 13px;
    color: var(--text-dim);
  }
  .window-row span { white-space: nowrap; }
  .window-hint {
    font-size: 11px;
    color: var(--text-ghost);
  }
  .window-hint[role="status"] { margin-top: 4px; }
  .bw-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .bw-row label {
    color: var(--text-dim);
    font-size: 12px;
    flex: 1;
  }
  :global(.bw-input) { width: 64px; }
  .bw-unit {
    color: var(--text-ghost);
    font-size: 11px;
    flex-shrink: 0;
  }
</style>
