import { careerStore } from '../stores/career.svelte';
import { gameStore } from '../stores/game.svelte';
import { programStore } from '../stores/program.svelte';
import { uiStore } from '../stores/ui.svelte';
import { worldStore } from '../stores/world.svelte';
import { preferences, savedFlag } from '../data/preferences';

const shown = () => uiStore.isMobile ? uiStore.activeMobileSheet === 'command' : gameStore.windowOpen;

/** Save the flight and retry only unsaved progress, including steps earned
 * before the tracker started. Each store merges any newer tab's changes. */
export function suspendCommand() {
  gameStore.suspend();
  programStore.flush();
  careerStore.flush();
}

/** Offer Career once, even if the browser cannot keep the dismissal.
 * An invitation or an existing flight owns its own sheet visibility. */
export function welcomePhone() {
  if (!uiStore.isMobile || uiStore.covered || uiStore.activeMobileSheet || careerStore.done.length ||
      gameStore.phase !== 'off' || savedFlag('orbital_phone_welcomed')) return;
  preferences.setItem('orbital_phone_welcomed', '1');
  uiStore.openMobileSheet('command');
}

/** A phone can leave a build before its Command panel has even loaded.
 * Keep this watcher in the overlay, which is present for both transitions. */
export function watchCommandVisibility() {
  let wasOpen = false;
  let wasMobile = uiStore.isMobile;
  $effect(() => {
    const mobile = uiStore.isMobile;
    // Move the current mission between shells without starting a new mission
    // or disturbing a different sheet the player has chosen.
    if (wasOpen && mobile !== wasMobile && gameStore.phase !== 'off') {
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
  if (entryId === undefined || !gameStore.canFlyDesign) return false;
  return programStore.withDesign(entryId, craft => {
    gameStore.chooseCraft(craft.id);
    if (gameStore.phase === 'over') gameStore.restart();
    gameStore.open();
  });
}

/** The panel owns its tabs and first-visit tour only while mounted. */
export function createCommandTabs() {
  let view = $state<'career' | 'mission'>(gameStore.phase === 'off' ? 'career' : 'mission');
  // Abandon also removes the checkpoint. A second press in the same spot
  // cancels, and only this flight's visible footer can confirm.
  let pending = $state.raw<{ phase: typeof gameStore.phase; mobile: boolean } | null>(null);
  const canDiscard = () => pending && pending.phase === gameStore.phase && pending.mobile === uiStore.isMobile &&
    gameStore.inFlight && gameStore.phase !== 'choose' && shown() && view === 'mission' &&
    worldStore.stop === 'earth' && worldStore.scene !== 'out' && !uiStore.covered;
  const cancelAbandon = () => { pending = null; };
  $effect(() => { if (pending && !canDiscard()) cancelAbandon(); });

  let lastPhase = gameStore.phase;
  let lastFocus = gameStore.missionFocus;
  let wasOpen = shown();
  $effect(() => {
    const phase = gameStore.phase, open = shown();
    // A flight keeps running behind Career. Show its controls on return and
    // its result once, without opening Command over another phone sheet.
    const started = lastPhase === 'off' && phase !== 'off';
    const returning = !wasOpen && open && gameStore.inFlight;
    const finished = lastPhase === 'ops' && phase === 'over';
    if (started || returning || finished || gameStore.missionFocus !== lastFocus) view = 'mission';
    lastPhase = phase;
    lastFocus = gameStore.missionFocus;
    wasOpen = open;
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
    get focus() { return gameStore.missionFocus; },
    showCareer() { view = 'career'; },
    showMission() { view = 'mission'; },
    get confirmingAbandon() { return !!pending; },
    toggleAbandon() { pending = pending ? null : { phase: gameStore.phase, mobile: uiStore.isMobile }; },
    cancelAbandon,
    confirmAbandon() {
      if (canDiscard()) gameStore.abandon();
      cancelAbandon();
    },
  };
}
