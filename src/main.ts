import './styles/global.css';
import { mount, unmount } from 'svelte';
import { inject } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';
import Overlay from './ui/Overlay.svelte';
import StillSky from './ui/StillSky.svelte';
import { worldStore } from './stores/world.svelte';
import { App } from './app';
import { initTheme } from './ui/shared/theme';
import { registerOffline } from './offline';
import { whenVisible } from './world/visible-time';

/**
 * Analytics. Without this there is no way to tell whether the share loop
 * actually turns — whether a shared link brings anyone in, and whether they
 * design something of their own once they arrive. Both no-op on localhost and
 * on any deployment where the feature is switched off.
 */
inject();
injectSpeedInsights();

// Initialize theme palette (reads CSS custom properties for canvas code)
initTheme();

// Opening a link in another tab should not start the launch iframe or a
// second 3D scene behind the one still on screen. The static door retains
// early input, and explicitly stepped scenes can still start offscreen.
const stepping = new URLSearchParams(location.search).has('record');
if (document.hidden && !stepping) void whenVisible(document).then(start);
else start();

// A module can finish downloading without executing (for example, an empty
// response). Let the static launch controls know the app took over.
window.dispatchEvent(new Event('orbital:entry'));

function start() {
  // Mount Svelte UI overlay
  const target = document.getElementById('svelte-ui')!;
  const overlay = mount(Overlay, { target });

  // Start Three.js engine
  const app = new App();
  void app.init().catch(async (error) => {
    // Keep the requested URL intact, including shared missions. A reload
    // retries it. The still pictures need neither WebGL nor a new JS chunk.
    console.error('Could not start the 3D view', error);
    worldStore.startupFailed = true;
    await unmount(overlay);
    for (const node of document.querySelectorAll<HTMLElement>(
      '#loading-screen, #front-door, #strip, #door-wait, #pad-still, body > canvas'
    )) node.style.setProperty('display', 'none', 'important');
    mount(StillSky, { target, props: {
      initial: worldStore.galleryGoal?.near ?? worldStore.near,
      people: worldStore.stop === 'deep' && worldStore.people,
      graphics: !worldStore.space,
    } });
  });
  // Dev only: the running app, for poking at from the console.
  if (import.meta.env.DEV) (window as unknown as { __app: App }).__app = app;
  if (import.meta.env.DEV) import('./stores/game.svelte').then((m) => { (window as unknown as { __game: unknown }).__game = m.gameStore; });
}

// ── Service Worker registration ──
// Not while recording video: a cached build would be recorded instead of this one.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !stepping) {
  void registerOffline(navigator);
}
