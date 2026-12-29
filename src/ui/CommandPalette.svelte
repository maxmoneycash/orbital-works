<script lang="ts">
  import { ViewMode } from '../types';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore } from '../stores/world.svelte';
  import { rotatorStore } from '../stores/rotator.svelte';
  import { timeStore } from '../stores/time.svelte';
  import { settingsStore } from '../stores/settings.svelte';
  import { getPresetSettings } from '../graphics';
  import { getSimPresetSettings } from '../simulation';
  import { TLE_SOURCES } from '../data/tle-sources';
  import { sourcesStore } from '../stores/sources.svelte';
  import { PLANETS } from '../bodies';
  import { defaultConfig } from '../config';
  import { observerStore } from '../stores/observer.svelte';
  import { parseUnixInput } from './shared/time-input';
  import { unixToEpoch } from '../astro/epoch';
  import { formatDatetimeTz } from '../format';
  import { tick } from 'svelte';
  import { ICON_BACK, ICON_CLOSE } from './shared/icons';
  import { resetWindowLayout } from './shared/DraggableWindow.svelte';

  interface PaletteAction {
    id: string;
    category: string;
    label: string;
    keywords?: string;
    shortcut?: string;
    execute: () => void;
  }

  let query = $state('');
  let highlightedId = $state<string | number | null>(null);
  let mode = $state<'commands' | 'satellites' | 'epoch'>('commands');
  const satMode = $derived(mode === 'satellites');
  const epochMode = $derived(mode === 'epoch');
  let nested = false;
  let dialogEl: HTMLDialogElement | undefined;
  const epochInput = $derived(parseUnixInput(query));
  let inputEl: HTMLInputElement | undefined = $state();
  let listEl: HTMLDivElement | undefined = $state();

  function close() {
    // Close before unmount so the browser restores the opener. The next
    // window can then take focus without fighting a late focus callback.
    dialogEl?.close();
    uiStore.commandPaletteOpen = false;
    uiStore.commandPaletteSatMode = false;
    query = '';
    highlightedId = null;
    mode = 'commands';
    nested = false;
  }

  function closeForWindow(id: string, alreadyOpen: boolean) {
    close();
    if (!alreadyOpen) uiStore.requestWindowFocus(id);
  }

  // Build static action list
  function buildActions(): PaletteAction[] {
    const actions: PaletteAction[] = [];
    const toggle = (key: Parameters<typeof uiStore.toggleTrackerWindow>[0]) => () => {
      close();
      uiStore.toggleTrackerWindow(key);
    };

    const toggleFloating = (id: string, tool: 'constellation' | 'phasedArray' | 'waveform' | 'linkBudget') => () => {
      const key = `${tool}Open` as const;
      closeForWindow(id, uiStore[key]);
      uiStore[key] = !uiStore[key];
      uiStore[`${tool}Focus`]++;
    };
    const toggleCraft = (tool: 'designer' | 'anatomy') => () => {
      closeForWindow(tool, uiStore.isMobile ? uiStore.activeMobileSheet === tool : uiStore[`${tool}Open`]);
      uiStore.toggleSpacecraftTool(tool);
    };

    // Satellite
    actions.push({ id: 'sat-search', category: 'Satellite', label: 'Search Satellite...', shortcut: 'Ctrl+F', execute: () => showMode('satellites', true) });
    actions.push({ id: 'sat-deselect-all', category: 'Satellite', label: 'Deselect All', keywords: 'clear unselect', execute: () => { uiStore.onDeselectAll?.(); close(); } });

    // Time
    actions.push({ id: 'time-pause', category: 'Time', label: 'Play / Pause', shortcut: 'Space', execute: () => { timeStore.togglePause(); close(); } });
    actions.push({ id: 'time-faster', category: 'Time', label: 'Speed Up', shortcut: '.', execute: () => { timeStore.stepForward(); close(); } });
    actions.push({ id: 'time-slower', category: 'Time', label: 'Slow Down', shortcut: ',', execute: () => { timeStore.stepBackward(); close(); } });
    actions.push({ id: 'time-reset', category: 'Time', label: 'Reset Speed', shortcut: '/', execute: () => { timeStore.resetSpeed(); close(); } });
    actions.push({ id: 'time-now', category: 'Time', label: 'Jump to Now', execute: () => { timeStore.jumpToNow(); close(); } });
    actions.push({ id: 'time-epoch', category: 'Time', label: 'Set Epoch...', keywords: 'unix timestamp jump goto', execute: () => showMode('epoch', true) });

    // View toggles
    actions.push({ id: 'view-spotlight', category: 'View', label: 'Toggle Spotlight', keywords: 'hide unselected focus', execute: () => { uiStore.setToggle('hideUnselected', !uiStore.hideUnselected); close(); } });
    actions.push({ id: 'view-orbits', category: 'View', label: 'Toggle Orbits', shortcut: 'L', keywords: 'trajectories paths', execute: () => { uiStore.setToggle('showOrbits', !uiStore.showOrbits); close(); } });
    actions.push({ id: 'view-clouds', category: 'View', label: 'Toggle Clouds', shortcut: 'C', keywords: 'weather atmosphere', execute: () => { uiStore.setToggle('showClouds', !uiStore.showClouds); close(); } });
    actions.push({ id: 'view-night', category: 'View', label: 'Toggle Night Lights', shortcut: 'N', keywords: 'dark side cities', execute: () => { uiStore.setToggle('showNightLights', !uiStore.showNightLights); close(); } });
    actions.push({ id: 'view-countries', category: 'View', label: 'Toggle Countries', keywords: 'borders outlines', execute: () => { uiStore.setToggle('showCountries', !uiStore.showCountries); close(); } });
    actions.push({ id: 'view-grid', category: 'View', label: 'Toggle Grid', keywords: 'latitude longitude lines', execute: () => { uiStore.setToggle('showGrid', !uiStore.showGrid); close(); } });
    actions.push({ id: 'view-hud', category: 'View', label: 'Toggle HUD', shortcut: '`', keywords: 'chrome ui hide show interface', execute: () => { uiStore.chromeVisible = !uiStore.chromeVisible; close(); } });
    actions.push({ id: 'view-reset-camera', category: 'View', label: 'Reset Camera', shortcut: 'Home', keywords: 'default zoom center', execute: () => { uiStore.onResetCamera?.(); close(); } });
    if (!uiStore.orreryMode) {
      actions.push({ id: 'view-2d3d', category: 'View', label: 'Toggle 2D / 3D', shortcut: 'M', keywords: 'map globe', execute: () => { uiStore.onToggleViewMode?.(); close(); } });
      actions.push({ id: 'view-sky', category: 'View', label: 'Toggle Sky View', shortcut: 'S', keywords: 'observer ground horizon azimuth elevation pov', execute: () => { uiStore.onToggleSkyView?.(); close(); } });
    }

    // Marker groups
    for (const group of defaultConfig.markerGroups) {
      actions.push({
        id: `markers-${group.id}`,
        category: 'View',
        label: `Toggle ${group.label}`,
        keywords: 'markers',
        execute: () => { uiStore.setMarkerGroupVisible(group.id, !(uiStore.markerVisibility[group.id] ?? false)); close(); },
      });
    }

    // Observer
    actions.push({ id: 'obs-geolocation', category: 'Observer', label: 'Use My Location', keywords: 'gps geolocation browser position', execute: () => {
      observerStore.requestLocation(({ coords }) => observerStore.setFromPosition(coords));
      close();
    } });

    // Navigation
    actions.push({ id: 'nav-flight', category: 'Navigate', label: 'Fly Starship', keywords: 'autopilot planets space tour', execute: () => { close(); void worldStore.ride(); } });
    actions.push({ id: 'nav-earth', category: 'Navigate', label: 'Earth', execute: () => { uiStore.onNavigateTo?.('earth'); close(); } });
    actions.push({ id: 'nav-pad', category: 'Navigate', label: 'Launch pad', keywords: 'starship starbase launch texas', execute: () => { close(); worldStore.go({ stop: 'pad' }); } });
    actions.push({ id: 'nav-catch', category: 'Navigate', label: 'Catch', keywords: 'booster super heavy starship tower chopsticks game', execute: () => { close(); worldStore.go({ stop: 'pad', at: 'catch' }); } });
    actions.push({ id: 'nav-starship', category: 'Navigate', label: 'Starship Evolution', keywords: 'starship generations look inside vehicle engines', execute: () => { close(); worldStore.go({ stop: 'pad', at: 'free' }); } });
    actions.push({ id: 'nav-moon', category: 'Navigate', label: 'Moon', keywords: 'moon base land lunar south pole rover', execute: () => { close(); worldStore.go({ stop: 'moon' }); } });
    actions.push({ id: 'nav-roman', category: 'Navigate', label: 'Roman telescope', keywords: 'nasa l2 observatory', execute: () => { close(); worldStore.go({ stop: 'roman' }); } });
    actions.push({ id: 'nav-deep', category: 'Navigate', label: 'Deep space', keywords: 'nebula galaxy pictures webb roman fly', execute: () => { close(); worldStore.go({ stop: 'deep' }); } });
    actions.push({ id: 'nav-solar', category: 'Navigate', label: 'Solar System', keywords: 'orrery planets', execute: () => { uiStore.onNavigateTo?.('solar-system'); close(); } });
    for (const planet of PLANETS) {
      actions.push({
        id: `nav-${planet.id}`,
        category: 'Navigate',
        label: planet.name,
        execute: () => { uiStore.onNavigateTo?.(planet.id); close(); },
      });
    }

    // Data sources
    actions.push({
      id: 'data-sources-window',
      category: 'Data',
      label: 'Toggle Data Sources',
      shortcut: 'D',
      keywords: 'tle satellite source celestrak custom',
      execute: toggle('dataSourcesOpen'),
    });
    actions.push({
      id: 'data-refresh',
      category: 'Data',
      label: 'Refresh All Sources',
      keywords: 'reload fetch tle update',
      execute: () => { uiStore.onRefreshTLE?.(); close(); },
    });
    for (const src of TLE_SOURCES) {
      if (src.group === 'none') continue;
      actions.push({
        id: `data-toggle-${src.group}`,
        category: 'Data',
        label: `Toggle ${src.name}`,
        keywords: 'tle satellite group source',
        execute: () => { sourcesStore.toggleSource(`celestrak:${src.group}`); close(); },
      });
    }

    // Graphics presets
    actions.push({ id: 'gfx-standard', category: 'Graphics', label: 'Apply Standard', keywords: 'preset low', execute: () => { settingsStore.applyGraphics(getPresetSettings('standard')); close(); } });
    actions.push({ id: 'gfx-rtx', category: 'Graphics', label: 'Apply RTX', keywords: 'preset high bloom', execute: () => { settingsStore.applyGraphics(getPresetSettings('rtx')); close(); } });

    // Simulation presets
    actions.push({ id: 'sim-approx', category: 'Simulation', label: 'Apply Approximate', keywords: 'preset analytical fast', execute: () => { settingsStore.applySimulation(getSimPresetSettings('approximate')); close(); } });
    actions.push({ id: 'sim-accurate', category: 'Simulation', label: 'Apply Accurate', keywords: 'preset sgp4 precise', execute: () => { settingsStore.applySimulation(getSimPresetSettings('accurate')); close(); } });

    // Windows
    actions.push({ id: 'win-time', category: 'Window', label: 'Toggle Time Control', execute: toggle('timeWindowOpen') });
    actions.push({ id: 'win-view', category: 'Window', label: 'Toggle View', execute: toggle('viewWindowOpen') });
    actions.push({ id: 'win-settings', category: 'Window', label: 'Toggle Settings', execute: toggle('settingsOpen') });
    actions.push({ id: 'win-selection', category: 'Window', label: 'Toggle Selection', keywords: 'selected satellites panel', execute: toggle('selectionWindowOpen') });
    actions.push({ id: 'win-passes', category: 'Window', label: 'Toggle Passes', shortcut: 'P', keywords: 'pass predictor observer satellite', execute: toggle('passesWindowOpen') });
    actions.push({ id: 'win-observer', category: 'Window', label: 'Toggle Observer', shortcut: 'O', keywords: 'location gps coordinates sun moon twilight', execute: toggle('observerWindowOpen') });
    actions.push({ id: 'win-polar', category: 'Window', label: 'Toggle Polar Plot', keywords: 'azimuth elevation tracking', execute: toggle('polarPlotOpen') });
    actions.push({ id: 'win-constellation', category: 'Window', label: 'Toggle Constellation', keywords: 'starlink shells orbits licensed fcc gen1 gen2 population altitude inclination planes', execute: toggleFloating('constellation', 'constellation') });
    actions.push({ id: 'win-phased-array', category: 'Window', label: 'Toggle Phased Array', keywords: 'rf radio beam pattern array factor steering grating lobe sidelobe antenna element spacing', execute: toggleFloating('phased-array', 'phasedArray') });
    actions.push({ id: 'win-waveform', category: 'Window', label: 'Toggle Waveform', keywords: 'rf radio ofdm modulation constellation qam subcarrier spectrum signal modcod symbol', execute: toggleFloating('waveform', 'waveform') });
    actions.push({ id: 'win-designer', category: 'Window', label: 'Toggle Designer', keywords: 'ai generate design create satellite spacecraft mission concept build custom', execute: toggleCraft('designer') });
    actions.push({ id: 'win-anatomy', category: 'Window', label: 'Toggle Anatomy', keywords: 'spacecraft hardware parts subsystem exploded bus payload mass power budget', execute: toggleCraft('anatomy') });
    actions.push({ id: 'telemetry', category: 'View', label: 'Live telemetry: frames from ground stations', keywords: 'telemetry satnogs downlink frames ax25 beacon ground station radio live decoded hex packets', execute: () => { closeForWindow('telemetry', uiStore.telemetryActive); uiStore.openTelemetry(); } });
    actions.push({ id: 'census', category: 'View', label: 'Orbital census: everything in orbit', keywords: 'census debris rocket body payload space junk catalogue satcat leo meo geo objects count population', execute: () => { closeForWindow('census', uiStore.censusActive); uiStore.openCensus(); } });
    actions.push({ id: 'roman-story', category: 'View', label: 'Roman Space Telescope: the story', keywords: 'roman nasa telescope observatory wfirst l2 mirror optics coronagraph wide field instrument 3d model downlink', execute: () => { close(); worldStore.go({ stop: 'roman', at: 'story' }); } });
    actions.push({ id: 'roman-path', category: 'View', label: 'Roman’s path to L2', keywords: 'roman l2 deep space trajectory jwst euclid orbit lagrange halo launch', execute: () => { close(); worldStore.go({ stop: 'roman', at: 'path' }); } });
    actions.push({ id: 'win-linkbudget', category: 'Window', label: 'Toggle Link Budget', keywords: 'rf eirp fspl phased array beam gain modulation ku ka e-band signal', execute: toggleFloating('linkbudget', 'linkBudget') });
    actions.push({ id: 'win-rotator', category: 'Window', label: 'Toggle Rotator', shortcut: 'R', keywords: 'radar scope antenna dish sky overhead rotator', execute: toggle('rotatorOpen') });
    actions.push({ id: 'win-theme', category: 'Window', label: 'Toggle Theme Editor', keywords: 'color appearance dark light', execute: toggle('themeEditorOpen') });
    actions.push({ id: 'win-feedback', category: 'Window', label: 'Toggle Feedback', shortcut: 'F', keywords: 'haptic audio vibration sound buttplug', execute: toggle('feedbackWindowOpen') });
    actions.push({ id: 'rotator-connect', category: 'Rotator', label: 'Connect Rotator', keywords: 'antenna serial websocket hamlib rotctld easycomm gs232', execute: () => { rotatorStore.connect(); close(); } });
    actions.push({ id: 'rotator-disconnect', category: 'Rotator', label: 'Disconnect Rotator', execute: () => { rotatorStore.disconnect(); close(); } });
    actions.push({ id: 'rotator-autoslew', category: 'Rotator', label: 'Toggle Auto Slew', keywords: 'tracking antenna satellite rotator auto', execute: () => { rotatorStore.setAutoTrack(!rotatorStore.autoTrack); close(); } });
    actions.push({ id: 'win-help', category: 'Window', label: 'Show Help', keywords: 'info controls keyboard', execute: () => { uiStore.infoModalOpen = true; close(); } });
    actions.push({ id: 'win-reset-layout', category: 'Window', label: 'Reset Window Positions', keywords: 'layout default reset restore', execute: () => { close(); resetWindowLayout(); } });

    return actions;
  }

  const staticActions = buildActions();
  const lastSatIdx = staticActions.map(a => a.category).lastIndexOf('Satellite');

  // Build full action list (static + dynamic per-selected-sat deselect, grouped with Satellite category)
  let allActions = $derived.by(() => {
    // Only offer layers that can be changed in the active projection.
    const actions = uiStore.viewMode === ViewMode.VIEW_2D
      ? staticActions.filter(a => a.id !== 'view-orbits' && a.id !== 'view-clouds')
      : staticActions;
    const selectedSats = uiStore.selectedSatellites;
    if (!selectedSats.size) return actions;
    const dynamicActions: PaletteAction[] = Array.from(selectedSats, s => ({
      id: `sat-deselect-${s.noradId}`,
      category: 'Satellite',
      label: `Deselect ${s.name} #${s.noradId}`,
      keywords: 'remove unselect',
      execute: () => { uiStore.onDeselectSatellite?.(s.noradId); close(); },
    }));
    // Insert after last Satellite action so they're grouped together
    const result = [...actions];
    result.splice(lastSatIdx + 1, 0, ...dynamicActions);
    return result;
  });

  // Filter actions by query
  let filteredActions = $derived.by(() => {
    if (satMode || epochMode) return [];
    if (!query) return allActions;
    const q = query.toLowerCase();
    return allActions.filter(a => {
      const searchable = `${a.category} ${a.label} ${a.keywords ?? ''}`.toLowerCase();
      return searchable.includes(q);
    });
  });

  // Satellite search results
  let satResults = $derived(satMode ? uiStore.satelliteMatches(query, 20) : []);

  let totalResults = $derived(satMode ? satResults.length : filteredActions.length);

  // Catalogue refreshes and changes to the selection can move an option.
  // Keep both the highlight and the announced option on the same object.
  function resultId(index: number) {
    return satMode ? satResults[index]?.noradId : filteredActions[index]?.id;
  }
  const selectedIndex = $derived(highlightedId === null ? 0 : Math.max(0, satMode
    ? satResults.findIndex(s => s.noradId === highlightedId)
    : filteredActions.findIndex(a => a.id === highlightedId)));
  const activeId = $derived(resultId(selectedIndex));

  function showMode(next: typeof mode, fromCommands = false) {
    mode = next;
    nested = fromCommands;
    query = '';
    onInput();
    inputEl?.focus({ preventScroll: true });
  }

  function cancel(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    // A direct search is already the top level. Only go back a step if
    // the visitor picked Search or Set Epoch from the command list.
    if (nested) showMode('commands');
    else close();
  }

  function selectSatellite(noradId: number) {
    close();
    if (uiStore.isMobile) {
      if (uiStore.activeMobileSheet !== 'selection') uiStore.toggleTrackerWindow('selectionWindowOpen');
    } else {
      uiStore.requestWindowFocus('selection');
      uiStore.selectionWindowOpen = true;
      uiStore.selectionWindowFocus++;
    }
    uiStore.onSelectSatellite?.(noradId);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!uiStore.commandPaletteOpen || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      if (e.repeat) e.preventDefault();
      else cancel(e);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (!e.altKey && !e.shiftKey && !(e.ctrlKey && e.metaKey) && (key === 'f' || key === 'k')) {
        e.preventDefault();
        if (e.repeat) return;
        const next = key === 'f' ? 'satellites' : 'commands';
        if (mode !== next) showMode(next);
        else {
          inputEl?.focus({ preventScroll: true });
          inputEl?.select();
        }
      }
      return;
    }
    if (e.altKey || e.shiftKey) return;

    // Keep focus in the search field while the active result changes.
    // Enter on the Back button must activate only that button.
    if (e.target !== inputEl) return;
    if (!epochMode && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const index = Math.max(0, Math.min(selectedIndex + step, totalResults - 1));
      highlightedId = resultId(index) ?? null;
      scrollToSelected();
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (epochMode) {
        if (epochInput.ok) {
          timeStore.warpToEpoch(unixToEpoch(epochInput.unix));
          close();
        }
      } else if (satMode) {
        if (satResults[selectedIndex]) selectSatellite(satResults[selectedIndex].noradId);
      } else {
        if (filteredActions[selectedIndex]) {
          filteredActions[selectedIndex].execute();
        }
      }
      return;
    }
  }

  function scrollToSelected() {
    tick().then(() => {
      const item = listEl?.querySelector('.selected');
      item?.scrollIntoView({ block: 'nearest' });
    });
  }

  function onOverlayClick(e: MouseEvent) {
    if (e.target === e.currentTarget) close();
  }

  function showPalette(dialog: HTMLDialogElement) {
    dialogEl = dialog;
    // On phones only the visual viewport shrinks above the keyboard.
    const viewport = window.visualViewport;
    const fit = () => {
      const visible = viewport?.scale === 1 ? viewport : null;
      dialog.style.top = (visible?.offsetTop ?? 0) + 'px';
      dialog.style.setProperty('--available', (visible?.height ?? window.innerHeight) + 'px');
    };
    fit();
    viewport?.addEventListener('scroll', fit);
    viewport?.addEventListener('resize', fit);
    window.addEventListener('resize', fit);
    // Set the dialog's initial focus before showModal, including when
    // the Back button precedes the input in keyboard order.
    dialog.querySelector('input')!.autofocus = true;
    dialog.showModal();
    return {
      destroy() {
        viewport?.removeEventListener('scroll', fit);
        viewport?.removeEventListener('resize', fit);
        window.removeEventListener('resize', fit);
        dialog.close();
        dialogEl = undefined;
      },
    };
  }

  $effect.pre(() => {
    if (!uiStore.commandPaletteOpen) return;
    // A top-layer dialog must never keep the next scene inert.
    if (worldStore.stop !== 'earth' || worldStore.scene === 'out' || worldStore.riding) {
      close();
    } else if (uiStore.commandPaletteSatMode) {
      uiStore.commandPaletteSatMode = false;
      showMode('satellites');
    }
  });

  function onInput() {
    highlightedId = null;
    if (listEl) listEl.scrollTop = 0;
  }
</script>

{#if uiStore.commandPaletteOpen}
  <dialog class="palette-overlay" aria-label="Command palette" use:showPalette
    onkeydown={handleKeydown} oncancel={cancel} onclick={onOverlayClick}>
    <div class="palette">
      <div class="palette-input-row">
        {#if satMode || epochMode}
          <button type="button" class="back-btn" aria-label="Back to commands" onclick={() => showMode('commands')}>{@html ICON_BACK}</button>
        {/if}
        <input
          bind:this={inputEl}
          bind:value={query}
          oninput={onInput}
          class="palette-input"
          type="text"
          role={epochMode ? 'textbox' : 'combobox'}
          aria-invalid={epochMode && query && !epochInput.ok ? true : undefined}
          aria-autocomplete={epochMode ? undefined : 'list'}
          aria-expanded={epochMode ? undefined : totalResults > 0}
          aria-controls={epochMode ? undefined : 'command-results'}
          aria-activedescendant={activeId === undefined ? undefined : `command-result-${activeId}`}
          aria-describedby={epochMode ? 'command-status' : undefined}
          placeholder={satMode ? 'Search satellites' : epochMode ? 'Unix timestamp' : 'Search'}
          aria-label={satMode ? 'Search satellites' : epochMode ? 'Unix timestamp' : 'Search commands'}
          spellcheck="false"
          autocomplete="off"
        />
        <button type="button" class="close-btn" aria-label="Close command palette" onclick={close}>{@html ICON_CLOSE}</button>
      </div>
      <div class="palette-list" bind:this={listEl}>
        {#if !epochMode}
          <div id="command-results" role="listbox" aria-label={satMode ? 'Satellites' : 'Commands'} hidden={totalResults === 0}>
            {#each satResults as sr, i}
              <button type="button" tabindex="-1"
                class="palette-item" title={sr.name}
                role="option" id="command-result-{sr.noradId}" aria-selected={i === selectedIndex}
                onmousedown={(e) => e.preventDefault()}
                class:selected={i === selectedIndex}
                onclick={() => selectSatellite(sr.noradId)}
                onmousemove={() => highlightedId = sr.noradId}
              >
                <span class="item-label satellite">{sr.name}</span>
                <span class="item-shortcut">#{sr.noradId}</span>
              </button>
            {/each}
            {#each filteredActions as action, i}
              <button type="button" tabindex="-1"
                class="palette-item"
                role="option" id="command-result-{action.id}" aria-selected={i === selectedIndex}
                onmousedown={(e) => e.preventDefault()}
                class:selected={i === selectedIndex}
                onclick={() => action.execute()}
                onmousemove={() => highlightedId = action.id}
              >
                <span class="item-category">{action.category}</span>
                <span class="item-label">{action.label}</span>
                {#if action.shortcut}
                  <span class="item-shortcut">{action.shortcut}</span>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
        <div role="status" id="command-status">
          {#if epochMode}
            <div class="palette-empty">
              {#if !query}
                Enter Unix time in seconds and press Enter
              {:else if epochInput.ok}
                Jump to {formatDatetimeTz(epochInput.unix, settingsStore.timezone)} {settingsStore.timezoneAbbrAt(epochInput.unix)}
              {:else}
                {epochInput.error}
              {/if}
            </div>
          {:else if !totalResults}
            <div class="palette-empty">{!satMode ? 'No matching actions' : sourcesStore.loading ? 'Loading satellites…' : query ? 'No matching satellites' : 'No satellites loaded'}</div>
          {/if}
        </div>
      </div>
    </div>
  </dialog>
{/if}

<style>
  .palette-overlay::backdrop {
    background: color-mix(in srgb, var(--modal-overlay) 45%, transparent);
  }
  .palette-overlay[open] {
    position: fixed;
    left: 0;
    margin: 0;
    border: none;
    color: inherit;
    background: transparent;
    width: 100%;
    height: var(--available);
    max-height: none;
    max-width: none;
    display: flex;
    justify-content: center;
    padding-top: max(8px, env(safe-area-inset-top), min(15vh, calc(var(--available) - 452px)));
    padding-bottom: max(8px, env(safe-area-inset-bottom));
  }

  .palette {
    background: color-mix(in srgb, var(--modal-bg) var(--glass-more, 84%), transparent);
    -webkit-backdrop-filter: blur(30px) saturate(1.5);
    backdrop-filter: blur(30px) saturate(1.5);
    border-radius: 20px;
    box-shadow: 0 30px 90px rgba(0, 0, 0, 0.5);
    overflow: hidden;
    width: 90%;
    max-width: 520px;
    max-height: min(440px, 100%);
    display: flex;
    flex-direction: column;
    align-self: flex-start;
  }

  .palette-input-row {
    display: flex;
    align-items: center;
  }

  .back-btn, .close-btn {
    display: grid;
    place-items: center;
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    width: 44px;
    height: 44px;
    flex: none;
    border-radius: 14px;
    margin: 0 4px;
  }
  .palette-input-row :global(svg) { width: 14px; height: 14px; }
  .palette-input-row button:hover { color: var(--text); background: var(--row-highlight); }
  .palette-input-row button:focus-visible { outline: 2px solid var(--text); outline-offset: -3px; }
  .back-btn + .palette-input { padding-left: 0; }
  .palette-input {
    min-width: 0;
    flex: 1;
    background: transparent;
    border: none;
    outline: none;
    color: var(--text);
    font-size: 19px;
    font-family: inherit;
    padding: 18px 0 14px 20px;
  }
  .palette-input::placeholder { color: var(--text-faint); }

  .palette-list {
    overflow-y: auto;
    overscroll-behavior: contain;
    flex: 1;
    padding: 0 8px 10px;
  }

  .palette-item {
    width: 100%;
    border: none;
    background: transparent;
    font: inherit;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 14px;
    color: var(--text-dim);
  }
  .palette-item.selected {
    background: color-mix(in srgb, var(--text) 14%, transparent);
    color: var(--text);
  }

  .item-category {
    color: var(--text-muted);
    font-size: 11px;
    min-width: 70px;
    flex-shrink: 0;
  }

  .item-label {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .satellite {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  @media (pointer: coarse), (max-width: 600px) {
    .palette-item { min-height: 44px; }
  }

  .item-shortcut {
    color: var(--text-muted);
    font-size: 12px;
  }

  .palette-empty {
    padding: 16px 12px;
    color: var(--text-muted);
    font-size: 13px;
    text-align: center;
  }
</style>
