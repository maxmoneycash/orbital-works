<script lang="ts">
  import { tick } from 'svelte';
  import { GAME_NORADS } from '../stores/game.svelte';
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Checkbox from './shared/Checkbox.svelte';
  import Button from './shared/Button.svelte';
  import Input from './shared/Input.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { sourcesStore } from '../stores/sources.svelte';
  import { ICON_SELECTION, ICON_PASSES, ICON_DATABASE, ICON_RADAR } from './shared/icons';
  import { hasSatnogsData } from '../data/satnogs';
  import { beamStore } from '../stores/beam.svelte';
  import { satColorCss } from '../constants';
  import type { SelectedSatInfo } from '../types';
  import { nextPassIndex, passEpoch } from '../passes/pass-time';
  import { fmtCountdownCompact } from '../format';

  function aosLabel(noradId: number): string | null {
    const now = uiStore.passListEpoch;
    if (!now) return null;
    const pass = uiStore.passes[nextPassIndex(uiStore.passes, now, noradId)];
    if (!pass) return null;
    const epoch = passEpoch(now, pass.aosEpoch);
    if (epoch >= pass.aosEpoch && epoch <= pass.losEpoch) return 'LIVE';
    const sec = (pass.aosEpoch - epoch) * 86400;
    return fmtCountdownCompact(sec);
  }

  let expandedSats = $state(new Set<number>());
  let searchBox: HTMLDivElement | undefined;
  let searchQuery = $state('');
  let searchOpen = $state(false);
  const listId = $props.id();
  let revealId = $state<number | null>(null);

  // When a new sat is added, collapse all and expand the new one
  $effect(() => {
    const id = uiStore.lastAddedSatNoradId;
    if (id !== null) {
      expandedSats = new Set([id]);
      uiStore.lastAddedSatNoradId = null;
      if (uiStore.activeMobileSheet === 'selection') revealId = id;
    }
  });

  // The selection snapshot arrives on the next tracker update. Reveal the
  // new row once it exists, without following subsequent telemetry updates.
  $effect(() => {
    const id = revealId;
    if (id === null) return;
    if (uiStore.activeMobileSheet === 'selection' && !searchOpen && expandedSats.has(id)) {
      if (!uiStore.selectedSatData.some(s => s.noradId === id)) return;
      document.getElementById(listId + '-sat-' + id)?.scrollIntoView({ block: 'nearest' });
    }
    revealId = null;
  });
  let searchResults = $derived(searchOpen ? uiStore.satelliteMatches(searchQuery, 10, true) : []);
  let searchSelectedIdx = $state(0);

  function selectFromSearch(noradId: number) {
    uiStore.onSelectSatellite?.(noradId);
    searchOpen = false;
    searchQuery = '';
    searchSelectedIdx = 0;
    if (uiStore.isMobile) searchBox?.querySelector('input')?.blur();
  }

  function onSearchKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = searchOpen ? (e.key === 'ArrowDown' ? 1 : -1) : 0;
      searchOpen = true;
      searchSelectedIdx = Math.max(0, Math.min(searchSelectedIdx + step, searchResults.length - 1));
      tick().then(() => document.getElementById(listId + '-' + searchSelectedIdx)?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter' && searchResults[searchSelectedIdx]) {
      e.preventDefault();
      selectFromSearch(searchResults[searchSelectedIdx].noradId);
    } else if (e.key === 'Escape') {
      searchOpen = false;
      searchQuery = '';
      searchSelectedIdx = 0;
    }
  }

  function onSearchInput() {
    searchOpen = true;
    searchSelectedIdx = 0;
  }

  function toggle(noradId: number) {
    const next = new Set(expandedSats);
    if (next.has(noradId)) next.delete(noradId);
    else {
      next.add(noradId);
      if (uiStore.isMobile) revealId = noradId;
    }
    expandedSats = next;
  }

  function deselect(noradId: number) {
    expandedSats.delete(noradId);
    uiStore.onDeselectSatellite?.(noradId);
  }

  function clearAll() {
    expandedSats = new Set();
    uiStore.onDeselectAll?.();
  }

  let someHidden = $derived(uiStore.hiddenSelectedSats.size > 0);

  function toggleAll() {
    uiStore.hiddenSelectedSats = someHidden ? new Set() : new Set(uiStore.selectedSatData.map(s => s.noradId));
    uiStore.hiddenSelectedSatsVersion++;
  }

  function colorRgb(sat: SelectedSatInfo) {
    return satColorCss(sat.colorIndex);
  }

  const fmt = (n: number, d = 1) => n.toFixed(d);

  // It comes by itself with the first satellite chosen, and goes with the last. For the game's own, the game says what there is to say.
  let had = 0;
  $effect(() => {
    const n = uiStore.selectedSatData.filter((x) => !GAME_NORADS.has(x.noradId)).length;
    if (n && !had) uiStore.selectionWindowOpen = true; else if (!n && had) uiStore.selectionWindowOpen = false;
    had = n;
  });
</script>

{#snippet selIcon()}<span class="title-icon">{@html ICON_SELECTION}</span>{/snippet}
{#snippet headerExtra()}
  <div class="sel-mode-bar">
    <Button size="xs" variant="ghost" active={!uiStore.singleSelectMode}
      onclick={() => uiStore.setSingleSelectMode(false)}>Multi</Button>
    <Button size="xs" variant="ghost" active={uiStore.singleSelectMode}
      onclick={() => uiStore.setSingleSelectMode(true)}>Single</Button>
  </div>
{/snippet}
{#snippet selFooter()}
  <div class="lock-row">
    <span class="lock-label">Lock</span>
    <span class="lock-value" title={uiStore.lockTarget}>{uiStore.lockTarget}</span>
    <span class="lock-hint">{uiStore.isMobile ? 'Double-tap to change' : 'dblclick to change'}</span>
  </div>
{/snippet}
{#snippet windowContent()}
  <div class="sw" class:phone={uiStore.isMobile}>
    <div class="search-box" bind:this={searchBox}>
      <Input
        class="search-input"
        size="lg"
        type="text"
        role="combobox"
        aria-label="Add satellite"
        aria-autocomplete="list"
        aria-expanded={searchOpen && searchResults.length > 0}
        aria-controls={searchResults.length ? listId : undefined}
        aria-activedescendant={searchResults[searchSelectedIdx] ? listId + '-' + searchSelectedIdx : undefined}
        placeholder="Add satellite..."
        bind:value={searchQuery}
        oninput={onSearchInput}
        onkeydown={onSearchKeydown}
        onfocus={onSearchInput}
        onclick={() => searchOpen = true}
        onblur={() => searchOpen = false}
        spellcheck="false"
        autocomplete="off"
      />
      {#if searchResults.length > 0}
        <div class="search-results" id={listId} role="listbox" aria-label="Matching satellites">
          {#each searchResults as sr, i}
            <button
              type="button"
              role="option"
              id={listId + '-' + i}
              tabindex="-1"
              aria-selected={i === searchSelectedIdx}
              onmousedown={(event) => event.preventDefault()}
              class="search-item"
              title={sr.name}
              class:selected={i === searchSelectedIdx}
              onclick={() => selectFromSearch(sr.noradId)}
              onmouseenter={() => searchSelectedIdx = i}
            ><span class="search-name">{sr.name}</span> <span class="search-norad">#{sr.noradId}</span></button>
          {/each}
        </div>
      {:else if searchOpen && searchQuery}
        <div class="search-results" role="status">
          <div class="search-empty">{sourcesStore.loading ? 'Loading satellites…' : 'No matches'}</div>
        </div>
      {/if}
    </div>
    {#if uiStore.isMobile && searchOpen && (searchResults.length || searchQuery)}
      <!-- The matches use the sheet's scroller in place of the selection. -->
    {:else if uiStore.selectedSatData.length === 0}
      {#if uiStore.satelliteList.length === 0 && sourcesStore.loading}
        {#if !searchOpen || !searchQuery}
          <div class="empty" role="status">Loading satellites…</div>
        {/if}
      {:else if uiStore.satelliteList.length === 0 && sourcesStore.enabledIds.size === 0}
        <div class="empty empty-warn">No sources loaded</div>
      {:else}
        <div class="empty">{uiStore.isMobile ? 'Tap a satellite to select' : 'Click a satellite to select'}</div>
      {/if}
    {:else}
      <div class="header-row">
        <label class="visibility" for={listId + '-all'}>
          <Checkbox id={listId + '-all'} size="sm" class="master-cb" aria-label="Show selected satellites"
            checked={!someHidden}
            mixed={someHidden && uiStore.hiddenSelectedSats.size < uiStore.selectedSatData.length}
            onchange={toggleAll} />
        </label>
        <span class="count">{uiStore.selectedSatData.length} selected</span>
        <Button size="xs" onclick={() => uiStore.toggleSelectionPasses()} title="Predict passes">{@html ICON_PASSES} Passes</Button>
        <Button size="xs" onclick={clearAll}>Clear</Button>
      </div>
      <div class="sat-list">
        {#each uiStore.selectedSatData as sat}
          {@const hidden = uiStore.hiddenSelectedSats.has(sat.noradId)}
          {@const label = aosLabel(sat.noradId)}
          <div class="sat-row" id={listId + '-sat-' + sat.noradId} class:sat-hidden={hidden}>
            <div class="sat-compact">
              <label class="visibility" for={listId + '-show-' + sat.noradId}>
                <Checkbox id={listId + '-show-' + sat.noradId} size="sm" color={colorRgb(sat)} aria-label="Show {sat.name}"
                  checked={!hidden}
                  onchange={() => uiStore.toggleSatVisibility(sat.noradId)} />
              </label>
              <button type="button" class="expand-btn" aria-expanded={expandedSats.has(sat.noradId)} onclick={() => toggle(sat.noradId)} title={sat.name}>
                <span class="sat-summary">
                  <span class="sat-name">{sat.name}</span>
                  <span class="pill">Alt {fmt(sat.altKm, 0)} km</span>
                  {#if label !== null}
                    <span class="pill aos-pill" class:aos-live={label === 'LIVE'}>{label === 'LIVE' ? 'LIVE' : `AOS ${label}`}</span>
                  {/if}
                </span>
                <svg viewBox="0 0 10 6" width="8" height="5" fill="currentColor" class:rotated={expandedSats.has(sat.noradId)}>
                  <polygon points="0,0 10,0 5,6"/>
                </svg>
              </button>
              <button class="deselect-btn" aria-label="Deselect {sat.name}" onclick={() => deselect(sat.noradId)} title="Deselect">&times;</button>
            </div>
            {#if expandedSats.has(sat.noradId)}
              <div class="sat-detail">
                <div class="detail-grid">
                  <span class="dl">NORAD ID</span><span class="dv">{sat.noradId}</span>
                  <span class="dl">Latitude</span><span class="dv">{fmt(sat.latDeg, 2)}&deg;</span>
                  <span class="dl">Longitude</span><span class="dv">{fmt(sat.lonDeg, 2)}&deg;</span>
                  <span class="dl">Speed</span><span class="dv">{fmt(sat.speedKmS, 2)} km/s</span>
                  <span class="dl">Ang. rate</span><span class="dv">{(sat.angularRateDegS ?? 0).toFixed(2)}°/s</span>
                  {#if sat.magStr !== null}
                    <span class="dl">Magnitude</span><span class="dv">{sat.magStr}</span>
                  {/if}
                  <span class="dl">Period</span><span class="dv">{fmt(sat.periodMin, 1)} min</span>
                  <!-- <span class="dl">Inclination</span><span class="dv">{fmt(sat.incDeg, 2)}&deg;</span>
                  <span class="dl">Eccentricity</span><span class="dv">{sat.eccen.toFixed(5)}</span>
                  <span class="dl">RAAN</span><span class="dv">{fmt(sat.raanDeg, 2)}&deg;</span> -->
                </div>
                <div class="detail-actions">
                  <Button size="xs" active={beamStore.locked && beamStore.lockedNoradId === sat.noradId} onclick={() => {
                      if (beamStore.locked && beamStore.lockedNoradId === sat.noradId) {
                        beamStore.unlock();
                      } else {
                        beamStore.lockToSatellite(sat.noradId, sat.name);
                      }
                    }} title="Track this satellite with the antenna beam">{@html ICON_RADAR} {beamStore.locked && beamStore.lockedNoradId === sat.noradId ? 'Untrack' : 'Track'}</Button>
                  {#if hasSatnogsData(sat.noradId)}
                    <Button size="xs" onclick={() => {
                      uiStore.satDatabaseNoradId = sat.noradId;
                      uiStore.satDatabaseOpen = true;
                      if (uiStore.isMobile) uiStore.openMobileSheet('sat-database');
                    }} title="View SatNOGS database entry">{@html ICON_DATABASE} SatNOGS</Button>
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="selection" title="Satellites" icon={selIcon} {headerExtra} footer={searchOpen ? undefined : selFooter}>
    {@render windowContent()}
  </MobileSheet>
{:else}
  <DraggableWindow clearTools id="selection" title="Selection" icon={selIcon} {headerExtra} footer={selFooter} bind:open={uiStore.selectionWindowOpen} focus={uiStore.selectionWindowFocus} initialX={9999} initialY={200}>
    {@render windowContent()}
  </DraggableWindow>
{/if}

<style>
  .sel-mode-bar {
    display: flex;
    align-items: center;
    gap: 1px;
    margin-left: auto;
    margin-right: 8px;
  }
  .sw {
    min-width: 220px;
    max-width: 320px;
  }
  .sw.phone { min-width: 0; max-width: unset; width: 100%; }
  :global(.sheet) .sel-mode-bar :global(button) { min-height: 32px; margin-block: -4px; }
  .phone .search-box :global(.search-input) { font-size: 16px; min-height: 44px; }
  .phone .search-results {
    position: static;
    max-height: none;
    overflow: visible;
    border: 0;
    background: none;
    margin-top: 6px;
  }
  .phone .search-item { min-height: 44px; border-radius: 9px; font-size: 14px; }
  .phone .search-name, .phone .sat-name {
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: 1.3;
  }
  .phone .search-norad { font-size: 12px; }
  .phone .header-row :global(button) { min-height: 36px; }
  .phone .sat-list { max-height: none; overflow: visible; }
  .phone .sat-compact { padding: 0; gap: 0; }
  .phone .expand-btn, .phone .detail-actions :global(button) { min-height: 44px; }
  .phone .visibility, .phone .deselect-btn {
    width: 44px;
    min-height: 44px;
    flex: none;
  }
  .phone .visibility { margin-left: -10px; }
  .phone .deselect-btn { margin-right: -10px; font-size: 18px; }
  .phone .sat-summary { flex-wrap: wrap; row-gap: 2px; }
  .phone .sat-name { flex-basis: 8em; font-size: 14px; }
  .phone .sat-detail { padding: 4px 0; }
  .phone .detail-grid { row-gap: 4px; font-size: 12px; }
  @media (max-width: 339px) {
    .phone .detail-grid { grid-template-columns: auto 1fr; }
  }
  @media (min-width: 520px) and (max-height: 500px) {
    .sw.phone:has(.header-row) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      column-gap: 12px;
    }
    .phone .sat-list { grid-column: 1 / -1; }
  }
  .search-box {
    position: relative;
    margin-bottom: 6px;
  }
  :global(.search-input) { width: 100%; }
  .search-results {
    position: absolute;
    left: 0; right: 0;
    top: 100%;
    background: var(--modal-bg);
    border: 1px solid var(--border);
    border-top: none;
    z-index: 10;
    max-height: 180px;
    overflow-y: auto;
  }
  .search-item, .expand-btn {
    font: inherit;
    padding: 0;
    background: none;
    border: 0;
    text-align: left;
  }
  .search-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 4px 8px;
    font-size: 12px;
    color: var(--text-dim);
    cursor: pointer;
  }
  .search-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .search-item:hover, .search-item.selected {
    background: var(--row-highlight);
    color: var(--text);
  }
  .search-norad {
    color: var(--text-ghost);
    font-size: 10px;
    flex: none;
  }
  .search-empty {
    padding: 6px 8px;
    font-size: 11px;
    color: var(--text-ghost);
  }
  .empty {
    color: var(--text-ghost);
    font-size: 12px;
    padding: 4px 0;
  }
  .empty-warn {
    color: var(--danger);
  }
  .header-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
  }
  .count {
    font-size: 12px;
    color: var(--text-ghost);
    flex: 1;
  }

  .sat-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: clamp(80px, calc(100dvh - 245px), 300px);
    overflow-y: auto;
  }
  .sat-row {
    border-left: 2px solid transparent;
  }
  .sat-compact {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 3px 0;
  }
  .visibility {
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .sat-hidden .sat-name,
  .sat-hidden .pill { opacity: 0.35; }
  .header-row :global(.master-cb) { margin-left: 2px; margin-right: 4px; opacity: 0.45; }
  .header-row :global(.master-cb:hover) { opacity: 0.7; }
  .sat-summary, .expand-btn {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: 1;
    min-width: 0;
  }
  .sat-name {
    font-size: 12px;
    color: var(--text);
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .expand-btn:hover .sat-name { color: var(--text-muted); }
  .pill {
    font-size: 10px;
    color: var(--text-faint);
    background: var(--ui-bg);
    padding: 1px 4px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .aos-pill {
    color: var(--text-muted);
  }
  .aos-live {
    color: var(--live);
  }
  .expand-btn {
    color: var(--text-ghost);
    cursor: pointer;
    padding: 2px 3px 2px 0;
  }
  .expand-btn:hover { color: var(--text-dim); }
  .expand-btn svg {
    flex: none;
    transition: transform 0.15s;
  }
  @media (prefers-reduced-motion: reduce) { .expand-btn svg { transition: none; } }
  .expand-btn svg.rotated {
    transform: rotate(180deg);
  }
  .deselect-btn {
    background: none;
    border: none;
    color: var(--text-ghost);
    cursor: pointer;
    font-size: 14px;
    padding: 0 2px;
    line-height: 1;
    flex-shrink: 0;
  }
  .deselect-btn:hover { color: var(--danger-bright); }

  .sat-detail {
    padding: 2px 0 4px 14px;
  }
  .detail-actions {
    display: flex;
    gap: 4px;
    margin-top: 5px;
  }
  .detail-grid {
    display: grid;
    grid-template-columns: auto 1fr auto 1fr;
    gap: 1px 8px;
    font-size: 11px;
  }
  .dl {
    color: var(--text-ghost);
  }
  .dv {
    color: var(--text-dim);
  }
  .lock-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    max-width: 320px;
  }
  :global(.sheet) .lock-row { max-width: none; }
  .lock-label {
    color: var(--text-ghost);
    font-size: 11.5px;
  }
  .lock-value {
    color: var(--text-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lock-hint {
    color: var(--text-ghost);
    font-size: 10px;
    margin-left: auto;
    flex: none;
  }
</style>
