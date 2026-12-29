<script lang="ts">
  import { onMount } from 'svelte';
  import { gameStore } from '../stores/game.svelte';
  import { suspendCommand, watchCommandVisibility } from './command-panel.svelte';
  import DeferredPanel from './shared/DeferredPanel.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import TopPanel from './TopPanel.svelte';
  import StatsPanel from './StatsPanel.svelte';
  import TlePicker from './TlePicker.svelte';
  import MobileNav from './MobileNav.svelte';
  import SatInfo from './SatInfo.svelte';
  import SceneLabels from './SceneLabels.svelte';
  import BottomPanel from './BottomPanel.svelte';
  import InfoModal from './InfoModal.svelte';
  import SelectionWindow from './SelectionWindow.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import RomanStory from './roman/RomanStory.svelte';
  import GuideRing from './GuideRing.svelte';
  import StarshipFilm from './StarshipFilm.svelte';
  import VoyageEntry from './VoyageEntry.svelte';
  import MoonBase from './MoonBase.svelte';
  import Flight from './Flight.svelte';
  import { worldStore } from '../stores/world.svelte';
  import SkyReticle from './SkyReticle.svelte';
  import SkyRotator from './SkyRotator.svelte';

  watchCommandVisibility();
  onMount(() => {
    uiStore.updateMobileState();

    worldStore.showSharedDesign();
    const onResize = () => uiStore.updateMobileState(gameStore.windowOpen && gameStore.phase !== 'off');
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });
</script>

<svelte:document onvisibilitychange={() => { if (document.hidden) suspendCommand(); }} />
<svelte:window onpagehide={suspendCommand} />

<!-- The tracker's own things are at Earth: anywhere else they step aside, and are there again as they were. -->
<div id="ui-overlay" class:elsewhere={worldStore.stop !== 'earth' || worldStore.scene === 'out'}>
  {#if uiStore.chromeVisible}
    <TopPanel />
    <StatsPanel />
    {#if uiStore.isMobile}
      <MobileNav />
    {:else}
      <TlePicker />
      <BottomPanel />
    {/if}
    <SatInfo />
  {/if}
  <SceneLabels />
  <InfoModal />
  <DeferredPanel label="Settings" id="settings" bind:open={uiStore.settingsOpen}
    load={() => import('./SettingsWindow.svelte')} />
  <DeferredPanel label="Observer" id="observer" bind:open={uiStore.observerWindowOpen}
    load={() => import('./ObserverWindow.svelte')} />
  <DeferredPanel label="Time" id="time-control" sheet="time" bind:open={uiStore.timeWindowOpen}
    load={() => import('./TimeWindow.svelte')} />
  <DeferredPanel label="View" id="view" bind:open={uiStore.viewWindowOpen}
    load={() => import('./ViewWindow.svelte')} />
  <SelectionWindow />
  <DeferredPanel label="Command" sheet="command" open={gameStore.windowOpen} needed={gameStore.phase !== 'off'}
    load={() => import('./CommandWindow.svelte')} />
  <GuideRing />
  <DeferredPanel label="Data sources" id="data-sources" sheet="sources" bind:open={uiStore.dataSourcesOpen}
    load={() => import('./DataSourcesWindow.svelte')} />
  <DeferredPanel label="Passes" id="passes" bind:open={uiStore.passesWindowOpen}
    load={() => import('./PassesWindow.svelte')} />
  <DeferredPanel label="Polar Plot" id="polar-plot" bind:open={uiStore.polarPlotOpen}
    load={() => import('./PolarPlot.svelte')} />
  <DeferredPanel label="Doppler Shift" id="doppler" bind:open={uiStore.dopplerWindowOpen} needed={uiStore.dopplerPrefillHz > 0}
    load={() => import('./DopplerWindow.svelte')} />
  <DeferredPanel label="Anatomy" sheet="anatomy" open={uiStore.anatomyOpen}
    load={() => import('./AnatomyWindow.svelte')} />
  <DeferredPanel label="Designer" sheet="designer" open={uiStore.designerOpen}
    load={() => import('./DesignerWindow.svelte')} />
  <DeferredPanel label="Phased array" open={uiStore.phasedArrayOpen}
    load={() => import('./PhasedArrayWindow.svelte')} />
  <DeferredPanel label="Waveform" open={uiStore.waveformOpen}
    load={() => import('./WaveformWindow.svelte')} />
  <DeferredPanel label="Constellation" open={uiStore.constellationOpen}
    load={() => import('./ConstellationWindow.svelte')} />
  <DeferredPanel label="Link budget" open={uiStore.linkBudgetOpen}
    load={() => import('./LinkBudgetWindow.svelte')} />
  <CommandPalette />
  <DeferredPanel label="Pass filters" id="pass-filters" bind:open={uiStore.passFilterWindowOpen}
    load={() => import('./PassFilterWindow.svelte')} />
  <DeferredPanel label="Theme editor" id="theme-editor" bind:open={uiStore.themeEditorOpen}
    load={() => import('./ThemeEditorWindow.svelte')} />
  <DeferredPanel label="SatNOGS database" id="sat-database" bind:open={uiStore.satDatabaseOpen} needed={uiStore.activeMobileSheet === 'sat-database-detail'}
    load={() => import('./SatDatabaseWindow.svelte')} />
  <DeferredPanel label="Rotator" id="rotator" bind:open={uiStore.rotatorOpen}
    load={() => import('./RotatorWindow.svelte')} />
  <DeferredPanel label="Feedback" id="feedback" bind:open={uiStore.feedbackWindowOpen}
    load={() => import('./FeedbackWindow.svelte')} />
  <SkyReticle />
  <SkyRotator />
  <RomanStory />
  <DeferredPanel label="Orbital census" sheet="census" open={uiStore.censusOpen}
    load={() => import('./census/CensusPanel.svelte')} />
  <DeferredPanel label="Live telemetry" sheet="telemetry" open={uiStore.telemetryOpen}
    load={() => import('./telemetry/TelemetryPanel.svelte')} />
  <Flight />
  <MoonBase />
  <VoyageEntry />
  <StarshipFilm />
</div>

<style>
  #ui-overlay {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    user-select: none;
  }
  #ui-overlay > :global(*) {
    pointer-events: auto;
  }
  /* A clock at zero opacity and the space between buttons still covered
     the map. Only actual controls should intercept a tap or pinch here. */
  #ui-overlay > :global(.top-panel),
  #ui-overlay > :global(.stats-panel.phone) { pointer-events: none; }
  #ui-overlay:not(.elsewhere) > :global(.stats-panel.phone button) { pointer-events: auto; }

  /* The source warning shares the top line with Refresh. Let the clock
     use the next line when the two readings would run into one another. */
  @media (max-width: 440px) {
    #ui-overlay:has(> :global(.stats-panel.phone [role="status"]:not(:empty))) > :global(.top-panel) {
      top: calc(34px + env(safe-area-inset-top, 0px));
    }
  }
  @media (max-width: 350px) and (max-height: 300px) {
    #ui-overlay > :global(.top-panel) { top: calc(34px + env(safe-area-inset-top, 0px)); }
  }

  /* Keep the flight, its clock and navigation visible next to the mission.
     Other sheets (including the keyboard layout) use the whole width. */
  @media (min-width: 560px) and (max-height: 500px) {
    #ui-overlay:has(> :global(.sheet.mission:not(.keyboard, .short))) {
      --left: env(safe-area-inset-left, 0px);
      --panel: calc(clamp(320px, 46vw, 435px) + env(safe-area-inset-right, 0px));

      & > :global(.sheet.mission) {
        left: auto;
        right: 0;
        width: var(--panel);
        padding-left: 0;
        --under: calc(8px + env(safe-area-inset-bottom, 0px));
        --compact: calc(100dvh - 54px - env(safe-area-inset-top, 0px));
        --limit: calc(100dvh - 8px - env(safe-area-inset-top, 0px));
      }
      & > :global(.mobile-nav) {
        left: calc(var(--left) + 5px);
        right: calc(var(--panel) + 5px);
        max-width: 370px;
      }
      & > :global(.top-panel) {
        left: calc(var(--left) + 12px);
        top: calc(env(safe-area-inset-top, 0px) + 14px);
        text-shadow: 0 1px 3px #000, 0 0 9px #000;
      }
      & > :global(.stats-panel.phone) {
        right: calc(var(--panel) + 4px);
        filter: drop-shadow(0 1px 3px #000);
      }
    }
  }
  @media (min-width: 560px) and (max-width: 749px) and (max-height: 500px) {
    #ui-overlay:has(> :global(.sheet.mission:not(.keyboard, .short))) > :global(.stats-panel.phone) {
      top: calc(34px + env(safe-area-inset-top, 0px));
    }
  }
  #ui-overlay > :global(*:not([data-world], .starship, .deep, .roman-story)) { transition: opacity 0.45s; }
  #ui-overlay.elsewhere > :global(*:not([data-world], .starship, .deep, .roman-story)) { opacity: 0 !important; pointer-events: none !important; visibility: hidden; transition: opacity 0.45s, visibility 0s 0.45s; }
  @media (prefers-reduced-motion: reduce) {
    #ui-overlay, #ui-overlay.elsewhere {
      & > :global(*:not([data-world], .starship, .deep, .roman-story)) { transition: none; }
    }
  }
</style>
