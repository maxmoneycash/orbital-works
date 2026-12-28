import { careerStore } from '../stores/career.svelte';
import { gameStore } from '../stores/game.svelte';
import { programStore } from '../stores/program.svelte';
import { uiStore } from '../stores/ui.svelte';

const shown = () => uiStore.isMobile ? uiStore.activeMobileSheet === 'command' : gameStore.windowOpen;
let missionFocus = $state(0);

/** A phone can leave a build before its Command panel has even loaded.
 * Keep this watcher in the overlay, which is present for both transitions. */
export function watchCommandVisibility() {
  let wasOpen = false;
  let wasMobile = uiStore.isMobile;
  $effect(() => {
    const mobile = uiStore.isMobile;
    // Move the current plan between shells without starting a new mission
    // or disturbing a different sheet the player has chosen.
    if (wasOpen && mobile !== wasMobile && gameStore.phase === 'build') {
      if (!mobile) gameStore.revealWindow();
      else if (!uiStore.activeMobileSheet) uiStore.openMobileSheet('command');
    }
    const open = shown();
    if (wasOpen && !open) gameStore.windowClosed();
    wasOpen = open;
    wasMobile = mobile;
  });
}

/** The same design can be requested twice while a mission is already being
 * planned. Give each request its own chance to bring Launch to the front. */
export function flyDesign(entryId: string | undefined) {
  if (!gameStore.canFlyDesign) return false;
  const craft = programStore.refreshDesigns(entryId);
  if (!craft) return false;
  gameStore.chooseCraft(craft.id);
  if (gameStore.phase === 'over') gameStore.restart();
  gameStore.open();
  missionFocus++;
  return true;
}

/** The panel owns its tabs and first-visit tour only while mounted. */
export function createCommandTabs() {
  let view = $state<'career' | 'mission'>(gameStore.phase === 'off' ? 'career' : 'mission');
  let lastPhase = gameStore.phase;
  let lastFocus = missionFocus;
  $effect(() => {
    const phase = gameStore.phase;
    if ((lastPhase === 'off' && phase !== 'off') || missionFocus !== lastFocus) view = 'mission';
    lastPhase = phase;
    lastFocus = missionFocus;
  });

  let toured = false;
  $effect(() => {
    if (toured || !shown() || view !== 'career' || careerStore.done.length || careerStore.guiding) return;
    const timer = setTimeout(() => {
      toured = true;
      careerStore.guide('find-iss', false);
    }, 900);
    return () => clearTimeout(timer);
  });

  return {
    get view() { return view; },
    get focus() { return missionFocus; },
    showCareer() { view = 'career'; },
    showMission() { view = 'mission'; },
  };
}
