<script lang="ts">
  import { gameStore } from '../stores/game.svelte';
  import { careerStore } from '../stores/career.svelte';
  import { onMount } from 'svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { sourcesStore } from '../stores/sources.svelte';
  import { ICON_SEARCH, ICON_STARSHIP, ICON_NEBULA, ICON_CATCH, ICON_MOON, ICON_COMMAND, ICON_SELECTION, ICON_VIEW, ICON_TIME, ICON_SETTINGS, ICON_OBSERVER, ICON_HELP, ICON_2D, ICON_3D, ICON_SKY, ICON_PASSES, ICON_DATA_SOURCES, ICON_DATABASE, ICON_RADAR, ICON_FEEDBACK, ICON_DESIGNER, ICON_ARRAY, ICON_WAVEFORM, ICON_SHELLS, ICON_TELESCOPE, ICON_CENSUS, ICON_TELEMETRY } from './shared/icons';
  import { observerStore } from '../stores/observer.svelte';
  import { ViewMode } from '../types';

  let canvasEl: HTMLCanvasElement | undefined = $state();

  onMount(() => { uiStore.planetCanvasEl = canvasEl; });

  /**
   * The dock's tools, in groups. Each names itself (a tooltip and the
   * button's accessible name), says when it is on, and what it does.
   */
  interface Tool { tip: string; icon: string; on?: () => boolean; off?: () => boolean; run: () => void }
  const toggle = (k: 'satDatabaseOpen' | 'designerOpen' | 'censusOpen' | 'telemetryOpen' | 'constellationOpen' | 'phasedArrayOpen' | 'waveformOpen' | 'selectionWindowOpen' | 'passesWindowOpen' | 'rotatorOpen' | 'viewWindowOpen' | 'timeWindowOpen' | 'observerWindowOpen' | 'feedbackWindowOpen' | 'settingsOpen'): Tool['run'] => () => { uiStore[k] = !uiStore[k]; };
  const GROUPS: { label: string; tools: Tool[] }[] = [
    { label: 'Find', tools: [
      { tip: 'Search satellites · Ctrl F', icon: ICON_SEARCH, run: () => { uiStore.commandPaletteSatMode = true; uiStore.commandPaletteOpen = true; } },
      { tip: 'Command palette · Ctrl K', icon: ICON_COMMAND, run: () => { uiStore.commandPaletteOpen = true; } },
    ] },
    { label: 'View', tools: [
      { tip: '2D / 3D · M', icon: '', off: () => uiStore.orreryMode || uiStore.viewMode === ViewMode.VIEW_SKY, run: () => uiStore.onToggleViewMode?.() },
      { tip: 'Sky view · S', icon: ICON_SKY, on: () => uiStore.viewMode === ViewMode.VIEW_SKY, off: () => !observerStore.isSet || uiStore.orreryMode, run: () => uiStore.onToggleSkyView?.() },
    ] },
    { label: 'Explore', tools: [
      { tip: 'Orbital census', icon: ICON_CENSUS, on: () => uiStore.censusOpen, run: toggle('censusOpen') },
      { tip: 'Live telemetry', icon: ICON_TELEMETRY, on: () => uiStore.telemetryOpen, run: toggle('telemetryOpen') },
      { tip: 'Constellation', icon: ICON_SHELLS, on: () => uiStore.constellationOpen, run: toggle('constellationOpen') },
    ] },
    { label: 'Track', tools: [
      { tip: 'Selection', icon: ICON_SELECTION, on: () => uiStore.selectionWindowOpen, run: toggle('selectionWindowOpen') },
      { tip: 'Passes · P', icon: ICON_PASSES, on: () => uiStore.passesWindowOpen, run: toggle('passesWindowOpen') },
      { tip: 'Rotator · R', icon: ICON_RADAR, on: () => uiStore.rotatorOpen, run: toggle('rotatorOpen') },
      { tip: 'Observer · O', icon: ICON_OBSERVER, on: () => uiStore.observerWindowOpen, run: toggle('observerWindowOpen') },
      { tip: 'Time', icon: ICON_TIME, on: () => uiStore.timeWindowOpen, run: toggle('timeWindowOpen') },
      { tip: 'View', icon: ICON_VIEW, on: () => uiStore.viewWindowOpen, run: toggle('viewWindowOpen') },
    ] },
    { label: 'Engineering', tools: [
      { tip: 'SatNOGS database', icon: ICON_DATABASE, on: () => uiStore.satDatabaseOpen, run: toggle('satDatabaseOpen') },
      { tip: 'Designer', icon: ICON_DESIGNER, on: () => uiStore.designerOpen, run: toggle('designerOpen') },
      { tip: 'Phased array', icon: ICON_ARRAY, on: () => uiStore.phasedArrayOpen, run: toggle('phasedArrayOpen') },
      { tip: 'Waveform', icon: ICON_WAVEFORM, on: () => uiStore.waveformOpen, run: toggle('waveformOpen') },
    ] },
    { label: 'App', tools: [
      { tip: 'Feedback · F', icon: ICON_FEEDBACK, on: () => uiStore.feedbackWindowOpen, run: toggle('feedbackWindowOpen') },
      { tip: 'Settings', icon: ICON_SETTINGS, on: () => uiStore.settingsOpen, run: toggle('settingsOpen') },
      { tip: 'Help', icon: ICON_HELP, run: () => { uiStore.infoModalOpen = true; } },
    ] },
  ];

  let sourceLabel = $derived.by(() => {
    const n = sourcesStore.enabledSources.length;
    if (n === 0) return 'No sources';
    if (n === 1) return sourcesStore.enabledSources[0].name;
    return `${n} sources`;
  });
</script>

<div class="toolbar">
  <button class="planet-btn" title="Solar System Explorer" aria-label="Solar System Explorer" onclick={() => uiStore.onPlanetButtonClick?.()}>
    <canvas bind:this={canvasEl} width="56" height="56"></canvas>
  </button>

  <div class="dock" role="toolbar" aria-label="Tools">
    <!-- The Roman story, the app's front door, gets a named pill. -->
    <button class="feature" class:active={uiStore.romanStoryActive} data-tip="The Roman Space Telescope story" aria-label="The Roman Space Telescope story" onclick={() => uiStore.onEnterStory?.(0)}>
      <i class="live" aria-hidden="true"></i>{@html ICON_TELESCOPE}<span>Roman</span>
    </button>
    <button class="feature" data-tip="Starship Evolution: forty rockets learn to fly" aria-label="Starship Evolution" onclick={() => (uiStore.starship = 'free')}>
      {@html ICON_STARSHIP}<span>Starship</span>
    </button>
    <button class="feature" data-tip="Deep space: fly Starship into NASA's pictures" aria-label="Deep space" onclick={() => { uiStore.openVoyage(); }}>
      {@html ICON_NEBULA}<span>Deep space</span>
    </button>
    <a class="feature" href="/catch" data-tip="Catch: bring the booster home" aria-label="Catch">{@html ICON_CATCH}<span>Catch</span></a>
    <a class="feature" href="/moon" data-tip="Moon base: NASA's plan for the south pole" aria-label="Moon base">{@html ICON_MOON}<span>Moon</span></a>
    <!-- Command: the career and the mission, in one window over this tracker. -->
    <button class="feature game" class:active={gameStore.windowOpen} data-tip="Command: career and missions · G" aria-label="Command: career and missions" onclick={() => (gameStore.windowOpen = !gameStore.windowOpen)}>
      {#if careerStore.unseen}<i class="live" aria-hidden="true"></i>{/if}{@html ICON_RADAR}<span>Command</span>
    </button>
    <span class="sep" aria-hidden="true"></span>
    <button class="source-btn" class:active={uiStore.dataSourcesOpen} data-tip="Data sources · D" aria-label="Data sources" onclick={() => uiStore.dataSourcesOpen = !uiStore.dataSourcesOpen}>
      <span class="source-icon">{@html ICON_DATA_SOURCES}</span>
      <span class="source-label" class:no-sources={sourcesStore.enabledSources.length === 0}>{sourceLabel}</span>
    </button>
    {#each GROUPS as g (g.label)}
      <span class="sep" aria-hidden="true"></span>
      <div class="group" role="group" aria-label={g.label}>
        {#each g.tools as tool (tool.tip)}
          <button class="icon-btn" class:active={tool.on?.()} data-tip={tool.tip} aria-label={tool.tip} aria-pressed={tool.on ? !!tool.on() : undefined} disabled={tool.off?.()} onclick={tool.run}>
            {#if tool.icon}{@html tool.icon}{:else}{@html uiStore.viewMode === ViewMode.VIEW_3D ? ICON_2D : ICON_3D}{/if}
          </button>
        {/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .toolbar {
    position: absolute;
    bottom: 12px;
    right: 12px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
  }
  /* One glass bar: blurred, lit from above, floating on a soft shadow. */
  .dock {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 5px;
    border-radius: 18px;
    border: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
    background: color-mix(in srgb, var(--ui-bg) 66%, transparent);
    -webkit-backdrop-filter: blur(22px) saturate(1.6);
    backdrop-filter: blur(22px) saturate(1.6);
    box-shadow:
      inset 0 1px 0 color-mix(in srgb, var(--text) 9%, transparent),
      0 1px 2px rgba(0, 0, 0, 0.3),
      0 16px 44px rgba(0, 0, 0, 0.5);
  }
  /* A translucent bar with no blur behind it is unreadable over the globe. */
  @supports not (backdrop-filter: blur(4px)) {
    .dock { background: var(--ui-bg); }
  }
  .group { display: flex; align-items: center; gap: 1px; }
  .sep {
    width: 1px;
    height: 20px;
    margin: 0 5px;
    background: linear-gradient(transparent, color-mix(in srgb, var(--border) 90%, transparent), transparent);
  }

  .icon-btn, .source-btn, .feature {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 34px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 11px;
    background: none;
    color: var(--text-faint);
    font-family: inherit;
    cursor: pointer;
    transition: color .18s ease, background-color .18s ease, border-color .18s ease;
  }
  .icon-btn { width: 34px; }
  .icon-btn :global(svg) {
    width: 15px;
    height: 15px;
    transition: transform .28s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .icon-btn:hover { color: var(--text); background: color-mix(in srgb, var(--text) 8%, transparent); }
  .icon-btn:hover :global(svg) { transform: translateY(-1px) scale(1.08); }
  .icon-btn:active :global(svg) { transform: scale(0.94); }
  /* On: a seated accent pill with a dot beneath, legible over a moving globe. */
  .icon-btn.active {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    border-color: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .icon-btn.active::before {
    content: '';
    position: absolute;
    bottom: 3px;
    left: 50%;
    width: 3px;
    height: 3px;
    margin-left: -1.5px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 6px var(--accent);
  }
  .icon-btn:disabled { color: var(--text-ghost); cursor: default; opacity: 0.4; }
  .icon-btn:disabled:hover { color: var(--text-ghost); background: none; }
  .icon-btn:disabled:hover :global(svg) { transform: none; }
  .icon-btn:focus-visible, .source-btn:focus-visible, .feature:focus-visible { outline: 1.5px solid var(--accent); outline-offset: 1px; }

  .source-btn { gap: 6px; padding: 0 11px; font-size: 12px; }
  .source-btn:hover { color: var(--text); background: color-mix(in srgb, var(--text) 8%, transparent); }
  .source-btn.active { color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .source-icon { display: flex; align-items: center; }
  .source-icon :global(svg) { width: 15px; height: 15px; }
  .source-label { white-space: nowrap; margin-top: 2px; }
  .source-label.no-sources { color: var(--danger); }

  .feature {
    gap: 8px;
    padding: 0 14px 0 12px;
    color: var(--text);
    font-size: 12.5px;
    background: color-mix(in srgb, var(--text) 6%, transparent);
    border-color: color-mix(in srgb, var(--text) 10%, transparent);
  }
  a.feature { text-decoration: none; }
  .feature :global(svg) { width: 15px; height: 15px; }
  .feature span { margin-top: 2px; letter-spacing: 0.02em; }
  /* The places to go say their names when they are pointed at; only the game says it all the time. */
  .feature:not(.game) span { display: none; }
  .feature .live { width: 6px; height: 6px; border-radius: 50%; background: var(--live, #44ff44); box-shadow: 0 0 10px var(--live, #44ff44); }
  .feature:hover { background: color-mix(in srgb, var(--text) 11%, transparent); border-color: color-mix(in srgb, var(--live, #44ff44) 40%, transparent); }
  .feature.active { color: var(--accent); }

  /* Names, on hover or keyboard focus, after a beat: a glass chip above. */
  [data-tip]::after {
    content: attr(data-tip);
    position: absolute;
    bottom: calc(100% + 12px);
    left: 50%;
    z-index: 2;
    padding: 6px 10px;
    border-radius: 9px;
    border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
    background: color-mix(in srgb, var(--ui-bg) 94%, transparent);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    color: var(--text);
    font-size: 11px;
    line-height: 1;
    letter-spacing: 0.02em;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transform: translate(-50%, 4px);
    transition: opacity .14s ease, transform .22s cubic-bezier(0.16, 1, 0.3, 1);
  }
  [data-tip]:hover::after, [data-tip]:focus-visible::after {
    opacity: 1;
    transform: translate(-50%, 0);
    transition-delay: .32s;
  }
  /* At the right end the chip anchors right, so it stays on screen. */
  .group:last-child [data-tip]::after { left: auto; right: 0; transform: translate(0, 4px); }
  .group:last-child [data-tip]:hover::after, .group:last-child [data-tip]:focus-visible::after { transform: translate(0, 0); }

  @media (prefers-reduced-motion: reduce) {
    .icon-btn, .icon-btn :global(svg), [data-tip]::after { transition: none; }
    .icon-btn:hover :global(svg) { transform: none; }
  }

  .planet-btn {
    background: none;
    border: none;
    width: 36px;
    height: 36px;
    padding: 0;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    align-self: flex-end;
    margin-right: 8px;
    margin-bottom: 12px;
  }
  .planet-btn canvas {
    width: 36px;
    height: 36px;
    transition: filter 0.15s, transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    display: block;
  }
  .planet-btn:hover canvas { filter: brightness(1.4); transform: scale(1.06); }

  /* Three named pills: their words go first on a small laptop. */
  @media (max-width: 1240px) {
    .feature { padding: 0 10px; }
    .feature span { display: none; }
  }
  @media (max-width: 1360px) {
    .source-label { display: none; }
    .icon-btn { width: 30px; }
    .sep { margin: 0 3px; }
  }
</style>
