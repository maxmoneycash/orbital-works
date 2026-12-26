/**
 * From the launch pad into a mission. It is set up while Starship climbs, and
 * LOOKOUT-1 is in orbit when the globe comes back.
 */
import { gameStore, SCENARIOS } from './stores/game.svelte';
import { careerStore } from './stores/career.svelte';
import { uiStore } from './stores/ui.svelte';

/** The mission to fly next: the first one open to this player and not yet won, or the hardest one they have. */
export function nextMission(): string {
  const open = SCENARIOS.filter((x) => x.level <= careerStore.level);
  return (open.find((x) => gameStore.wins[x.id] == null) ?? open[open.length - 1]).id;
}

/** Plan the next mission, from the build the game suggests. One already flying is left as it is, and shown. */
export function boardMission() {
  if (gameStore.phase === 'ops') { gameStore.open(); return; }
  if (gameStore.phase !== 'off') gameStore.close();
  if (!gameStore.stations.length) gameStore.stations = ['svalbard', 'awarua'];
  gameStore.open(nextMission());
}

/** Launch it, once the suggested build is in. */
export function flyMission() {
  if (gameStore.phase !== 'build' || gameStore.isFlagship) boardMission();
  // The store tries its suggested builds one timer tick each (six at most) and keeps the best at the end. Timers of one delay
  // run in the order they were set, so a longer chain, started after it, launches the build it settled on.
  let ticks = 12;
  const next = () => {
    if (uiStore.starship === 'launch' || gameStore.phase !== 'build') return;
    if (ticks-- > 0) setTimeout(next, 0); else gameStore.launch();
  };
  next();
}
