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
  import type { SatellitePass } from '../passes/pass-types';
  import { fmtCountdownCompact } from '../format';

  /** Find the next upcoming (or active) pass for a satellite */
  function nextPass(noradId: number, passes: SatellitePass[], epoch: number): SatellitePass | null {
    // Active pass first
    for (const p of passes) {
      if (p.satNoradId === noradId && epoch >= p.aosEpoch && epoch <= p.losEpoch) return p;
    }
    // Next upcoming
    for (const p of passes) {
      if (p.satNoradId === noradId && p.aosEpoch > epoch) return p;
    }
    return null;
  }

  function aosLabel(noradId: number): string | null {
    const epoch = uiStore.passListEpoch;
    if (!epoch) return null;
    const pass = nextPass(noradId, uiStore.passes, epoch);
    if (!pass) return null;
    if (epoch >= pass.aosEpoch && epoch <= pass.losEpoch) return 'LIVE';
    const sec = (pass.aosEpoch - epoch) * 86400;
    return fmtCountdownCompact(sec);
  }

  let expandedSats = $state(new Set<number>());
  let searchQuery = $state('');
  let searchOpen = $state(false);
  const listId = $props.id();

  // When a new sat is added, collapse all and expand the new one
  $effect(() => {
    const id = uiStore.lastAddedSatNoradId;
    if (id !== null) {
      expandedSats = new Set([id]);
      uiStore.lastAddedSatNoradId = null;
    }
  });
  let searchResults = $derived.by(() => {
    if (!searchOpen) return [] as { noradId: number; name: string }[];
    const all = uiStore.getSatelliteList?.() ?? [];
    const selected = new Set(uiStore.selectedSatData.map(s => s.noradId));
    if (!searchQuery) {
      const results: { noradId: number; name: string }[] = [];
      for (const s of all) {
        if (!selected.has(s.noradId)) {
          results.push(s);
          if (results.length >= 10) break;
        }
      }
      return results;
    }
    const q = searchQuery.toLowerCase();
    const matches: { noradId: number; name: string }[] = [];
    for (const s of all) {
      if (!selected.has(s.noradId) && (s.name.toLowerCase().includes(q) || String(s.noradId).includes(q))) {
        matches.push(s);
        if (matches.length >= 10) break;
      }
    }
    return matches;
  });
  let searchSelectedIdx = $state(0);

  function selectFromSearch(noradId: number) {
    uiStore.onSelectSatellite?.(noradId);
    searchOpen = false;
    searchQuery = '';
    searchSelectedIdx = 0;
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
    else next.add(noradId);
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

  function showAll() {
    uiStore.hiddenSelectedSats = new Set();
  }

  function hideAll() {
    uiStore.hiddenSelectedSats = new Set(uiStore.selectedSatData.map(s => s.noradId));
  }

  function togglePasses() {
    uiStore.passesWindowOpen = !uiStore.passesWindowOpen;
    if (uiStore.passesWindowOpen) uiStore.onRequestPasses?.();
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
    <span class="lock-value">{uiStore.lockTarget}</span>
    <span class="lock-hint">dblclick to change</span>
  </div>
{/snippet}
{#snippet windowContent()}
  <div class="sw">
    <div class="search-box">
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
              class:selected={i === searchSelectedIdx}
              onclick={() => selectFromSearch(sr.noradId)}
              onmouseenter={() => searchSelectedIdx = i}
            >{sr.name} <span class="search-norad">#{sr.noradId}</span></button>
          {/each}
        </div>
      {:else if searchOpen && searchQuery}
        <div class="search-results" role="status">
          <div class="search-empty">No matches</div>
        </div>
      {/if}
    </div>
    {#if uiStore.selectedSatData.length === 0}
      {#if (uiStore.getSatelliteList?.() ?? []).length === 0 && !sourcesStore.loading && sourcesStore.enabledIds.size === 0}
        <div class="empty empty-warn">No sources loaded</div>
      {:else}
        <div class="empty">Click a satellite to select</div>
      {/if}
    {:else}
      <div class="header-row">
        <Checkbox size="sm" class="master-cb" aria-label="Show selected satellites"
          checked={!someHidden}
          mixed={someHidden && uiStore.hiddenSelectedSats.size < uiStore.selectedSatData.length}
          onchange={() => someHidden ? showAll() : hideAll()} />
        <span class="count">{uiStore.selectedSatData.length} selected</span>
        <Button size="xs" onclick={togglePasses} title="Predict passes">{@html ICON_PASSES} Passes</Button>
        <Button size="xs" onclick={clearAll}>Clear</Button>
      </div>
      <div class="sat-list">
        {#each uiStore.selectedSatData as sat}
          {@const hidden = uiStore.hiddenSelectedSats.has(sat.noradId)}
          <div class="sat-row" class:sat-hidden={hidden}>
            <div class="sat-compact">
              <Checkbox size="sm" color={colorRgb(sat)} aria-label="Show {sat.name}"
                checked={!hidden}
                onchange={() => uiStore.toggleSatVisibility(sat.noradId)} />
              <button type="button" class="sat-name" aria-expanded={expandedSats.has(sat.noradId)} onclick={() => toggle(sat.noradId)}>{sat.name}</button>
              <span class="pill">Alt {fmt(sat.altKm, 0)} km</span>
              {#if aosLabel(sat.noradId) != null}
                {@const label = aosLabel(sat.noradId)!}
                <span class="pill aos-pill" class:aos-live={label === 'LIVE'}>{label === 'LIVE' ? 'LIVE' : `AOS ${label}`}</span>
              {/if}
              <button class="expand-btn" aria-label="{expandedSats.has(sat.noradId) ? 'Collapse' : 'Expand'} {sat.name}" aria-expanded={expandedSats.has(sat.noradId)} onclick={() => toggle(sat.noradId)} title={expandedSats.has(sat.noradId) ? 'Collapse' : 'Expand'}>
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
  <MobileSheet id="selection" title="Satellites" icon={selIcon} {headerExtra} footer={selFooter}>
    {@render windowContent()}
  </MobileSheet>
{:else}
  <DraggableWindow id="selection" title="Selection" icon={selIcon} {headerExtra} footer={selFooter} bind:open={uiStore.selectionWindowOpen} focus={uiStore.selectionWindowFocus} initialX={9999} initialY={200}>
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
  @media (max-width: 767px) { .sw { max-width: unset; width: 100%; } }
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
  .search-item, .sat-name {
    font: inherit;
    padding: 0;
    background: none;
    border: 0;
    text-align: left;
  }
  .search-item {
    display: block;
    width: 100%;
    padding: 4px 8px;
    font-size: 12px;
    color: var(--text-dim);
    cursor: pointer;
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
    max-height: 300px;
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
  .sat-hidden .sat-name,
  .sat-hidden .pill { opacity: 0.35; }
  .header-row :global(.master-cb) { margin-left: 2px; margin-right: 4px; opacity: 0.45; }
  .header-row :global(.master-cb:hover) { opacity: 0.7; }
  .sat-name {
    font-size: 12px;
    color: var(--text);
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .sat-name:hover { color: var(--text-muted); }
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
    background: none;
    border: none;
    color: var(--text-ghost);
    cursor: pointer;
    padding: 2px 3px;
    line-height: 0;
    flex-shrink: 0;
  }
  .expand-btn:hover { color: var(--text-dim); }
  .expand-btn svg {
    transition: transform 0.15s;
  }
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
  }
  .lock-label {
    color: var(--text-ghost);
    font-size: 11.5px;
  }
  .lock-value {
    color: var(--text-dim);
  }
  .lock-hint {
    color: var(--text-ghost);
    font-size: 10px;
    margin-left: auto;
  }
</style>
