<script lang="ts">
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Select from './shared/Select.svelte';
  import Button from './shared/Button.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { observerStore } from '../stores/observer.svelte';
  import { sourcesStore } from '../stores/sources.svelte';
  import { timeStore } from '../stores/time.svelte';
  import { ICON_PASSES, ICON_DOPPLER, ICON_ECLIPSE, ICON_SUN, ICON_FILTER, ICON_EDIT } from './shared/icons';
  import { formatMHz, formatMHzRange, formatPassElevation, fmtDuration, dayKeyTz, nextDayKeyTz, getDateComponentsTz } from '../format';
  import { satColorCss } from '../constants';
  import { epochToUnix } from '../astro/epoch';
  import { passEpoch, passTimeRange } from '../passes/pass-time';
  import { passTableScroll } from '../passes/pass-scroll';
  import { whileVisible } from '../world/visible-time';
  import { settingsStore } from '../stores/settings.svelte';
  import { sunLabel } from '../astro/eclipse';
  import type { SatellitePass } from '../passes/pass-types';

  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function dayGroup(epoch: number): string {
    const unix = epochToUnix(epoch);
    return dayKeyTz(unix, settingsStore.timezone) + settingsStore.timezoneAbbrAt(unix);
  }

  function dayLabel(epoch: number): string {
    const tz = settingsStore.timezone;
    const unix = epochToUnix(epoch);
    const nowUnix = epochToUnix(uiStore.passListEpoch);
    const todayKey = dayKeyTz(nowUnix, tz);
    const tomorrowKey = nextDayKeyTz(nowUnix, tz);
    const key = dayKeyTz(unix, tz);
    const c = getDateComponentsTz(unix, tz);
    const weekday = WEEKDAYS[new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay()];
    const dateStr = `${c.day} ${MONTHS[c.month - 1]}`;
    if (key === todayKey) return `Today \u2014 ${weekday} ${dateStr}`;
    if (key === tomorrowKey) return `Tomorrow \u2014 ${weekday} ${dateStr}`;
    return `${weekday} ${dateStr}`;
  }

  function elClass(maxEl: number): string {
    if (maxEl < 10) return 'el-low';
    if (maxEl < 30) return 'el-mid';
    return 'el-high';
  }

  // A long pass can peak in daylight but still have a usable dark window.
  const optical = $derived(uiStore.passVisibility !== 'all');

  function magClass(pass: SatellitePass): string {
    if (!optical && pass.sunAlt > 0) return 'mag-daylight';
    if (!optical && pass.sunAlt > -6 && !pass.eclipsed) return 'mag-twilight';
    if (pass.eclipsed) return 'mag-eclipsed';
    if (pass.peakMag === null) return 'mag-unknown';
    if (!optical && pass.elongation < 20) return 'mag-nearsun';
    if (pass.peakMag < 2) return 'mag-bright';
    if (pass.peakMag <= 5) return 'mag-mid';
    return 'mag-faint';
  }

  function magTooltip(pass: SatellitePass): string {
    let tip = `Sun at max elevation ${pass.sunAlt.toFixed(1)}\u00b0 (${sunLabel(pass.sunAlt)})`;
    tip += `\nFrom sun: ${pass.elongation.toFixed(0)}\u00b0`;
    if (!optical && pass.sunAlt > 0) tip += '\nSky too bright for observation';
    else if (pass.eclipsed) tip += '\nSatellite in Earth\u2019s shadow';
    else if (pass.peakMag !== null) {
      if (isActive(pass) && pass === uiStore.selectedPass && uiStore.livePass?.mag != null) {
        tip += `\nMagnitude: ${uiStore.livePass.mag.toFixed(1)} / ${pass.peakMag.toFixed(1)} peak`;
      } else if (optical) {
        tip += `\nBest magnitude in view ${pass.peakMag.toFixed(1)}`;
      } else {
        tip += `\nPeak magnitude: ${pass.peakMag.toFixed(1)}`;
      }
    }
    if (!pass.eclipsed && pass.elongation < 20) tip += '\nClose to the Sun at max elevation';
    return tip;
  }

  function isActive(pass: SatellitePass): boolean {
    const epoch = passEpoch(uiStore.passListEpoch, pass.aosEpoch);
    return epoch >= pass.aosEpoch && epoch <= pass.losEpoch;
  }

  function progress(pass: SatellitePass): number {
    const epoch = passEpoch(uiStore.passListEpoch, pass.aosEpoch);
    if (epoch < pass.aosEpoch) return 0;
    if (epoch > pass.losEpoch) return 1;
    return (epoch - pass.aosEpoch) / (pass.losEpoch - pass.aosEpoch);
  }

  function autoSelect(pass: SatellitePass) {
    if (uiStore.passesTab === 'nearby') {
      uiStore.onSelectSatFromNearbyPass?.(pass.satNoradId);
    }
  }

  function openPolar(pass: SatellitePass, idx: number, skip = false) {
    autoSelect(pass);
    if (skip) timeStore.warpToEpoch(pass.aosEpoch - (30 / 86400));
    uiStore.selectedPassIdx = idx;
    if (uiStore.isMobile) uiStore.openMobileSheet('polar-plot');
    else {
      uiStore.polarPlotOpen = true;
      uiStore.polarPlotFocus++;
    }
  }

  function openDoppler(pass: SatellitePass, idx: number) {
    autoSelect(pass);
    uiStore.selectedPassIdx = idx;
    if (uiStore.isMobile) uiStore.openMobileSheet('doppler');
    else {
      uiStore.dopplerWindowOpen = true;
      uiStore.dopplerWindowFocus++;
    }
  }

  function openObserver() {
    if (uiStore.isMobile) uiStore.openMobileSheet('observer');
    else {
      uiStore.observerWindowOpen = true;
      uiStore.observerWindowFocus++;
    }
  }

  function openSources() {
    if (uiStore.isMobile) uiStore.openMobileSheet('sources');
    else uiStore.dataSourcesOpen = true;
  }

  // When restored from localStorage on nearby tab, trigger computation
  $effect(() => {
    if (uiStore.passesVisible && uiStore.passesTab === 'nearby' && uiStore.nearbyPhase === 'idle') {
      uiStore.onRequestNearbyPasses?.();
    }
  });

  function switchTab(tab: 'selected' | 'nearby') {
    uiStore.setPassesTab(tab);
    resetTable();
    if (tab === 'nearby' && uiStore.nearbyPhase === 'idle') {
      uiStore.onRequestNearbyPasses?.();
    }
    if (tab === 'selected') {
      uiStore.onRequestPasses?.();
    }
  }

  function fmtMs(ms: number): string {
    if (ms < 1000) return `${Math.round(ms)}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  // --- Are any filters non-default? ---
  let filtersActive = $derived(uiStore.hasActivePassFilters);

  // --- Filter summary for inline bar ---
  let filterSummary = $derived.by(() => {
    const parts: string[] = [];
    if (uiStore.passMinEl > 0 || uiStore.passMaxEl < 90) {
      parts.push(`El ${uiStore.passMinEl}–${uiStore.passMaxEl}°`);
    }
    if (uiStore.passAzFrom !== 0 || uiStore.passAzTo !== 360) {
      parts.push(`Az ${uiStore.passAzFrom}–${uiStore.passAzTo}°`);
    }
    if (uiStore.passHorizonMask.length > 0) {
      const maxH = Math.max(...uiStore.passHorizonMask.map(p => p.minEl));
      parts.push(`Horizon ≤${maxH}°`);
    }
    if (uiStore.passMinDuration > 0) parts.push(`≥${uiStore.passMinDuration}s`);
    if (uiStore.passHiddenSats.size > 0) parts.push(`${uiStore.passHiddenSats.size} hidden`);
    if (uiStore.passFreqMinMHz > 0 || uiStore.passFreqMaxMHz > 0) {
      const min = uiStore.passFreqMinMHz || 0;
      const max = uiStore.passFreqMaxMHz || 0;
      if (min && max) {
        parts.push(formatMHzRange(min, max));
      } else {
        parts.push(min ? `≥${formatMHz(min)}` : `≤${formatMHz(max)}`);
      }
    }
    return parts.join(' · ');
  });

  // --- Filtered pass lists (worker handles most filters; client only hides per-sat) ---
  let filteredSelectedPasses = $derived.by(() => filterBySat(uiStore.passes));
  let filteredNearbyPasses = $derived.by(() => filterBySat(uiStore.nearbyPasses));

  function filterBySat(list: SatellitePass[]): SatellitePass[] {
    if (uiStore.passHiddenSats.size === 0) return list;
    return list.filter(pass => !uiStore.passHiddenSats.has(pass.satNoradId));
  }

  let hasSelectedSats = $derived(uiStore.selectedSatCount > 0);
  let rawPassCount = $derived(uiStore.passes.length);
  let rawNearbyCount = $derived(uiStore.nearbyPasses.length);
  let passCount = $derived(filteredSelectedPasses.length);
  let nearbyCount = $derived(filteredNearbyPasses.length);
  let isNearby = $derived(uiStore.passesTab === 'nearby');
  let computing = $derived((isNearby && uiStore.nearbyComputing) || (!isNearby && uiStore.passesComputing));

  // Live elapsed time during computation
  let elapsedMs = $state(0);
  $effect(() => {
    if (computing && uiStore.passesVisible && !uiStore.isMobile) {
      const start = performance.now();
      return whileVisible(document, () => {
        const update = () => { elapsedMs = performance.now() - start; };
        update();
        const elapsedTimer = setInterval(update, 200);
        return () => clearInterval(elapsedTimer);
      });
    }
  });
  let displayTime = $derived(computing ? elapsedMs : (isNearby ? uiStore.nearbyComputeTime : uiStore.passesComputeTime));
  let headerEl: HTMLDivElement | undefined = $state();
  let headerH = $derived(headerEl?.offsetHeight ?? 0);

  // Render cap: only mount a limited number of pass rows, expand on scroll
  // Virtual window: only render rows visible in the viewport + buffer.
  // Spacers above and below keep the scrollbar proportional.
  const rowHeight = $derived(uiStore.isMobile ? 54 : 27);
  const BUFFER = 30;     // extra rows above/below viewport
  let tableScrollTop = $state(0);

  const { mount: mountTable, reset: resetTable } = passTableScroll(uiStore, top => {
    tableScrollTop = top;
  });
</script>

{#snippet passesIcon()}<span class="title-icon">{@html ICON_PASSES}</span>{/snippet}

{#snippet filterBar()}
  <div class="filter-bar">
    <div class="filter-bar-row">
      <Select aria-label="Pass visibility" value={uiStore.passVisibility}
        onchange={(e) => uiStore.setPassVisibility((e.target as HTMLSelectElement).value as 'all' | 'observable' | 'visible')}>
        <option value="all">All Passes</option>
        <option value="observable">Observable</option>
        <option value="visible">Visible (mag ≤ 5)</option>
      </Select>
      {#if filterSummary}
        <span class="filter-summary active" title={filterSummary}>{filterSummary}</span>
      {/if}
      <button class="filter-window-btn" class:active={uiStore.passFilterWindowOpen} class:has-filters={filtersActive} onclick={() => { if (uiStore.isMobile) { uiStore.openMobileSheet('pass-filters'); } else { uiStore.passFilterWindowOpen = !uiStore.passFilterWindowOpen; } }}>{@html ICON_FILTER} Filters{#if filtersActive}<span class="filter-dot"></span>{/if}</button>
    </div>
  </div>
{/snippet}

{#snippet passTable(passes: SatellitePass[])}
  {@const pageSize = Math.ceil(370 / rowHeight) + 2 * BUFFER}
  {@const winStart = Math.max(0, Math.min(Math.floor(tableScrollTop / rowHeight) - BUFFER, passes.length - pageSize))}
  {@const winEnd = Math.min(passes.length, winStart + pageSize)}
  <div class="table-wrap" style:--pass-height="{rowHeight}px" use:mountTable>
    <div class="table-header" bind:this={headerEl} hidden={uiStore.isMobile}>
      <span class="th th-sat">Satellite</span>
      <span class="th th-time">Time</span>
      <span class="th th-dur">Dur</span>
      <span class="th th-el">Max El</span>
      <span class="th th-mag">Mag</span>
      <span class="th th-actions"></span>
    </div>
    {#if winStart > 0}<div style="height:{winStart * rowHeight}px"></div>{/if}
    {#each passes.slice(winStart, winEnd) as pass, j (pass.satNoradId + '-' + pass.aosEpoch)}
      {@const i = winStart + j}
      {@const sourceIndex = uiStore.passHiddenSats.size ? uiStore.activePassList.indexOf(pass) : i}
      {@const selected = uiStore.selectedPass === pass}
      {@const times = passTimeRange(pass, settingsStore.timezone)}
      {@const active = isActive(pass)}
      {#if j === 0 || dayGroup(pass.aosEpoch) !== dayGroup(passes[i - 1].aosEpoch)}
        <div class="day-header" style="top:{headerH}px">{dayLabel(pass.aosEpoch)} · {settingsStore.timezoneAbbrAt(epochToUnix(pass.aosEpoch))}</div>
      {/if}
      <div class="pass-row" class:active class:selected>
        <button type="button" class="pass-plot" class:clock-change={times.zoneChanged} title="Show polar plot" aria-pressed={selected} aria-current={active ? 'time' : undefined} onclick={() => openPolar(pass, sourceIndex)}>
          <span class="td td-sat">
            <svg class="color-dot" viewBox="0 0 8 8"><circle cx="4" cy="4" r="4" fill={satColorCss(uiStore.passColorIndex(pass))}/></svg>
            <span class="sat-name" title={pass.satName}>{pass.satName}</span>
          </span>
          <span class="td td-time" title={times.detail}>{times.start} <span class="arrow">&rarr;</span> {times.end}{times.suffix}</span>
          <span class="td td-dur">{fmtDuration(pass.durationSec)}</span>
          <span class="td td-el {elClass(pass.maxEl)}">{#if uiStore.isMobile}Max&nbsp;{/if}{formatPassElevation(pass.maxEl)}</span>
          <span class="td td-mag {magClass(pass)}" title={magTooltip(pass)}>
            {#if uiStore.isMobile}Mag&nbsp;{/if}
            {#if !optical && pass.sunAlt > 0 && !pass.eclipsed}<span class="sun-icon">{@html ICON_SUN}</span>{/if}
            {#if pass.eclipsed}<span class="eclipse-icon">{@html ICON_ECLIPSE}</span>{:else if pass.peakMag !== null}{pass.peakMag.toFixed(1)}{:else}?{/if}
          </span>
        </button>
        <span class="td td-actions">
          <button class="action-icon" onclick={() => openDoppler(pass, sourceIndex)} title="Doppler analysis" aria-label="Doppler analysis for {pass.satName} at {times.detail}">{@html ICON_DOPPLER}</button>
          <button class="action-icon" onclick={() => openPolar(pass, sourceIndex, true)} title="Skip to pass" aria-label="Skip to pass of {pass.satName} at {times.detail}">&#9654;</button>
        </span>
        {#if active}
          <div class="pass-progress" style="width:{progress(pass) * 100}%"></div>
        {/if}
      </div>
    {/each}
    {#if winEnd < passes.length}<div style="height:{(passes.length - winEnd) * rowHeight}px"></div>{/if}
  </div>
{/snippet}

{#snippet headerTabs()}
  {#if observerStore.isSet}
    <div class="tab-bar">
      <Button size="xs" variant="ghost" active={!isNearby} aria-pressed={!isNearby} onclick={() => switchTab('selected')}>Selected</Button>
      <Button size="xs" variant="ghost" active={isNearby} aria-pressed={isNearby} onclick={() => switchTab('nearby')}>All Nearby</Button>
    </div>
  {/if}
{/snippet}

{#snippet passStats()}
  {@const count = isNearby ? nearbyCount : passCount}
  {@const rawCount = isNearby ? rawNearbyCount : rawPassCount}
  {@const hasData = computing || count > 0 || rawCount > 0}
  {#if hasData}
    <span class="top-stats">
      {#if computing}
        {@const pct = isNearby ? uiStore.nearbyProgress : uiStore.passesProgress}
        <span class="stats-progress"><span class="stats-progress-fill" style="width:{pct}%"></span></span>
      {/if}
      <span class="stats-label">{#if !uiStore.isMobile}{fmtMs(displayTime)} · {/if}{count}{count !== rawCount ? ` of ${rawCount}` : ''} {rawCount === 1 ? 'pass' : 'passes'}</span>
    </span>
  {/if}
{/snippet}

{#snippet observerBar()}
  {@const location = observerStore.displayName + (observerStore.location.alt ? ', ' + observerStore.location.alt + 'm' : '')}
  <div class="top-bar">
    <button class="observer-loc" onclick={openObserver} title={location} aria-label="Edit observer, {location}">
      <span>{location}</span>{@html ICON_EDIT}
    </button>
    {@render passStats()}
  </div>
{/snippet}

{#snippet windowContent()}
  <div class="pw" class:sharing={uiStore.selectionWindowOpen && !uiStore.isMobile}>
    {#if !observerStore.isSet}
      <div class="prompt">
        <p>Set your observer location to predict satellite passes.</p>
        <Button onclick={openObserver}>Set Location</Button>
      </div>
    {:else if uiStore.satelliteList.length === 0}
      <div class="prompt" role="status">
        {#if sourcesStore.loading || !sourcesStore.sources.length}
          Loading satellites…
        {:else}
          <p>{sourcesStore.loadState === 'failed' ? 'Satellite data unavailable.' : 'No satellites loaded.'}</p>
          {#if uiStore.isMobile || !uiStore.dataSourcesOpen}
            <Button onclick={openSources}>Data sources</Button>
          {/if}
        {/if}
      </div>
    {:else if isNearby ? uiStore.nearbyPhase === 'failed' : uiStore.passesFailed}
      {@render filterBar()}
      <div class="prompt" role="status">
        <p>Pass prediction failed.</p>
        <Button onclick={() => isNearby ? uiStore.onRequestNearbyPasses?.() : uiStore.onRequestPasses?.()}>Retry</Button>
      </div>
    {:else if !isNearby}
        <!-- Selected tab -->
        {#if !hasSelectedSats}
          <div class="prompt"><p>Select satellites to predict passes.</p></div>
        {:else}
          {@render observerBar()}
          {@render filterBar()}
          {#if passCount > 0}
            {@render passTable(filteredSelectedPasses)}
          {:else if computing}
            <div class="prompt" role="status"><p>Computing passes...</p></div>
          {:else if filtersActive}
            <div class="prompt" role="status"><p>No passes match these filters.</p></div>
          {:else}
            <div class="prompt"><p>No passes in the next 3 days.</p></div>
          {/if}
        {/if}

      {:else}
        <!-- All Nearby tab -->
        {#if uiStore.nearbyPhase === 'idle'}
          <div class="prompt"><p>Loading...</p></div>
        {:else}
          {@render observerBar()}
          {@render filterBar()}
          {#if nearbyCount > 0}
            {@render passTable(filteredNearbyPasses)}
          {:else if !uiStore.nearbyComputing && filtersActive}
            <div class="prompt" role="status"><p>No passes match these filters.</p></div>
          {:else if !uiStore.nearbyComputing}
            <div class="prompt">
              <p>No nearby passes in the next 24 hours.</p>
              <span class="filter-info">{uiStore.nearbyFilteredCount} of {uiStore.nearbyTotalCount} satellites scanned</span>
            </div>
          {/if}
        {/if}
      {/if}
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="passes" title="Passes" icon={passesIcon} headerExtra={headerTabs}>
    {@render windowContent()}
  </MobileSheet>
{:else}
  <DraggableWindow clearTools id="passes" title="Passes" icon={passesIcon} headerExtra={headerTabs} bind:open={uiStore.passesWindowOpen} focus={uiStore.passesWindowFocus} expandOnFocus initialX={9999} initialY={450}>
    {@render windowContent()}
  </DraggableWindow>
{/if}

<style>
  .pw {
    min-width: 400px;
    max-width: 520px;
  }
  :global(.sheet) .pw { min-width: unset; max-width: unset; width: 100%; }
  /* Reserve one complete row above the navigation bar, even at 320 × 568. */
  @media (max-height: 640px) {
    :global(.sheet:not(.keyboard)):has(.pw .table-wrap) {
      --compact: min(var(--limit), calc(max(35dvh, 220px) + var(--under)));
    }
  }
  @media (min-width: 520px) and (max-height: 500px) {
    :global(.sheet:not(.keyboard)):has(.pw .table-wrap) {
      --compact: min(var(--limit), calc(max(50dvh, 184px) + var(--under)));
    }
    :global(.sheet) .pw:has(.top-bar) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      column-gap: 16px;
      align-items: center;
    }
    .pw .table-wrap, .pw .prompt { grid-column: 1 / -1; }
  }

  /* Tab bar (lives in titlebar via headerExtra) */
  .tab-bar {
    display: flex;
    align-items: center;
    gap: 1px;
    margin-left: auto;
    margin-right: 8px;
  }

  /* Empty-state prompts */
  .prompt {
    color: var(--text-ghost);
    font-size: 12px;
    text-align: center;
    padding: 12px 8px;
  }
  .prompt p { margin: 0 0 10px 0; }
  :global(.sheet) .prompt :global(.btn) { min-height: 44px; padding-inline: 18px; }
  @media (max-height: 500px) {
    :global(.sheet) .prompt:has(:global(.btn)) { padding-block: 4px; }
  }
  /* Inline pass stats (right side of top-bar) */
  .top-stats {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
  }
  .stats-label {
    font-size: 10px;
    color: var(--text-ghost);
    white-space: nowrap;
  }
  .stats-progress {
    width: 40px;
    height: 2px;
    background: var(--row-highlight);
    border-radius: 1px;
    overflow: hidden;
  }
  .stats-progress-fill {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.4s ease-out;
  }
  .filter-info {
    font-size: 10px;
    color: var(--text-ghost);
    display: block;
    margin-top: 4px;
  }
  .phase-label {
    animation: pulse-dim 1.5s ease-in-out infinite;
  }
  @keyframes pulse-dim {
    0%, 100% { opacity: 0.5; }
    50% { opacity: 1; }
  }

  /* Top bar: observer + count */
  .top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  .observer-loc {
    background: none;
    border: none;
    cursor: pointer;
    min-width: 0;
    padding: 0;
    font: inherit;
    font-size: 11px;
    color: var(--text-ghost);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .observer-loc span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .observer-loc :global(svg) { width: 12px; height: 12px; flex: none; }
  .observer-loc:hover { color: var(--text-dim); }
  .top-bar { min-width: 0; gap: 8px; }
  .top-stats { flex: none; }
  .pass-row.active .td-time { color: var(--live); }
  :global(.sheet) .tab-bar :global(.btn) { font-size: 11px; min-height: 32px; }
  :global(.sheet) .observer-loc { min-height: 32px; font-size: 12px; color: var(--text-muted); }
  :global(.sheet) .filter-window-btn { min-height: 34px; font-size: 12px; gap: 5px; }
  :global(.sheet) .filter-window-btn :global(svg) { width: 13px; height: 13px; }
  :global(.sheet) .filter-bar-row :global(.sel) { min-height: 34px; font-size: 12px; }
  :global(.sheet) .top-bar { margin-bottom: 0; }
  :global(.sheet) .filter-bar { margin-bottom: 4px; min-width: 0; }

  /* Filter bar (compact inline) */
  .filter-bar {
    margin-bottom: 8px;
  }
  .filter-bar-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .filter-summary {
    font-size: 10px;
    color: var(--text-ghost);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    flex: 1;
  }
  .filter-summary.active {
    color: var(--text-muted);
  }
  .filter-window-btn {
    background: none;
    border: 1px solid var(--border);
    color: var(--text-ghost);
    font-size: 10px;
    font-family: inherit;
    padding: 1px 6px;
    cursor: pointer;
    flex-shrink: 0;
    white-space: nowrap;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .filter-window-btn :global(svg) { width: 10px; height: 10px; }
  .filter-window-btn:hover { border-color: var(--border-hover); color: var(--text-dim); }
  .filter-window-btn.active { border-color: var(--accent); color: var(--text-muted); }
  .filter-window-btn.has-filters { color: var(--accent); border-color: var(--accent); }
  .filter-dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--accent);
    flex-shrink: 0;
  }

  /* Table layout */
  .table-wrap {
    border: 1px solid var(--border);
    max-height: 370px;
    overflow-y: auto;
  }
  :global(.draggable-window) .table-wrap {
    max-height: clamp(100px, calc(100dvh - 204px), var(--table-limit, 370px));
  }
  /* The default Selection window starts at 200px. Leave its search field
     and two satellite rows available above the forecast on a laptop. */
  .pw.sharing { --table-limit: clamp(160px, calc(100dvh - 540px), 370px); }
  .table-header[hidden] { display: none; }
  .table-header {
    display: flex;
    align-items: center;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border);
    background: var(--ui-bg);
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .th {
    font-size: 11.5px;
    color: var(--text-ghost);
    white-space: nowrap;
  }

  /* Day group headers */
  .day-header {
    font-size: 11.5px;
    color: var(--text-dim);
    padding: 5px 8px 4px;
    background: var(--ui-bg);
    position: sticky;
    z-index: 1;
  }

  /* Column widths — shared between header and body */
  .th-sat, .td-sat { flex: 1; min-width: 0; }
  .th-time, .td-time { width: 140px; text-align: center; flex-shrink: 0; }
  .td-time { min-width: max-content; padding-inline: 5px; }
  .th-dur, .td-dur { width: 52px; text-align: right; flex-shrink: 0; }
  .th-el,  .td-el  { width: 48px; text-align: right; flex-shrink: 0; }
  .th-mag, .td-mag { width: 46px; text-align: right; flex-shrink: 0; }
  .th-actions, .td-actions { width: 38px; text-align: center; flex-shrink: 0; display: flex; gap: 2px; justify-content: flex-end; }

  .arrow {
    color: var(--text-ghost);
    font-size: 10px;
    margin: 0 1px;
  }

  /* Rows */
  .pass-row {
    min-height: var(--pass-height);
    display: flex;
    align-items: center;
    padding-right: 8px;
    font-size: 11px;
    position: relative;
    border-bottom: 1px solid var(--row-border);
  }
  .pass-plot {
    align-self: stretch;
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    padding: 5px 0 5px 8px;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .pass-plot:focus-visible { outline-offset: -2px; }
  .pass-row:last-child { border-bottom: none; }
  .pass-row:hover { background: var(--row-hover); }
  .pass-row.active { background: var(--row-active); }
  .pass-row.selected { background: var(--row-highlight); }

  .td {
    color: var(--text-muted);
    white-space: nowrap;
  }
  .td-sat {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .color-dot {
    display: block;
    width: 7px;
    height: 7px;
    flex-shrink: 0;
  }
  .sat-name {
    color: var(--text-dim);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .eclipse-icon {
    color: var(--border-hover);
  }

  .el-low { color: var(--el-low); }
  .el-mid { color: var(--el-mid); }
  .el-high { color: var(--el-high); }

  .mag-bright { color: var(--text); text-shadow: 0 0 6px rgba(255, 255, 255, 0.9), 0 0 12px rgba(255, 255, 255, 0.4); }
  .mag-mid { color: var(--text-muted); }
  .mag-faint { color: var(--text-ghost); }
  .mag-unknown { color: var(--text-ghost); opacity: 0.5; }
  .mag-eclipsed { color: var(--text-ghost); opacity: 0.35; }
  .mag-daylight { color: var(--mag-day); opacity: 0.35; }
  .mag-twilight { color: var(--mag-twilight); opacity: 0.7; }
  .mag-nearsun { color: var(--text-muted); font-style: italic; }
  .td-mag .eclipse-icon { display: inline-flex; align-items: center; }
  .td-mag .eclipse-icon :global(svg) { width: 10px; height: 10px; display: block; opacity: 0.35; }
  .td-mag .sun-icon { display: inline-flex; align-items: center; margin-right: 2px; }
  .td-mag .sun-icon :global(svg) { width: 9px; height: 9px; display: block; }
  .action-icon {
    background: none;
    border: none;
    color: var(--text-ghost);
    cursor: pointer;
    font-size: 9px;
    padding: 2px 3px;
    display: flex;
    align-items: center;
  }
  .action-icon:hover { color: var(--text-dim); }
  .action-icon :global(svg) { width: 11px; height: 11px; }

  @media (max-width: 767px), (pointer: coarse) and (max-height: 500px) {
    .pass-row { padding-right: 0; }
    .pass-plot {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto auto;
      grid-template-areas: "sat time time" "dur el mag";
      gap: 3px 8px;
      padding: 8px;
    }
    .td-sat { grid-area: sat; }
    .sat-name { font-size: 12px; color: var(--text); }
    .td-time { grid-area: time; width: auto; padding: 0; text-align: right; }
    :global(.sheet) .filter-bar-row :global(.sel) { field-sizing: content; }
    .td-dur { grid-area: dur; width: auto; text-align: left; color: var(--text-ghost); }
    .td-el { grid-area: el; width: auto; }
    .td-mag { grid-area: mag; width: auto; }
    .td-actions { width: 88px; gap: 0; }
    .action-icon {
      width: 44px;
      height: 44px;
      justify-content: center;
      color: var(--text-muted);
      font-size: 12px;
    }
    .action-icon :global(svg) { width: 16px; height: 16px; }
  }

  @media (max-width: 389px) {
    .pass-plot {
      grid-template-areas: "sat dur mag" "time time el";
      column-gap: 4px;
      padding-inline: 6px;
    }
    .td-sat { gap: 4px; }
    .sat-name { font-size: 11.5px; }
    .td-time { text-align: left; font-size: 10.5px; }
    .td-dur { text-align: right; }
  }

  /* A change such as GMT+11 to GMT+10:30 needs the entire time line.
     Keep the same two rows so the virtual list and actions stay aligned. */
  @media (max-width: 449px) {
    .pass-plot.clock-change {
      grid-template-columns: minmax(0, 1fr) auto auto auto;
      grid-template-areas: "sat dur el mag" "time time time time";
      column-gap: 4px;
    }
    .clock-change .td-time { text-align: left; }
  }

  .pass-progress {
    position: absolute;
    bottom: 0;
    left: 0;
    height: 2px;
    background: var(--live);
    pointer-events: none;
  }

</style>
