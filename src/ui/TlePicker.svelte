<script lang="ts">
  import { worldStore } from '../stores/world.svelte';
  import { gameStore } from '../stores/game.svelte';
  import { careerStore } from '../stores/career.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { sourcesStore } from '../stores/sources.svelte';
  import { ICON_SEARCH, ICON_STARSHIP, ICON_PLANET, ICON_COMMAND, ICON_SELECTION, ICON_VIEW, ICON_TIME, ICON_SETTINGS, ICON_OBSERVER, ICON_HELP, ICON_2D, ICON_3D, ICON_SKY, ICON_PASSES, ICON_DATA_SOURCES, ICON_DATABASE, ICON_RADAR, ICON_FEEDBACK, ICON_DESIGNER, ICON_ANATOMY, ICON_ARRAY, ICON_WAVEFORM, ICON_SHELLS, ICON_CENSUS, ICON_TELEMETRY } from './shared/icons';
  import { observerStore } from '../stores/observer.svelte';
  import { ViewMode } from '../types';

  /**
   * The dock's tools, in groups. Each names itself (a tooltip and the
   * button's accessible name), says when it is on, and what it does.
   */
  interface Tool { tip: string; icon: string; on?: () => boolean; off?: () => boolean; run: () => void }
  const toggle = (key: Parameters<typeof uiStore.toggleTrackerWindow>[0]) => () => uiStore.toggleTrackerWindow(key);
  function command() {
    if (!gameStore.windowOpen) uiStore.requestWindowFocus('command');
    gameStore.windowOpen = !gameStore.windowOpen;
  }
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
      { tip: 'Anatomy', icon: ICON_ANATOMY, on: () => uiStore.anatomyOpen, run: () => {
        if (!uiStore.anatomyOpen) uiStore.requestWindowFocus('anatomy');
        uiStore.toggleSpacecraftTool('anatomy');
      } },
      { tip: 'Phased array', icon: ICON_ARRAY, on: () => uiStore.phasedArrayOpen, run: toggle('phasedArrayOpen') },
      { tip: 'Waveform', icon: ICON_WAVEFORM, on: () => uiStore.waveformOpen, run: toggle('waveformOpen') },
    ] },
    { label: 'App', tools: [
      { tip: 'Feedback · F', icon: ICON_FEEDBACK, on: () => uiStore.feedbackWindowOpen, run: toggle('feedbackWindowOpen') },
      { tip: 'Settings', icon: ICON_SETTINGS, on: () => uiStore.settingsOpen, run: toggle('settingsOpen') },
      { tip: 'Help', icon: ICON_HELP, run: () => { uiStore.infoModalOpen = true; } },
    ] },
  ];

  /** Search is always there; the rest of the tools come out when asked for, and stay out until they are put away. */
  const SEARCH = GROUPS[0].tools[0];
  let tools = $state((() => { try { return localStorage.getItem('orbital_dock_tools') === 'true'; } catch { return false; } })());
  function fold() { tools = !tools; try { localStorage.setItem('orbital_dock_tools', String(tools)); } catch { /* private window */ } }

  function move(e: KeyboardEvent & { currentTarget: HTMLElement }) {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
    const index = buttons.indexOf(e.target as HTMLButtonElement);
    if (index < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
      (index + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: true });
  }

  let sourceLabel = $derived.by(() => {
    const n = sourcesStore.enabledSources.length;
    if (n === 0) return 'No sources';
    if (n === 1) return sourcesStore.enabledSources[0].name;
    return `${n} sources`;
  });
</script>

<div class="toolbar">
  <div class="dock" role="toolbar" aria-label="Tools" tabindex="-1" onkeydown={move}>
    <button class="feature" class:active={uiStore.orreryMode} data-tip={uiStore.orreryMode ? 'Back to Earth' : 'Solar system'} aria-label={uiStore.orreryMode ? 'Back to Earth' : 'Solar System'} onclick={() => uiStore.onPlanetButtonClick?.()}>{@html ICON_PLANET}</button>
    <button class="feature" data-tip="Fly Starship on autopilot" aria-label="Fly Starship" disabled={worldStore.riding} onclick={() => void worldStore.ride()}>{@html ICON_STARSHIP}</button>
    <!-- Command: the career and the mission, in one window over this tracker. -->
    <button class="feature game" class:active={gameStore.windowOpen} data-tip="Command · G" aria-label="Command: career and missions" aria-expanded={gameStore.windowOpen} onclick={command}>
      {#if careerStore.unseen}<i class="live" aria-hidden="true"></i>{/if}{@html ICON_RADAR}<span>Command</span>
    </button>
    <button class="icon-btn" data-tip={SEARCH.tip} aria-label={SEARCH.tip} aria-haspopup="dialog" aria-keyshortcuts="Control+F Meta+F" onclick={SEARCH.run}>{@html SEARCH.icon}</button>
    <button class="icon-btn more" class:active={tools} data-tip={tools ? 'Put the tools away' : 'More tools'} aria-label="More tools" aria-expanded={tools} onclick={fold}><svg viewBox="0 0 16 16" fill="currentColor"><circle cx="3.500" cy="8" r="1.300"/><circle cx="8" cy="8" r="1.300"/><circle cx="12.500" cy="8" r="1.300"/></svg></button>
    {#if tools}
    <span class="sep" aria-hidden="true"></span>
    <button class="source-btn" class:active={uiStore.dataSourcesOpen} data-tip="Data sources · D" aria-label="Data sources" aria-expanded={uiStore.dataSourcesOpen} onclick={toggle('dataSourcesOpen')}>
      <span class="source-icon">{@html ICON_DATA_SOURCES}</span>
      <span class="source-label" class:no-sources={sourcesStore.enabledSources.length === 0}>{sourceLabel}</span>
    </button>
    {#each GROUPS as g (g.label)}
      <span class="sep" aria-hidden="true"></span>
      <div class="group" role="group" aria-label={g.label}>
        {#each g.tools.filter((t) => t !== SEARCH) as tool (tool.tip)}
          <button class="icon-btn" class:active={tool.on?.()} data-tip={tool.tip} aria-label={tool.tip} aria-pressed={tool.on ? !!tool.on() : undefined} disabled={tool.off?.()} onclick={tool.run}>
            {#if tool.icon}{@html tool.icon}{:else}{@html uiStore.viewMode === ViewMode.VIEW_3D ? ICON_2D : ICON_3D}{/if}
          </button>
        {/each}
      </div>
    {/each}
    {/if}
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
    border: 0;
    background: color-mix(in srgb, var(--ui-bg) var(--glass, 64%), transparent);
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
    color: color-mix(in srgb, var(--text) 82%, transparent);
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
    background: none;
  }
  .feature :global(svg) { width: 15px; height: 15px; }
  .feature span { margin-top: 2px; letter-spacing: 0.02em; }
  /* Only the game says its name all the time. */
  .feature:not(.game) span { display: none; }
  .feature .live { position: absolute; top: 7px; left: 23px; width: 6px; height: 6px; border-radius: 50%; background: var(--live, #44ff44); }
  .feature:hover { background: color-mix(in srgb, var(--text) 11%, transparent); }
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
    .icon-btn, .source-btn, .feature, .icon-btn :global(svg), [data-tip]::after { transition: none; }
    .icon-btn:hover :global(svg) { transform: none; }
  }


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
  @media (max-width: 960px) {
    .dock, .group { gap: 0; }
    .icon-btn { width: clamp(27px, 3.5vw, 30px); }
    .feature, .source-btn { padding: 0 5px; }
    .sep { margin: 0 1px; }
  }
</style>
