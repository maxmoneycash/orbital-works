/**
 * Where in the world you are, and what of it is on screen.
 *
 * Six scenes draw it, each its own piece of 3D: the launch pad (the frame in
 * StarshipFilm.svelte), space (the tracker: Earth, the Moon, Roman), the way out
 * past the planets (src/world/out.ts), the line through NASA's pictures
 * (src/world/line.ts), the inside of one of them (VoyageView.svelte) and the Moon
 * base (MoonBase.svelte). To whoever looks
 * they are one place: going somewhere climbs out of the scene that is up, crosses
 * space, and comes down into the next, and each scene hands over at the same view.
 * How that goes, leg by leg, is src/world/ways.ts.
 */
import { addressOf, firstInLine, order, spotOf, type Spot, type StopId } from '../world/stops';
import { Ways, type LineScene, type SceneId } from '../world/ways';
import { gameStore, readChallenge } from './game.svelte';
import { uiStore } from './ui.svelte';

export type { LineScene, SceneId };

/** A flight keeps running away from Earth. The strip and the pad's Continue
 * button both need its launch link to match this tab's checkpoint on reload. */
export function earthAddress() {
  if (!gameStore.inFlight) return '/earth';
  if (!gameStore.fair) return '/command';
  const { pathname, search } = new URL(gameStore.challengeUrl());
  return pathname + search;
}

const visit = () => spotOf(location.pathname, location.search, history.state?.gallery);
const here = typeof location !== 'undefined' ? visit() : ({ stop: 'earth' } as Spot);
const missingPicture = here.stop === 'deep' && !here.at && !/^\/(sky|found)\/?$/i.test(location.pathname);
const first = (s: Spot): SceneId => (s.stop === 'pad' ? 'pad' : s.stop === 'moon' ? 'base' : s.stop === 'deep' ? (s.at ? 'place' : 'line') : 'space');
const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** How long one scene takes to come up over another, ms. */
export const BLEND = still ? 220 : 620;

class WorldStore extends Ways {
  stop = $state<StopId>(here.stop);
  // Said on the page as well (data-scene, data-going on <html>): what is not at its scene is hidden by the style sheet.
  private up = $state<SceneId>(first(here));
  get scene() { return this.up; }
  set scene(s: SceneId) { this.up = s; uiStore.over = s === 'pad' || s === 'base' || s === 'place'; if (typeof document !== 'undefined') document.documentElement.dataset.scene = s; }
  private onWay = $state(false);
  get going() { return this.onWay; }
  set going(on: boolean) { this.onWay = on; if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-going', on); }
  slow = $state(false);
  graphicsLost = $state(false);
  startupFailed = false;
  near = $state(here.at && here.stop === 'deep' ? here.at : here.near ?? firstInLine(here.people));
  people = $state(!!here.people);
  missingPicture = $state(missingPicture);
  // Even a direct Moon link waits for base.down() to reveal the frame.
  // Otherwise a browser error document covers the world during recovery.
  shown = $state({ pad: here.stop === 'pad', base: false, place: here.stop === 'deep' && !!here.at });
  baseless = $state(false);
  landingLoad = $state<'idle' | 'loading' | 'failed'>('idle');
  riding = $state(false);

  /** How far along the line of places the view is: 0 on the pad, 1 at Earth, 4 at the pictures. Space and the pictures set it as they move. */
  k = $state(order(here.stop));
  /** The picture right in front, while one is. */
  front = $state<string | null>(null);
  /** What of the Sun's own she is passing on the way out, and the numbers of the flight: the scene tells, the screen reads (Flight.svelte). */
  by = $state<string | null>(null);
  pass(id: string | null) { this.by = id; if (id === 'moon' && this.riding) this.stop = 'moon'; }
  /** The flight outward is what comes next: the page was opened on the pad, and nobody has chosen anything else. */
  toFly = false;
  /** A fresh visit can launch by itself. Reload or Back on a pad the
   * pilot returned to must not restart the countdown and erase Forward. */
  auto = $state(!still && here.stop === 'pad' && !here.at && !history.state?.world);
  passing(id: string | null) {
    // Pictures passing on the way home are not new gallery selections.
    if (id && this.stop === 'deep') this.near = id;
    this.front = id;
  }
  /** Something is being flown, landed, read or explored: nothing else is on screen. */
  private holds = $state<Record<string, boolean>>({});
  readonly busy = $derived(Object.values(this.holds).some(Boolean));
  hold(who: string, on: boolean) { if (!!this.holds[who] !== on) this.holds[who] = on; }
  readonly still = still;

  // Only a visit opened from its own parent can close with browser Back.
  // Don't infer the previous page from history.length or the referrer.
  private returning = false;
  backTo(parent: string) {
    if (history.state?.parent !== parent || history.length < 2) return false;
    if (!this.returning) {
      this.returning = true;
      if (this.scene === 'place' && !this.going) this.place?.remember?.();
      history.back();
    }
    return true;
  }

  override go(to: Spot, push = true) {
    this.missingPicture = false;
    if (push && !to.at && (to.stop === 'pad' || to.stop === 'deep') && this.backTo(addressOf(to))) return;
    super.go(to, push);
  }

  /** The overlay may have mounted on another stop if the strip was
   * used before startup. Give a shared design the same view on Back. */
  showSharedDesign() {
    if (this.stop !== 'earth' || !new URLSearchParams(location.search).get('d')) return;
    if (uiStore.isMobile) {
      uiStore.openMobileSheet('designer');
      uiStore.mobileSheetPosition.expanded = true;
    } else uiStore.designerOpen = true;
  }

  /** An early strip choice can take us away from a Command link before
   * the tracker is ready. Back must still open it when we reach Earth. */
  trackerReady(welcome: () => void) {
    const openCommand = () => {
      if (gameStore.phase !== 'off') return;
      const q = new URLSearchParams(location.search), challenge = readChallenge(q);
      if (challenge || q.has('command') || /^\/command(?![a-z0-9])/i.test(location.pathname)) {
        void gameStore.reopen(challenge);
      }
    };
    // Direct visits set up the mission before the first camera move.
    if (this.stop === 'earth') openCommand();
    this.onArrive = at => {
      if (at.stop !== 'earth') return;
      openCommand();
      welcome();
    };
  }

  constructor() {
    super({
      // Compare destinations. Selecting this one again keeps the invitation,
      // camera or race in its URL and leaves the Back stack alone.
      address: () => addressOf(visit()),
      setAddress: (next, push) => {
        if (next === '/earth') next = earthAddress();
        if (!push) return history.replaceState({ world: true }, '', next);
        const from = addressOf(visit());
        const child = (from === '/' && (next === '/catch' || next === '/starship')) ||
          (from === '/moon' && next === '/moon?land' && this.scene === 'base' && !this.going && !location.hash && !this.busy) ||
          ((from === '/roman' || from === '/earth') && next.startsWith('/?story')) ||
          ((from === '/sky' || from === '/found') && next === from + '/' + history.state?.gallery);
        history.pushState(child ? { world: true, parent: from } : { world: true }, '', next);
      },
      release: () => uiStore.releaseTracker(),
      wake: () => uiStore.wakeRenderer(),
      storyOn: () => uiStore.romanStoryActive,
      openStory: (from) => uiStore.onEnterStory?.(from),
      closeStory: () => uiStore.onExitStory?.('skip'),
    }, here, BLEND);
    this.scene = this.up;
    if (typeof window === 'undefined') return;
    const state = { ...history.state, world: true };
    if (missingPicture) history.replaceState(state, '', addressOf(here));
    else history.replaceState(state, '');
    addEventListener('popstate', () => {
      if (this.startupFailed) return location.reload();
      this.returning = this.auto = false;
      this.go(visit(), false);
      this.showSharedDesign();
    });
  }
}
export const worldStore = new WorldStore();
if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __world: WorldStore }).__world = worldStore;
